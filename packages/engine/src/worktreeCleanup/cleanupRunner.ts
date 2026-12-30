import { existsSync } from 'node:fs';
import {
  cleanupRule,
  latestRunBetween,
  mergeFacts,
  mergePullRequests,
  nextCleanup,
  nextRuns,
  type WorktreeCleanupChange,
  type WorktreeCleanupHow,
  type WorktreeCleanupItem,
  type WorktreeCleanupPreview,
  type WorktreeCleanupProjectSkip,
  type WorktreeCleanupRun,
  type WorktreeCleanupState,
  type WorktreeEntry,
  type WorktreePullRequest,
  type WorktreeRemoveResult,
  type WorktreeSkipCode,
} from '@seshboard/protocol';
import { git } from '../git/gitChanges.ts';
import { firstUsefulLine } from '../git/pullRequest.ts';
import { withRepoLock } from '../git/repoLock.ts';
import { mapLimit, readWorktrees, removeWorktrees, WorktreeRefusal, type SessionActivity, type SessionPlace } from '../git/worktrees.ts';
import { cleanupCandidates, closerSkip, quickSkip, type CloserLook, type Skip, type WorktreeUse } from './candidates.ts';
import type { CleanupStore } from './cleanupStore.ts';
import { lookCloser } from './closerLook.ts';

export interface CleanupProject {
  root: string;
  name: string;
  /** You turned the clean-up off for it. */
  keep: boolean;
}

export interface CleanupDeps {
  store: CleanupStore;
  /** Your projects that are git repositories, in their order. */
  projects(): CleanupProject[];
  /** The environment git runs with (the login shell's). */
  env(): Promise<Record<string, string>>;
  /** Pull requests by branch, asked again; null when `gh` isn't there or isn't signed in: then git decides alone. */
  pullRequests(root: string): Promise<ReadonlyMap<string, WorktreePullRequest> | null>;
  /** Every known session and its folder, for the last activity in a worktree. */
  sessions(): SessionPlace[];
  /** What uses the folder at `path` now. */
  useOf(path: string): WorktreeUse;
  activity(): SessionActivity[];
  /** A folder's size on disk in bytes. */
  size(path: string): Promise<number | null>;
  /** Worktrees went: what was read about them no longer holds. */
  removed(root: string, results: readonly WorktreeRemoveResult[]): void;
  /** Nothing may go by itself now: what keeps a worktree may be lost with a damaged cache (`holdsDeletion`). */
  held?(): boolean;
  /** The settings, the next run or whether one runs changed. */
  changed(): void;
  /** A run is done (also one that removed nothing). */
  finished(run: WorktreeCleanupRun): void;
  log(level: 'info' | 'warn', message: string): void;
  now?(): number;
  /** How long a run that is late waits: Seshboard just started or the computer just woke, and the network may not be back. */
  lateDelayMs?: number;
  /** A run this late still counts as on time. */
  graceMs?: number;
}

/** A repository's worktrees as one look found them. */
interface Scan {
  root: string;
  project: string;
  pullRequests: ReadonlyMap<string, WorktreePullRequest> | null;
  remove: WorktreeEntry[];
  skipped: Array<{ entry: WorktreeEntry } & Skip>;
}

/** The clock went back by more than this: the runs count from the new time. */
const BACK_MS = 60 * 60_000;

/**
 * Removes finished worktrees on a schedule (#545), in the engine, so it runs with no window open. It has no timer of its
 * own: the scheduler's tick calls `check`, and its timer wakes for `nextDue`.
 *
 * What goes is decided by `cleanupCandidates` after a fetch, one repository at a time. Each worktree is judged once more
 * when it is its turn, inside the repository's lock and right before git removes it (`removeWorktrees`' `check`). Git
 * itself refuses one with changes, so nothing here ever deletes a folder another way.
 */
export class WorktreeCleanup {
  private current: Promise<WorktreeCleanupRun> | null = null;
  /** When a late run (or the rest of an interrupted one) may start; null while nothing waits. */
  private late: { at: number; how: 'missed' | 'resumed' } | null = null;
  private closed = false;

  constructor(private readonly deps: CleanupDeps) {
    this.tidyUnfinished();
  }

  private now = () => this.deps.now?.() ?? Date.now();

  close(): void {
    this.closed = true;
  }

  state(): WorktreeCleanupState {
    const settings = this.deps.store.settings();
    const at = nextCleanup(settings, this.now());
    return { settings, next: at === null ? null : { at, skipped: this.deps.store.skippedAt() === at }, running: this.current !== null };
  }

  /** Changes the settings, wherever the change comes from (Settings, a settings file, the sync). */
  save(change: WorktreeCleanupChange): void {
    const { store } = this.deps;
    const before = store.checkedAt();
    store.save(change);
    // Its runs count from now: a late one belonged to the old time.
    if (!store.settings().enabled || store.checkedAt() !== before) this.late = null;
    this.deps.changed();
  }

  /** Skip this run, or take it back. False when that isn't the next run. */
  skipNext(at: number, skip: boolean): boolean {
    if (nextCleanup(this.deps.store.settings(), this.now()) !== at) return false;
    this.deps.store.setSkippedAt(skip ? at : null);
    this.deps.changed();
    return true;
  }

  /** When the timer should look next; null while it is off. */
  nextDue(): number | null {
    const settings = this.deps.store.settings();
    if (this.closed || this.current || !settings.enabled || this.deps.held?.()) return null;
    const next = nextRuns(cleanupRule(settings), Math.min(this.deps.store.checkedAt() ?? this.now(), this.now()), 1)[0]?.getTime() ?? null;
    // A late one is due already, and waits for its moment.
    if (this.late) return this.late.at;
    return next;
  }

  /** Starts the run that is due, if one is. Called on every tick of the scheduler's timer. */
  check(): void {
    const { store, log } = this.deps;
    const settings = store.settings();
    if (this.closed || this.current || !settings.enabled || this.deps.held?.()) return;
    const now = this.now();
    const checked = store.checkedAt();
    if (checked === null || checked > now + BACK_MS) store.setCheckedAt(now);
    const due = latestRunBetween(cleanupRule(settings), Math.min(store.checkedAt() ?? now, now), now)?.getTime() ?? null;
    if (due !== null && store.skippedAt() === due) {
      store.setCheckedAt(now);
      store.setSkippedAt(null);
      log('info', `Worktree clean-up: skipped its run at ${new Date(due).toISOString()} (Skip this run)`);
      this.deps.changed();
      return;
    }
    if (due === null && !this.late) return;
    const isLate = due === null || now - due > (this.deps.graceMs ?? 120_000);
    if (isLate) {
      this.late ??= { at: now + (this.deps.lateDelayMs ?? 180_000), how: 'missed' };
      if (now < this.late.at) return;
    }
    const how = isLate ? this.late!.how : 'schedule';
    this.late = null;
    // Dealt with before anything starts: a run that brings Seshboard down isn't tried again at every start.
    store.setCheckedAt(now);
    void this.run(how).catch((error: Error) => log('warn', `Worktree clean-up failed: ${error.message}`));
  }

  /** Runs now, whether it is on or off. Asked while one runs, that run's answer is yours too. */
  runNow(): Promise<WorktreeCleanupRun> {
    return this.run('hand');
  }

  /** What would go now and what would stay. Nothing changes, apart from a fetch. */
  async preview(): Promise<WorktreeCleanupPreview> {
    const out: WorktreeCleanupPreview = { items: [], projects: [] };
    for await (const { scan, skip } of this.scans()) {
      if (skip) out.projects.push(skip);
      if (!scan) continue;
      for (const entry of scan.remove) out.items.push(this.item(scan, entry, { result: 'would' }));
      for (const { entry, code, reason } of scan.skipped) out.items.push(this.item(scan, entry, { code, reason }));
    }
    return out;
  }

  private run(how: WorktreeCleanupHow): Promise<WorktreeCleanupRun> {
    if (this.current) return this.current;
    const work = this.work(how).finally(() => {
      this.current = null;
      if (!this.closed) this.deps.changed();
    });
    this.current = work;
    this.deps.changed();
    return work;
  }

  private async work(how: WorktreeCleanupHow): Promise<WorktreeCleanupRun> {
    const { store, log } = this.deps;
    const run = store.start(how);
    log('info', `Worktree clean-up: started (${how})`);
    /** Turned off while it runs: a run by itself stops before the next worktree. */
    const stopped = () => this.closed || (how !== 'hand' && (!store.settings().enabled || this.deps.held?.() === true));
    for await (const { scan, skip } of this.scans()) {
      if (skip) run.projects.push(skip);
      if (scan) {
        for (const { entry, code, reason } of scan.skipped) run.items.push(this.item(scan, entry, { code, reason }));
        for (const entry of scan.remove) {
          if (stopped()) break;
          await this.removeOne(run, scan, entry);
        }
      }
      // Quitting: the row stays unfinished, and the next start says so (`tidyUnfinished`).
      if (this.closed) return run;
      store.keep(run);
      if (stopped()) break;
    }
    run.finishedAt = this.now();
    store.keep(run);
    log('info', `Worktree clean-up: removed ${run.removed}, kept ${run.items.filter((i) => i.result === 'skipped').length}`);
    this.deps.finished(run);
    return run;
  }

  private async removeOne(run: WorktreeCleanupRun, scan: Scan, entry: WorktreeEntry): Promise<void> {
    const { store, log } = this.deps;
    const item = this.item(scan, entry, { result: 'removing' });
    run.items.push(item);
    item.bytes = await this.deps.size(entry.path).catch(() => null);
    const deleteBranch = store.settings().deleteBranches && entry.branch !== null;
    // Kept before it happens: if Seshboard quits halfway, the history names the worktree it was at.
    store.keep(run);
    let why: Skip | null = null;
    const [result] = await removeWorktrees(scan.root, [{ path: entry.path, deleteBranch, recoveryRef: deleteBranch }], {
      // A session idle in Seshboard is stopped for a removal you picked yourself; here any open one keeps the worktree.
      activity: () => this.deps.activity().map((a) => ({ ...a, hosted: false })),
      release: () => Promise.reject(new WorktreeRefusal('SESSION_OPEN', 'A session is open there')),
      now: new Date(this.now()),
      check: async () => {
        why = await this.skipNow(scan, entry);
        if (why) throw new WorktreeRefusal(why.code, why.reason);
      },
    }).catch((error: Error): WorktreeRemoveResult[] => [{ path: entry.path, ok: false, code: 'GIT_FAILED', error: error.message, removed: false, branchDeleted: false, recoveryRef: null }]);
    // The folder went, but its branch didn't (git refused): that is still a worktree removed.
    const gone = result!.removed || (!result!.ok && !existsSync(entry.path));
    if (gone) {
      Object.assign(item, { result: 'removed', branchDeleted: result!.branchDeleted, recoveryRef: result!.recoveryRef, reason: result!.ok ? null : `Its branch stayed: ${firstUsefulLine(result!.error ?? '')}` });
      run.removed++;
      run.freedBytes += item.bytes ?? 0;
      this.deps.removed(scan.root, [{ ...result!, removed: true }]);
      log('info', `Worktree clean-up: removed ${entry.path}${result!.branchDeleted ? ' and its branch' : ''}${result!.recoveryRef ? ` (kept ${result!.recoveryRef})` : ''}`);
    } else {
      const { code, reason } = (why as Skip | null) ?? refused(result!);
      Object.assign(item, { result: 'skipped', code, reason });
      log('info', `Worktree clean-up: kept ${entry.path}: ${reason}`);
    }
    store.keep(run);
  }

  /** The whole rule once more for one worktree, from what git and Seshboard say now. */
  private async skipNow(scan: Scan, seen: WorktreeEntry): Promise<Skip | null> {
    const changed: Skip = { code: 'CHANGED', reason: 'It changed while the clean-up ran' };
    const { list, facts } = await readWorktrees(scan.root, { sessions: this.deps.sessions(), pullRequests: scan.pullRequests });
    const listed = list.worktrees.find((w) => w.path === seen.path);
    if (!listed || listed.head !== seen.head || listed.branch !== seen.branch) return changed;
    const entry = mergeFacts({ ...list, worktrees: [listed] }, [await facts(seen.path)]).worktrees[0]!;
    const { afterDays } = this.deps.store.settings();
    const quick = () => quickSkip(entry, this.deps.useOf(entry.path), afterDays, this.now());
    // What uses the folder is asked again after the files were read: that is the part that takes time.
    return quick() ?? closerSkip(entry, await lookCloser(scan.root, entry, await this.deps.env())) ?? quick();
  }

  /** Every repository of your projects, one after the other: what goes and what stays, or why it wasn't looked at. */
  private async *scans(): AsyncGenerator<{ scan?: Scan; skip?: WorktreeCleanupProjectSkip }> {
    const env = await this.deps.env();
    const seen = new Set<string>();
    const projects = this.deps.projects();
    // Two projects can be folders of one repository: it is looked at once, and one that is kept keeps it for both.
    const roots = new Map<string, string>();
    for (const project of projects) {
      const root = await mainCheckout(project.root);
      if (root) roots.set(project.root, root);
    }
    const keep = new Set(projects.filter((p) => p.keep).map((p) => roots.get(p.root)));
    for (const project of projects) {
      const root = roots.get(project.root);
      if (!root || seen.has(root)) continue;
      seen.add(root);
      const skip = (reason: string) => ({ skip: { root, project: project.name, reason } });
      if (keep.has(root)) yield skip('Turned off for this project');
      else {
        try {
          // Nothing to fetch, remove or tell about a repository without worktrees.
          if ((await readWorktrees(root)).list.worktrees.length < 2) continue;
          await fetchOrigin(root, env);
        } catch (error) {
          yield skip(`Couldn’t fetch: ${firstUsefulLine((error as Error).message)}`);
          continue;
        }
        try {
          yield { scan: await this.scan(root, project.name, env) };
        } catch (error) {
          yield skip(`Couldn’t read its worktrees: ${firstUsefulLine((error as Error).message)}`);
        }
      }
    }
  }

  private async scan(root: string, project: string, env: Record<string, string>): Promise<Scan> {
    const pullRequests = await this.deps.pullRequests(root).catch(() => null);
    const listing = await readWorktrees(root, { sessions: this.deps.sessions() });
    const facts = await mapLimit(listing.list.worktrees, 4, (w) => listing.facts(w.path));
    const { worktrees } = mergePullRequests(mergeFacts(listing.list, facts), pullRequests);
    const uses = new Map(worktrees.map((w) => [w.path, this.deps.useOf(w.path)]));
    const useOf = (entry: WorktreeEntry) => uses.get(entry.path)!;
    const { afterDays } = this.deps.store.settings();
    const now = this.now();
    const looks = new Map<string, CloserLook | undefined>();
    for (const entry of worktrees) if (!entry.isMain && !quickSkip(entry, useOf(entry), afterDays, now)) looks.set(entry.path, await lookCloser(root, entry, env));
    return { root, project, pullRequests, ...cleanupCandidates(worktrees, { useOf, lookOf: (entry) => looks.get(entry.path) }, { afterDays }, now) };
  }

  private item(scan: Scan, entry: WorktreeEntry, what: { result?: WorktreeCleanupItem['result']; code?: WorktreeSkipCode; reason?: string }): WorktreeCleanupItem {
    return { root: scan.root, project: scan.project, path: entry.path, name: entry.name, branch: entry.branch, result: what.result ?? 'skipped', code: what.code ?? null, reason: what.reason ?? null, bytes: null, branchDeleted: false, recoveryRef: null };
  }

  /**
   * A run that was cut short (Seshboard quit, a crash): its row says so, with the worktree it was at counted as gone
   * only when its folder is. What was left goes a few minutes from now, once: the rest of a run by itself, while it is on.
   */
  private tidyUnfinished(): void {
    const { store } = this.deps;
    for (const run of store.unfinished()) {
      for (const item of run.items) {
        if (item.result !== 'removing') continue;
        if (existsSync(item.path)) Object.assign(item, { result: 'skipped', code: 'INTERRUPTED', reason: 'Seshboard quit while it was being removed' });
        else {
          item.result = 'removed';
          run.removed++;
          run.freedBytes += item.bytes ?? 0;
        }
      }
      store.keep({ ...run, finishedAt: this.now(), interrupted: true });
      this.deps.log('warn', `Worktree clean-up: the run of ${new Date(run.startedAt).toISOString()} was cut short`);
      if (store.settings().enabled && (run.how === 'schedule' || run.how === 'missed')) this.late = { at: this.now() + (this.deps.lateDelayMs ?? 180_000), how: 'resumed' };
    }
  }
}

/** Why `removeWorktrees` kept one, when it wasn't our own check. */
function refused(result: WorktreeRemoveResult): Skip {
  const codes: Record<string, WorktreeSkipCode> = { LOCKED: 'LOCKED', UNCOMMITTED: 'UNCOMMITTED', NOT_FOUND: 'CHANGED', SESSION_OPEN: 'SESSION_OPEN' };
  if (result.code === 'SESSION_BUSY') return { code: 'SESSION_OPEN', reason: 'A session is open there' };
  return { code: codes[result.code ?? ''] ?? 'FAILED', reason: firstUsefulLine(result.error ?? 'Git couldn’t remove it') };
}

/** The main checkout of the repository `root` is in, or null when it isn't in one (or the folder is gone). */
async function mainCheckout(root: string): Promise<string | null> {
  return readWorktrees(root).then(({ list }) => list.root, () => null);
}

/**
 * Brings origin's branches up to date, so "merged" is. A repository without a remote has nothing to fetch; another
 * remote than origin is git's own choice. It waits for the repository's turn, as every change does.
 */
async function fetchOrigin(root: string, env: Record<string, string>): Promise<void> {
  const remotes = (await git(root, ['remote'])).split('\n').filter(Boolean);
  if (remotes.length === 0) return;
  await withRepoLock(root, () => git(root, ['fetch', '--quiet', ...(remotes.includes('origin') ? ['origin'] : [])], { env: { ...env, GIT_TERMINAL_PROMPT: '0' }, timeout: 120_000 }));
}
