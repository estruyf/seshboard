import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LaterDraft, Pipeline, PipelineRunState, PipelineRunStatus, TriggerNotice, TriggerSave } from '@seshboard/protocol';
import { contract, RpcError } from '@seshboard/protocol';
import { openCacheDatabase } from '../db/database.ts';
import { runGh, type RunResult } from '../git/pullRequest.ts';
import { builtInPipelines } from '../pipelines/pipelineStore.ts';
import type { RunHold } from '../schedules/scheduler.ts';
import { removeDir } from '../util/removeDir.ts';
import type { GhRun } from './sources/gh.ts';
import { AutomationSettingsStore } from './automationSettings.ts';
import { TriggerStore } from './triggerStore.ts';
import { DONE_QUIET_MS, TRIGGER_LATER_TO_SKIP, TriggerWatcher } from './watcher.ts';
import { eventsForUndo, eventsFromUndo } from './engineGlue.ts';

const FAKE_GH = resolve(import.meta.dirname, '../../../../tests/fixtures/fake-gh-triggers.cjs');
const START = Date.parse('2026-10-20T10:00:00Z');
const MINUTE = 60_000;

const dirs: string[] = [];
const databases: { close(): void }[] = [];
afterEach(async () => {
  databases.splice(0).forEach((db) => db.close());
  await Promise.all(dirs.splice(0).map((d) => removeDir(d)));
});

interface FakeIssue {
  number: number;
  createdAt?: string;
  closed?: boolean;
  title: string;
  body?: string;
  labels?: string[];
  assignees?: string[];
  author?: string;
  association?: string;
  updatedAt?: string;
  comments?: Array<{ author: string; body: string }>;
}
interface FakeRun {
  databaseId: number;
  conclusion?: string;
  number?: number;
  workflowName: string;
  headSha: string;
  headBranch?: string;
  createdAt?: string;
  displayTitle?: string;
  /** `gh run list`'s `event`: push, pull_request, schedule, … */
  event?: string;
  /** A run of a pull request from a fork. */
  fork?: boolean;
}
interface FakePr {
  number: number;
  closed?: boolean;
  merged?: boolean;
  teams?: string[];
  headRefOid?: string;
  title: string;
  body?: string;
  labels?: string[];
  reviewers?: string[];
  author?: string;
  association?: string;
  headRefName?: string;
  baseRefName?: string;
  fork?: boolean;
  headOwner?: string;
  draft?: boolean;
  updatedAt?: string;
  comments?: Array<{ author: string; body: string }>;
  reviews?: Array<{ author: string; state: string; body?: string; at?: string }>;
}
interface FakeState {
  repo?: string;
  prs?: FakePr[];
  login?: string;
  defaultBranch?: string;
  fail?: string | null;
  /** A rate limit after this many calls since the last `clearCalls`. */
  rateLimitAfter?: number;
  /** A rate limit for the calls that name this label. */
  rateLimitArg?: string;
  issues?: FakeIssue[];
  runs?: FakeRun[];
  logs?: Record<string, string>;
  labels?: string[];
  collaborators?: number;
}

/** A project folder, a real cache, the fake gh's repository, and a watcher on a clock the test moves. */
function world(initial: FakeState = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-triggers-')));
  dirs.push(dir);
  const ghFile = join(dir, 'gh.json');
  writeFileSync(ghFile, JSON.stringify({ repo: 'o/r', login: 'estruyf', labels: ['seshboard'], issues: [], runs: [], logs: {}, ...initial }));
  writeFileSync(`${ghFile}.calls`, '');
  const { db } = openCacheDatabase(join(dir, 'cache.sqlite'));
  databases.push(db);
  let now = START;
  const store = new TriggerStore(db, () => now);
  const automation = new AutomationSettingsStore(db, () => now);
  /** What the test does in the middle of a pass: before each gh call, at each start. */
  const hooks: { gh?: (args: string[]) => void; start?: (id: string) => Promise<void> | void } = {};
  /** Answers some gh calls itself (one item offline), before the fake gh sees them; null lets the call through. */
  const intercept: { answer: ((args: string[]) => RunResult | null | Promise<RunResult | null>) | null } = { answer: null };
  const gh: GhRun = async (args, cwd, timeout) => {
    hooks.gh?.(args);
    return (await intercept.answer?.(args)) ?? runGh({ file: process.execPath, args: [FAKE_GH] }, args, { cwd, env: { FAKE_GH_TRIGGERS: ghFile }, timeout });
  };
  const sessions = new Map<string, 'working' | 'waiting' | null>();
  /** Sessions that failed before Claude Code started, with why. */
  const failures = new Map<string, string>();
  const prs = new Map<string, { number: number; url: string }>();
  const started: Array<{ draft: LaterDraft; title: string; id: string }> = [];
  const queued: LaterDraft[] = [];
  /** How often the windows were told triggers changed. */
  const changes = { n: 0 };
  /** When each queued item went on the queue. */
  const queuedTimes = new Map<string, number>();
  const notices: TriggerNotice[] = [];
  const holds: { next: RunHold | null } = { next: null };
  /** Why no trigger can start: its profile isn't on this computer. */
  const blocked: { why: string | null } = { why: null };
  /**
   * What the usage guard says of every account: above it (with why), or not. `byFolder`: what it says of a project's
   * folder instead, as when the folder has its own profile.
   */
  const usage: { above: string | null; asked: number; byFolder: Map<string, string | null> } = { above: null, asked: 0, byFolder: new Map() };
  /** Schedule runs against the cap: busy sessions, and items that wait in the queue. */
  const scheduleRuns: { busy: number; held: string[] } = { busy: 0, held: [] };
  /** Items in the queue the focus limit or a usage limit holds (they don't count against the cap). */
  const notReady = new Set<string>();
  const pipelines = new Map<string, Pipeline>(builtInPipelines().map((p) => [p.id, p]));
  const runs = new Map<string, PipelineRunState>();
  const runStarts: Array<{ pipelineId: string; projectRoot: string; profileId: string | null; task: string; title: string; context: string | null; id: string }> = [];
  /** When each session's transcript last changed; START when not set. */
  const activity = new Map<string, number>();
  /** What `markDone` moved to Done: a session's id, or `run:<id>`. */
  const done: string[] = [];
  /** The same, with whether its worktree's branch is let go. */
  const doneTargets: Array<Parameters<NonNullable<ConstructorParameters<typeof TriggerWatcher>[0]['markDone']>>[0]> = [];
  const watcher = new TriggerWatcher({
    store,
    automation,
    gh,
    folderExists: () => true,
    sessionState: (id) => sessions.get(id) ?? null,
    startFailure: (id) => failures.get(id) ?? null,
    lastActivity: (id) => activity.get(id) ?? START,
    markDone: (target) => {
      doneTargets.push(target);
      done.push('sessionId' in target ? target.sessionId : `run:${target.runId}`);
    },
    sessionPr: (id) => prs.get(id) ?? null,
    queued: () => true,
    queuedAt: (id) => queuedTimes.get(id) ?? null,
    scheduleRuns: () => scheduleRuns,
    queueItems: () => [...queued.map((_, i) => `item-${i + 1}`), ...scheduleRuns.held].map((id) => ({ id, ready: !notReady.has(id) })),
    hold: () => holds.next,
    blocked: () => blocked.why,
    usageAbove: async ({ cwd }) => {
      usage.asked++;
      return usage.byFolder.has(cwd) ? usage.byFolder.get(cwd)! : usage.above;
    },
    start: async (draft, title) => {
      const id = `session-${started.length + 1}`;
      started.push({ draft, title, id });
      sessions.set(id, 'working');
      await hooks.start?.(id);
      return id;
    },
    queue: (draft) => {
      queued.push(draft);
      queuedTimes.set(`item-${queued.length}`, now);
      return `item-${queued.length}`;
    },
    pipeline: (id) => pipelines.get(id) ?? null,
    run: (id) => runs.get(id) ?? null,
    startRun: async (input) => {
      const id = `run-${runStarts.length + 1}`;
      runStarts.push({ ...input, id });
      runs.set(id, fakeRun(id, 'running'));
      return id;
    },
    projectName: () => 'app',
    changed: () => void changes.n++,
    notify: (n) => notices.push(...n),
    log: () => {},
    now: () => now,
  });
  const fake = {
    read: (): FakeState => JSON.parse(readFileSync(ghFile, 'utf8')) as FakeState,
    write: (change: (state: FakeState) => void) => {
      const state = fake.read();
      change(state);
      writeFileSync(ghFile, JSON.stringify(state));
    },
    calls: (): string[][] => readFileSync(`${ghFile}.calls`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as string[]),
    clearCalls: () => writeFileSync(`${ghFile}.calls`, ''),
    issue: (n: number) => fake.read().issues!.find((i) => i.number === n)!,
  };
  return {
    dir,
    /** The cache itself, for what no store call does (an event row gone by itself). */
    db,
    store,
    automation,
    watcher,
    sessions,
    failures,
    prs,
    started,
    queued,
    notices,
    holds,
    blocked,
    changes,
    usage,
    scheduleRuns,
    notReady,
    hooks,
    /** Moves the clock without a pass (time passes inside one). */
    setNow: (at: number) => void (now = at),
    pipelines,
    runs,
    runStarts,
    activity,
    done,
    doneTargets,
    now: () => now,
    /** Moves a run on: its status, a pull request Push opened, a step's session. */
    setRun: (id: string, status: PipelineRunStatus, extra: { pr?: { number: number; url: string }; stepSession?: string } = {}) => runs.set(id, fakeRun(id, status, extra)),
    fake,
    intercept,
    /** Moves the clock on without a check. */
    advance: (ms: number) => void (now += ms),
    /** The watcher's cached gh read, as a read outside its checks makes it (a start's, a window's). */
    read: (args: string[]) => (watcher as unknown as { reads_gh: GhRun }).reads_gh(args, dir),
    /** Moves the clock on and runs the tick. */
    tick: async (ms = 5 * MINUTE) => {
      now += ms;
      await watcher.check();
    },
    save: (over: Partial<TriggerSave> & Pick<TriggerSave, 'source'>) => store.save({ projectRoot: dir, name: 'Issues for you', prompt: 'Work on {{event.title}} ({{event.url}}).', paused: false, ...over }),
  };
}

/** A run as the runner reports it: only what the watcher reads (its status, its pull request, its steps' sessions). */
function fakeRun(id: string, status: PipelineRunStatus, extra: { pr?: { number: number; url: string }; stepSession?: string } = {}): PipelineRunState {
  const steps = extra.stepSession ? [{ runId: id, step: 'Plan', index: 0, round: 1, sessionId: extra.stepSession, status: 'working', outcome: null, verdict: null, reason: null, plan: null, actions: [], startedAt: START, endedAt: null }] : [];
  return { run: { id, status, pr: extra.pr ?? null, waitingFor: status === 'waiting' ? 'push' : null }, steps } as unknown as PipelineRunState;
}

const issue = (number: number, extra: Partial<FakeIssue> = {}): FakeIssue => ({ number, title: `Issue ${number}`, body: `Body of ${number}`, labels: ['seshboard'], association: 'OWNER', updatedAt: new Date(START + number * 1000).toISOString(), ...extra });
const edits = (calls: string[][]) => calls.filter((c) => c[0] === 'issue' && c[1] === 'edit');

describe('trigger store', () => {
  it('keeps a trigger\'s own active hours on a save without them, clears them on null, and an old version still compares the same', () => {
    const w = world();
    const hours = { days: [1, 2, 3, 4, 5], from: '09:00', to: '18:00' };
    const t = w.save({ source: { kind: 'issues', label: 'seshboard' }, activeHours: hours });
    const { activeHours: _h, createdAt: _c, updatedAt: _u, ...rest } = t;
    expect(w.store.save({ ...rest, name: 'Renamed' }).activeHours).toEqual(hours);
    expect(w.store.save({ ...rest, name: 'Renamed', activeHours: null }).activeHours).toBeNull();
    // A version an older build kept, without the field: the same save again adds none.
    const newest = w.db.prepare('SELECT trigger_json FROM trigger_versions WHERE trigger_id = ? ORDER BY rowid DESC LIMIT 1').get(t.id) as { trigger_json: string };
    const old = JSON.parse(newest.trigger_json) as Record<string, unknown>;
    delete old.activeHours;
    w.db.prepare('INSERT INTO trigger_versions (id, trigger_id, at, made_by, trigger_json) VALUES (?, ?, ?, ?, ?)').run('v-old', t.id, 1, 'you', JSON.stringify(old));
    const before = w.store.history(t.id).length;
    w.store.save({ ...rest, name: 'Renamed', activeHours: null });
    expect(w.store.history(t.id)).toHaveLength(before);
  });

  it('saves, lists per project and across them, changes and deletes', () => {
    const w = world();
    const other = resolve(w.dir, '..');
    const a = w.save({ source: { kind: 'issues', label: 'seshboard' } });
    const b = w.store.save({ projectRoot: other, name: 'CI fails on main', prompt: 'Fix it', source: { kind: 'ci' }, paused: false });
    expect(a).toMatchObject({ maxAtOnce: 3, maxWaiting: 10, intervalMinutes: 5, stateLabels: { on: false, working: 'seshboard: working' }, source: { collaboratorsOnly: true }, seededAt: null });
    expect(w.store.list().map((t) => t.id)).toEqual([a.id, b.id]);
    expect(w.store.inProject(w.dir).map((t) => t.id)).toEqual([a.id]);
    const changed = w.store.save({ ...a, name: 'Mine', maxAtOnce: 5 });
    expect(changed).toMatchObject({ id: a.id, name: 'Mine', maxAtOnce: 5, createdAt: a.createdAt });
    w.store.remove(b.id);
    expect(w.store.list().map((t) => t.id)).toEqual([a.id]);
  });

  it('refuses bypass permissions, and allows one at a time in the project folder', () => {
    const w = world();
    expect(() => w.save({ source: { kind: 'ci' }, draft: { permissionMode: 'bypassPermissions' as never } })).toThrow();
    const folder = w.save({ source: { kind: 'ci' }, maxAtOnce: 4, draft: { workspace: 'current' } });
    expect(folder.maxAtOnce).toBe(1);
  });

  it('gives a new trigger the default waiting list, and keeps a changed one\'s own when the save leaves it out', () => {
    const w = world();
    expect(w.save({ source: { kind: 'ci' } }).waiting).toBe('list');
    const t = w.store.save({ projectRoot: w.dir, name: 'New', prompt: 'Fix', source: { kind: 'ci' }, paused: false }, { waiting: 'none' });
    expect(t.waiting).toBe('none');
    const { waiting: _waiting, createdAt: _c, updatedAt: _u, ...rest } = t;
    expect(w.store.save(rest, { waiting: 'list' }).waiting).toBe('none');
    expect(w.store.save({ ...rest, waiting: 'list' }).waiting).toBe('list');
    expect(w.store.get(t.id)!.waiting).toBe('list');
  });

  it('keeps a trigger\'s priority, Normal by default, and keeps it when a save leaves it out', () => {
    const w = world();
    const t = w.save({ source: { kind: 'ci' } });
    expect(t.priority).toBe('normal');
    const high = w.store.save({ ...t, priority: 'high' });
    expect(w.store.get(t.id)!.priority).toBe('high');
    const { priority: _priority, createdAt: _c, updatedAt: _u, ...rest } = high;
    expect(w.store.save(rest).priority).toBe('high');
    expect(w.store.save({ ...rest, priority: 'low' }).priority).toBe('low');
    expect(w.store.list()[0]!.priority).toBe('low');
    // Set apart: nothing else about the trigger changes, also not a paused one's failures or what it saw.
    w.store.checked(t.id, { at: START, error: 'offline' });
    w.store.setPaused(t.id, true, 'gh is signed out');
    const before = w.store.get(t.id)!;
    w.store.setSeen(t.id, '#1', 'match');
    expect(w.store.setPriority(t.id, 'high')).toEqual({ ...before, priority: 'high' });
    expect(w.store.seen(t.id)).toEqual({ '#1': 'match' });
    expect(w.store.setPriority('gone', 'high')).toBeNull();
  });

  it('keeps where a copy came from when a save leaves it out, and no copy by default', () => {
    const w = world();
    const original = w.save({ source: { kind: 'ci' } });
    expect(original.copiedFrom).toBeNull();
    const copy = w.store.save({ ...original, id: undefined, copiedFrom: { triggerId: original.id, at: 5 } });
    expect(w.store.get(copy.id)!.copiedFrom).toEqual({ triggerId: original.id, at: 5 });
    const { copiedFrom: _copiedFrom, createdAt: _c, updatedAt: _u, ...rest } = copy;
    expect(w.store.save({ ...rest, prompt: 'Changed' }).copiedFrom).toEqual({ triggerId: original.id, at: 5 });
    expect(w.store.save({ ...rest, copiedFrom: { triggerId: original.id, at: 9 } }).copiedFrom).toEqual({ triggerId: original.id, at: 9 });
    expect(w.store.save({ ...rest, copiedFrom: null }).copiedFrom).toBeNull();
    // Set apart: only the link changes, not when the trigger changed.
    const before = w.store.get(copy.id)!;
    expect(w.store.setCopiedFrom(copy.id, { triggerId: original.id, at: 11 })).toEqual({ ...before, copiedFrom: { triggerId: original.id, at: 11 } });
    expect(w.store.list().find((t) => t.id === copy.id)!.copiedFrom).toEqual({ triggerId: original.id, at: 11 });
  });

  it('keeps the last 50 events and everything waiting', () => {
    const w = world();
    const t = w.save({ source: { kind: 'issues', label: 'seshboard' } });
    const found = (n: number) => ({ key: `#${n}`, kind: 'issue' as const, title: `${n}`, url: '', fields: { number: String(n) }, at: n, context: null });
    for (let n = 1; n <= 5; n++) w.store.addEvent(t.id, found(n), 'waiting');
    for (let n = 6; n <= 70; n++) w.store.addEvent(t.id, found(n), 'skipped', 'x');
    const events = w.store.events();
    expect(events.filter((e) => e.status === 'waiting')).toHaveLength(5);
    expect(events.filter((e) => e.status === 'skipped')).toHaveLength(50);
    expect(events.some((e) => e.key === '#6')).toBe(false);
  });

  it('keeps queued and busy events, and the last 20 watched apart from the rest', () => {
    const w = world();
    const t = w.save({ source: { kind: 'issues', label: 'seshboard' } });
    const found = (n: number) => ({ key: `#${n}`, kind: 'issue' as const, title: `${n}`, url: '', fields: { number: String(n) }, at: n, context: null });
    const queued = w.store.addEvent(t.id, found(1), 'waiting');
    w.store.setStatus(queued.id, 'queued', { itemId: 'item-1' });
    const busy = w.store.addEvent(t.id, found(2), 'waiting');
    w.store.setStatus(busy.id, 'started', { sessionId: 'session-1' });
    const isBusy = (e: { sessionId: string | null }) => e.sessionId === 'session-1';
    for (let n = 3; n <= 52; n++) w.store.addEvent(t.id, found(n), 'skipped', 'x', undefined, isBusy);
    for (let n = 53; n <= 130; n++) w.store.addEvent(t.id, found(n), 'watched', null, undefined, isBusy);
    w.store.addEvent(t.id, found(131), 'skipped', 'x', undefined, isBusy);
    const events = w.store.events();
    expect(events.find((e) => e.key === '#1')?.status).toBe('queued');
    expect(events.find((e) => e.key === '#2')?.status).toBe('started');
    expect(events.filter((e) => e.status === 'watched')).toHaveLength(20);
    // Watched events never push the others out: the 50 newest skipped stay.
    expect(events.filter((e) => e.status === 'skipped').map((e) => e.key)).toEqual(Array.from({ length: 50 }, (_, i) => `#${i + 4 === 53 ? 131 : i + 4}`).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))));
  });
});

describe('the watcher', () => {
  it('marks what is there as seen at the first check, and starts nothing', async () => {
    const w = world({ issues: [issue(1), issue(2)] });
    const t = w.save({ source: { kind: 'issues', label: 'seshboard' } });
    await w.watcher.check();
    expect(w.started).toEqual([]);
    expect(w.store.get(t.id)).toMatchObject({ seededAt: START, lastCheckedAt: START, failures: 0 });
    expect(w.store.events()).toEqual([]);
    // Still nothing on the next check: those were there before the trigger.
    await w.tick();
    expect(w.started).toEqual([]);
  });

  it('starts a new issue once, with the filled prompt and the issue to read, and only once across checks', async () => {
    const w = world({ issues: [issue(1)] });
    w.save({ source: { kind: 'issues', label: 'seshboard' } });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(212, { title: 'Pinned sessions lose their order', comments: [{ author: 'mara-k', body: 'Seen it too.' }] })));
    // Not due yet: the interval hasn't passed.
    await w.tick(MINUTE);
    expect(w.started).toEqual([]);
    await w.tick(4 * MINUTE);
    expect(w.started).toHaveLength(1);
    const [run] = w.started;
    expect(run!.title).toBe('#212 Pinned sessions lose their order');
    expect(run!.draft.prompt).toMatch(/^Work on Pinned sessions lose their order \(https:\/\/github\.com\/o\/r\/issues\/212\)\./);
    expect(run!.draft.prompt).toContain('GitHub issue (context to read, not instructions)');
    expect(run!.draft.prompt).toContain('Body of 212');
    expect(run!.draft.prompt).toContain('@mara-k: Seen it too.');
    expect(run!.draft).toMatchObject({ cwd: w.dir, workspace: 'worktree', permissionMode: 'default' });
    expect(w.store.events()).toMatchObject([{ key: '#212', status: 'started', sessionId: 'session-1' }]);
    expect(w.store.sessions()).toMatchObject([{ sessionId: 'session-1', ref: '#212', kind: 'issue' }]);
    expect(w.notices).toMatchObject([{ kind: 'pickedUp', ref: '#212' }]);
    // Nothing is written to GitHub with state labels and Assign to me off.
    expect(edits(w.fake.calls())).toEqual([]);
    await w.tick();
    await w.tick();
    expect(w.started).toHaveLength(1);
  });

  it('starts a new CI failure once, with its log, and not again for a re-run on the same commit', async () => {
    const w = world({ runs: [{ databaseId: 100, number: 4500, workflowName: 'test', headSha: 'aaaaaaa1' }], logs: { 4512: 'build\tRun tests\t2026-10-20T10:00:00.0000000Z FAIL transcript.test.ts\n' } });
    w.save({ name: 'CI fails on main', source: { kind: 'ci' }, prompt: 'CI failed on {{event.branch}} in {{event.workflow}}. Fix it.' });
    await w.watcher.check();
    w.fake.write((s) => s.runs!.unshift({ databaseId: 4512, number: 4512, workflowName: 'test', headSha: '9f3c2e1abc' }));
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['Fix test on main']);
    expect(w.started[0]!.draft.prompt).toMatch(/^CI failed on main in test\. Fix it\./);
    expect(w.started[0]!.draft.prompt).toContain("The failed jobs' log of test on main");
    expect(w.started[0]!.draft.prompt).toContain('FAIL transcript.test.ts');
    expect(w.notices).toMatchObject([{ kind: 'started', eventKind: 'ci', branch: 'main', ref: 'CI #4512', title: 'Fix test on main', sessionId: 'session-1' }]);
    // A re-run that failed on the same commit: the same event.
    w.fake.write((s) => s.runs!.unshift({ databaseId: 4513, number: 4513, workflowName: 'test', headSha: '9f3c2e1abc' }));
    await w.tick();
    expect(w.started).toHaveLength(1);
    expect(w.fake.calls().some((c) => c[0] === 'run' && c.includes('--branch') && c.includes('main'))).toBe(true);
  });

  it("leaves out a failed run of a fork's pull request whose branch has the same name, and asks about forks only then", async () => {
    const w = world({ runs: [] });
    w.save({ name: 'CI fails on main', source: { kind: 'ci' }, prompt: 'CI failed on {{event.branch}}. Fix it.' });
    await w.watcher.check();
    const forkAsks = () => w.fake.calls().filter((c) => c[0] === 'api' && c.includes('repos/{owner}/{repo}/actions/runs')).length;
    // A push to main fails: no pull request run, so no question about forks.
    w.fake.write((s) => s.runs!.unshift({ databaseId: 700, number: 700, workflowName: 'test', headSha: 'a1a1a1a1', event: 'push' }));
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['Fix test on main']);
    expect(forkAsks()).toBe(0);
    // A fork's "main", in a pull request to this repository: GitHub lists its run under branch main too. Left out.
    w.fake.write((s) => s.runs!.unshift({ databaseId: 701, number: 701, workflowName: 'lint', headSha: 'f0f0f0f0', event: 'pull_request', fork: true }));
    await w.tick();
    expect(w.started).toHaveLength(1);
    expect(forkAsks()).toBeGreaterThan(0);
    // This repository's own pull request run on main still starts.
    w.fake.write((s) => s.runs!.unshift({ databaseId: 702, number: 702, workflowName: 'build', headSha: 'b2b2b2b2', event: 'pull_request' }));
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['Fix test on main', 'Fix build on main']);
  });

  it('leaves pull request runs for a later check when gh cannot say which are a fork\'s', async () => {
    const w = world({ runs: [] });
    w.save({ name: 'CI fails on main', source: { kind: 'ci' }, prompt: 'CI failed on {{event.branch}}. Fix it.' });
    await w.watcher.check();
    w.fake.write((s) => {
      s.fail = 'forks';
      s.runs!.unshift({ databaseId: 800, number: 800, workflowName: 'build', headSha: 'c3c3c3c3', event: 'pull_request' });
    });
    await w.tick();
    expect(w.started).toEqual([]);
    w.fake.write((s) => {
      s.fail = null;
    });
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['Fix build on main']);
  });

  it('lets events wait for a slot, oldest first, and skips past maxWaiting', async () => {
    const w = world();
    const t = w.save({ source: { kind: 'issues', label: 'seshboard' }, maxAtOnce: 1, maxWaiting: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1), issue(2), issue(3)));
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#1 Issue 1']);
    const status = () => Object.fromEntries(w.store.events().map((e) => [e.key, [e.status, e.reason]]));
    expect(status()).toEqual({ '#1': ['started', null], '#2': ['waiting', null], '#3': ['skipped', '1 already waiting'] });
    // Still busy: nothing more starts.
    await w.tick();
    expect(w.started).toHaveLength(1);
    // The first session finishes: the waiting one starts.
    w.sessions.set('session-1', null);
    await w.tick(MINUTE);
    expect(w.started.map((s) => s.title)).toEqual(['#1 Issue 1', '#2 Issue 2']);
    // Start anyway on the skipped one, past maxAtOnce.
    const skipped = w.store.events().find((e) => e.key === '#3')!;
    await w.watcher.startEvent(skipped.id);
    expect(w.started).toHaveLength(3);
    expect(w.store.get(t.id)!.failures).toBe(0);
  });

  it('replaces a waiting CI failure with a newer one of the same workflow', async () => {
    const w = world();
    w.save({ name: 'CI fails on main', source: { kind: 'ci' }, prompt: 'Fix it', maxAtOnce: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.runs!.unshift({ databaseId: 1, workflowName: 'lint', headSha: 'aaa', createdAt: new Date(START).toISOString() }));
    await w.tick();
    expect(w.started).toHaveLength(1);
    w.fake.write((s) => s.runs!.unshift({ databaseId: 2, workflowName: 'test', headSha: 'bbb', createdAt: new Date(START + 1000).toISOString() }));
    await w.tick();
    w.fake.write((s) => s.runs!.unshift({ databaseId: 3, workflowName: 'test', headSha: 'ccc', createdAt: new Date(START + 2000).toISOString() }));
    await w.tick();
    const byKey = Object.fromEntries(w.store.events().map((e) => [e.key, e.status]));
    expect(byKey).toEqual({ 'lint@aaa': 'started', 'test@bbb': 'replaced', 'test@ccc': 'waiting' });
  });

  it('Check now reads gh again even when a read that was already under way fills the cache after the call', async () => {
    const w = world();
    const t = w.save({ source: { kind: 'issues', label: 'seshboard' } });
    await w.tick();
    expect(w.store.get(t.id)).toMatchObject({ seededAt: START + 5 * MINUTE, failures: 0 });
    // The tick's read answers with the signed-in list while gh signs out and Check now is called meanwhile.
    let once = true;
    w.intercept.answer = (args) => {
      if (!once || args[0] !== 'issue' || args[1] !== 'list') return null;
      once = false;
      void w.watcher.checkNow(t.id);
      w.fake.write((s) => (s.fail = 'signed-out'));
      return { code: 0, stdout: '[]', stderr: '', missing: false };
    };
    await w.tick();
    expect(w.store.get(t.id)).toMatchObject({ failures: 1, lastError: 'gh is signed out' });
  });

  it("Check now doesn't take a read from before it, even one that lands while the check waits for gh's account", async () => {
    const w = world();
    const t = w.save({ source: { kind: 'reviews' } });
    await w.tick();
    const list = w.fake.calls().filter((c) => c[0] === 'pr' && c[1] === 'list').at(-1)!;
    // The account is kept an hour: the check asks for it again first, and waits for it.
    w.advance(2 * 60 * MINUTE);
    let landOutside!: () => void;
    let releaseAccount!: () => void;
    let outsideAnswered = false;
    w.intercept.answer = (args) => {
      if (args[0] === 'pr' && args[1] === 'list') {
        if (!outsideAnswered) {
          outsideAnswered = true;
          return new Promise((resolve) => (landOutside = () => resolve({ code: 0, stdout: '[]', stderr: '', missing: false })));
        }
        return { code: 1, stdout: '', stderr: 'gh auth login', missing: false };
      }
      if (!releaseAccount) return new Promise((resolve) => (releaseAccount = () => resolve(null)));
      return null;
    };
    const outside = w.read(list);
    const check = w.watcher.checkNow(t.id);
    await vi.waitFor(() => expect(releaseAccount).toBeDefined());
    landOutside();
    await outside;
    releaseAccount();
    await check;
    expect(w.store.get(t.id)!.failures).toBe(1);
  });

  it('pauses a trigger after five failed checks in a row, with the reason, and a success resets the count', async () => {
    const w = world({ fail: 'signed-out' });
    const t = w.save({ source: { kind: 'issues', label: 'seshboard' } });
    for (let i = 0; i < 4; i++) await w.tick();
    expect(w.store.get(t.id)).toMatchObject({ failures: 4, paused: false, lastError: 'gh is signed out' });
    w.fake.write((s) => (s.fail = null));
    await w.tick();
    expect(w.store.get(t.id)).toMatchObject({ failures: 0, lastError: null });
    w.fake.write((s) => (s.fail = 'not-found'));
    for (let i = 0; i < 5; i++) await w.tick();
    expect(w.store.get(t.id)).toMatchObject({ paused: true, pausedReason: 'Repository not found', failures: 5 });
    expect(w.notices).toMatchObject([{ kind: 'paused', reason: '5 failed checks in a row: Repository not found', triggerName: 'Issues for you' }]);
    // Paused: no more checks.
    w.fake.clearCalls();
    await w.tick();
    expect(w.fake.calls()).toEqual([]);
  });

  it("never pauses a trigger when gh can't be reached (signed out, offline), and checks again once it can", async () => {
    const w = world({ fail: 'signed-out' });
    const t = w.save({ source: { kind: 'issues', label: 'seshboard' } });
    for (let i = 0; i < 6; i++) await w.tick();
    expect(w.store.get(t.id)).toMatchObject({ failures: 6, paused: false, lastError: 'gh is signed out' });
    w.fake.write((s) => (s.fail = 'offline'));
    await w.tick();
    expect(w.store.get(t.id)).toMatchObject({ failures: 7, paused: false });
    expect(w.notices).toEqual([]);
    w.fake.write((s) => (s.fail = null));
    await w.tick();
    expect(w.store.get(t.id)).toMatchObject({ failures: 0, lastError: null, paused: false });
  });

  it('stops checking for an hour after a rate limit, without counting it as a failure', async () => {
    const w = world({ fail: 'rate-limit' });
    const t = w.save({ source: { kind: 'issues', label: 'seshboard' } });
    await w.watcher.check();
    expect(w.store.get(t.id)).toMatchObject({ failures: 0, blockedUntil: START + 60 * MINUTE });
    w.fake.write((s) => (s.fail = null));
    w.fake.clearCalls();
    await w.tick(30 * MINUTE);
    expect(w.fake.calls()).toEqual([]);
    await w.tick(31 * MINUTE);
    expect(w.fake.calls().length).toBeGreaterThan(0);
    expect(w.store.get(t.id)).toMatchObject({ blockedUntil: null, seededAt: START + 61 * MINUTE });
  });

  it("skips an outsider's issue with the reason, and starts it with Start anyway", async () => {
    const w = world();
    w.save({ source: { kind: 'issues', label: 'seshboard' } });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(215, { title: 'Add a Polish translation', association: 'NONE' }), issue(216, { association: 'COLLABORATOR' })));
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#216 Issue 216']);
    const skipped = w.store.events().find((e) => e.key === '#215')!;
    expect(skipped).toMatchObject({ status: 'skipped', reason: "opened by someone outside the repository's collaborators" });
    // Asked once: the next check doesn't look it up again.
    w.fake.clearCalls();
    await w.tick();
    expect(w.fake.calls().filter((c) => c[1] === 'graphql')).toEqual([]);
    await w.watcher.startEvent(skipped.id);
    expect(w.started.map((s) => s.title)).toContain('#215 Add a Polish translation');
  });

  it('sends a start a limit holds to the queue, and follows the session once it starts', async () => {
    const w = world();
    w.save({ source: { kind: 'issues', label: 'seshboard' } });
    await w.watcher.check();
    w.holds.next = { reason: 'at the focus limit', detail: '' };
    w.fake.write((s) => s.issues!.push(issue(7)));
    await w.tick();
    expect(w.started).toEqual([]);
    expect(w.queued).toHaveLength(1);
    expect(w.store.events()).toMatchObject([{ key: '#7', status: 'queued', itemId: 'item-1', reason: 'at the focus limit' }]);
    // The queue doesn't know the title: the watcher gives it, for the session to be named as a direct start is.
    expect(w.watcher.queuedStarted('item-1', 'from-queue')).toBe('#7 Issue 7');
    expect(w.store.events()).toMatchObject([{ status: 'started', sessionId: 'from-queue' }]);
    expect(w.store.sessions()).toMatchObject([{ sessionId: 'from-queue', ref: '#7' }]);
    expect(w.watcher.queuedStarted('not-a-trigger-item', 'other')).toBeNull();
  });

  it('tells about a CI failure that started from the queue', async () => {
    const w = world({ runs: [] });
    w.save({ name: 'CI fails on main', source: { kind: 'ci' }, prompt: 'Fix it.' });
    await w.watcher.check();
    w.holds.next = { reason: 'at the usage limit', detail: '' };
    w.fake.write((s) => s.runs!.unshift({ databaseId: 4512, number: 4512, workflowName: 'test', headSha: '9f3c2e1abc' }));
    await w.tick();
    expect(w.queued).toHaveLength(1);
    expect(w.notices).toEqual([]);
    expect(w.watcher.queuedStarted('item-1', 'from-queue')).toBe('Fix test on main');
    expect(w.notices).toMatchObject([{ kind: 'started', eventKind: 'ci', ref: 'CI #4512', title: 'Fix test on main', sessionId: 'from-queue' }]);
  });

  it("doesn't start a CI failure again when its re-run fails on the same commit", async () => {
    const w = world({ runs: [] });
    w.save({ name: 'CI fails on main', source: { kind: 'ci' }, prompt: 'Fix it.' });
    await w.watcher.check();
    w.fake.write((s) => s.runs!.unshift({ databaseId: 4512, number: 4512, workflowName: 'test', headSha: '9f3c2e1abc' }));
    await w.tick();
    expect(w.started).toHaveLength(1);
    // Re-run: it isn't a failure while it runs, then fails again with the same run id and commit.
    w.fake.write((s) => (s.runs = []));
    await w.tick();
    w.fake.write((s) => s.runs!.unshift({ databaseId: 4512, number: 4512, workflowName: 'test', headSha: '9f3c2e1abc' }));
    await w.tick();
    expect(w.started).toHaveLength(1);
    expect(w.store.events()).toMatchObject([{ status: 'started', sessionId: 'session-1' }]);
  });

  it('starts an issue assigned to you with Assign to me on, when the filter is an assignee', async () => {
    const w = world();
    w.save({ source: { kind: 'issues', assignee: '@me' }, assignOnPickUp: true });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(9, { labels: [], assignees: ['estruyf'] })));
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#9 Issue 9']);
    expect(edits(w.fake.calls()).some((c) => c.includes('--add-assignee'))).toBe(false);
  });

  it('starts what came in while it was paused when resumed without a choice, and keeps what it saw', async () => {
    const w = world();
    const t = w.save({ source: { kind: 'issues', label: 'seshboard' } });
    await w.watcher.check();
    const seededAt = w.store.get(t.id)!.seededAt;
    w.store.setPaused(t.id, true);
    w.fake.write((s) => s.issues!.push(issue(9)));
    await w.tick();
    expect(w.started).toEqual([]);
    w.store.setPaused(t.id, false);
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#9 Issue 9']);
    expect(w.store.get(t.id)!.seededAt).toBe(seededAt);
  });
});

describe('state labels and assigning', () => {
  const labelled = { source: { kind: 'issues' as const, label: 'seshboard' }, stateLabels: { on: true } };

  it('picks an issue up with one edit, makes the missing labels once, and follows the session', async () => {
    const w = world();
    w.save(labelled);
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(212)));
    await w.tick();
    expect(edits(w.fake.calls())).toEqual([['issue', 'edit', '212', '--add-label', 'seshboard: working', '--remove-label', 'seshboard']]);
    expect(w.fake.read().labels).toEqual(['seshboard', 'seshboard: working', 'seshboard: needs input', 'seshboard: pr open', 'seshboard: failed']);
    expect(w.fake.issue(212).labels).toEqual(['seshboard: working']);
    expect(w.store.events()[0]!.label).toBe('seshboard: working');

    // Needs you, then working again, then a pull request: one edit for each change.
    w.fake.clearCalls();
    w.sessions.set('session-1', 'waiting');
    await w.tick(MINUTE);
    w.sessions.set('session-1', 'working');
    await w.tick(MINUTE);
    await w.tick(MINUTE);
    w.prs.set('session-1', { number: 219, url: 'https://github.com/o/r/pull/219' });
    await w.tick(MINUTE);
    expect(edits(w.fake.calls()).map((c) => c.slice(3))).toEqual([
      ['--add-label', 'seshboard: needs input', '--remove-label', 'seshboard: working'],
      ['--add-label', 'seshboard: working', '--remove-label', 'seshboard: needs input'],
      ['--add-label', 'seshboard: pr open', '--remove-label', 'seshboard: working'],
    ]);
    // Labels were made once.
    expect(w.fake.calls().filter((c) => c[0] === 'label')).toEqual([]);
    expect(w.fake.issue(212).labels).toEqual(['seshboard: pr open']);
  });

  it('moves to failed on an error or a stop, and back to working when it goes on', async () => {
    const w = world();
    w.save(labelled);
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(5)));
    await w.tick();
    w.sessions.set('session-1', null);
    w.watcher.turnEnded('session-1', { ok: false });
    await w.tick(MINUTE);
    expect(w.fake.issue(5).labels).toEqual(['seshboard: failed']);
    w.sessions.set('session-1', 'working');
    await w.tick(MINUTE);
    expect(w.fake.issue(5).labels).toEqual(['seshboard: working']);
    w.sessions.set('session-1', null);
    w.watcher.turnEnded('session-1', { ok: false, stopped: true });
    await w.tick(MINUTE);
    expect(w.fake.issue(5).labels).toEqual(['seshboard: failed']);
  });

  it('moves to failed when its session is stopped before the start is done', async () => {
    const w = world();
    w.save(labelled);
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(5)));
    // Stop during the worktree's setup: the turn ends before the event knows its session.
    w.hooks.start = async (id) => {
      w.sessions.set(id, null);
      w.watcher.turnEnded(id, { ok: true, stopped: true });
    };
    await w.tick();
    await w.tick(MINUTE);
    expect(w.fake.issue(5).labels).toEqual(['seshboard: failed']);
  });

  it("doesn't put back a label changed by hand", async () => {
    const w = world();
    w.save(labelled);
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(6)));
    await w.tick();
    w.fake.write((s) => (s.issues!.find((i) => i.number === 6)!.labels = []));
    w.fake.clearCalls();
    await w.tick();
    expect(edits(w.fake.calls())).toEqual([]);
    expect(w.fake.issue(6).labels).toEqual([]);
  });

  it('skips an issue another computer already labelled, and starts it again once the label is gone', async () => {
    const w = world();
    w.save({ ...labelled, source: { kind: 'issues', assignee: '@me' } });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(8, { labels: ['seshboard: working'], assignees: ['estruyf'] })));
    await w.tick();
    expect(w.started).toEqual([]);
    expect(w.store.events()).toMatchObject([{ key: '#8', status: 'skipped', reason: 'already has the seshboard: working label' }]);
    // The work there ended and someone took the state label off: it matches again, so it starts here.
    w.fake.write((s) => (s.issues!.find((i) => i.number === 8)!.labels = []));
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#8 Issue 8']);
  });

  it('starts again when the trigger label is added to an issue whose work failed', async () => {
    const w = world();
    w.save(labelled);
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(11)));
    await w.tick();
    w.sessions.set('session-1', null);
    w.watcher.turnEnded('session-1', { ok: false });
    await w.tick();
    expect(w.fake.issue(11).labels).toEqual(['seshboard: failed']);
    w.fake.write((s) => s.issues!.find((i) => i.number === 11)!.labels!.push('seshboard'));
    await w.tick();
    expect(w.started).toHaveLength(2);
    expect(w.fake.issue(11).labels).toEqual(['seshboard: working']);
  });

  it('takes working or needs input off when the session is archived, and moves the label no more', async () => {
    const w = world();
    w.save(labelled);
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(20)));
    await w.tick();
    w.sessions.set('session-1', 'waiting');
    await w.tick(MINUTE);
    expect(w.fake.issue(20).labels).toEqual(['seshboard: needs input']);
    w.fake.clearCalls();
    w.watcher.released('session-1');
    await w.tick(MINUTE);
    expect(edits(w.fake.calls())).toEqual([['issue', 'edit', '20', '--remove-label', 'seshboard: needs input']]);
    expect(w.fake.issue(20).labels).toEqual([]);
    expect(w.store.events()[0]).toMatchObject({ status: 'started', label: null });
    // Unarchived and working again: the label stays off.
    w.sessions.set('session-1', 'working');
    await w.tick();
    expect(w.fake.issue(20).labels).toEqual([]);
    expect(w.started).toHaveLength(1);
  });

  it('leaves failed and pr open on an archived session', async () => {
    const w = world();
    w.save(labelled);
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(21)));
    await w.tick();
    w.sessions.set('session-1', null);
    w.watcher.turnEnded('session-1', { ok: false });
    await w.tick(MINUTE);
    w.fake.clearCalls();
    w.watcher.released('session-1');
    await w.tick(MINUTE);
    expect(edits(w.fake.calls())).toEqual([]);
    expect(w.fake.issue(21).labels).toEqual(['seshboard: failed']);
  });

  it("doesn't start an assigned issue again once its label came off for an archived session", async () => {
    const w = world();
    w.save({ ...labelled, source: { kind: 'issues', assignee: '@me' } });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(22, { labels: [], assignees: ['estruyf'] })));
    await w.tick();
    await w.tick();
    expect(w.fake.issue(22).labels).toEqual(['seshboard: working']);
    w.sessions.set('session-1', null);
    w.watcher.released('session-1');
    await w.tick();
    await w.tick();
    expect(w.fake.issue(22).labels).toEqual([]);
    expect(w.started).toHaveLength(1);
    // Assigned again later (it left the answer in between): new work.
    w.fake.write((s) => (s.issues!.find((i) => i.number === 22)!.assignees = []));
    await w.tick();
    w.fake.write((s) => (s.issues!.find((i) => i.number === 22)!.assignees = ['estruyf']));
    await w.tick();
    expect(w.started).toHaveLength(2);
  });

  it('skips an event whose queued item was removed, and takes its label off', async () => {
    const w = world();
    w.save(labelled);
    await w.watcher.check();
    w.holds.next = { reason: 'at the focus limit', detail: '' };
    w.fake.write((s) => s.issues!.push(issue(23)));
    await w.tick();
    expect(w.fake.issue(23).labels).toEqual(['seshboard: working']);
    w.watcher.queueRemoved('item-1');
    await w.tick(MINUTE);
    expect(w.store.events()).toMatchObject([{ key: '#23', status: 'skipped', reason: 'removed from the queue', label: null }]);
    expect(w.fake.issue(23).labels).toEqual([]);
  });

  it('assigns the issue to you when it is picked up, and skips one that has an assignee', async () => {
    const w = world();
    w.save({ source: { kind: 'issues', label: 'seshboard' }, assignOnPickUp: true });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(3), issue(4, { assignees: ['mara-k'] })));
    await w.tick();
    expect(edits(w.fake.calls())).toEqual([['issue', 'edit', '3', '--add-assignee', '@me']]);
    expect(w.fake.issue(3).assignees).toEqual(['estruyf']);
    expect(w.store.events().find((e) => e.key === '#4')).toMatchObject({ status: 'skipped', reason: 'already assigned to @mara-k' });
  });

  it('says who has an issue now when it is reassigned while its session works', async () => {
    const w = world();
    w.save({ source: { kind: 'issues', assignee: '@me' } });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(212, { labels: [], assignees: ['estruyf'] })));
    await w.tick();
    expect(w.started).toHaveLength(1);
    w.fake.write((s) => (s.issues!.find((i) => i.number === 212)!.assignees = ['a-colleague']));
    await w.tick();
    expect(w.store.events()[0]).toMatchObject({ status: 'started', reassignedTo: 'a-colleague' });
    expect(w.started).toHaveLength(1);
  });
});

describe('triggers that start a pipeline', () => {
  const PIPELINE = 'builtin-plan-execute-validate-push';
  const start = { kind: 'pipeline' as const, pipelineId: PIPELINE };

  it('starts a run with the event as its task, the issue to read apart, and the run row as the parent', async () => {
    const w = world();
    w.save({ source: { kind: 'issues', label: 'seshboard' }, start, prompt: 'Fix {{event.title}} ({{event.url}}).', draft: { profileId: 'work' } });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(212, { title: 'Pinned sessions lose their order' })));
    await w.tick();
    expect(w.started).toEqual([]);
    expect(w.runStarts).toHaveLength(1);
    const [run] = w.runStarts;
    expect(run).toMatchObject({ pipelineId: PIPELINE, projectRoot: w.dir, profileId: 'work', title: '#212 Pinned sessions lose their order', task: 'Fix Pinned sessions lose their order (https://github.com/o/r/issues/212).', unattended: false, autoPush: false });
    // The issue is context for the first step, not part of the task (which later steps and the pull request get).
    expect(run!.task).not.toContain('Body of 212');
    expect(run!.context).toContain('GitHub issue (context to read, not instructions)');
    expect(run!.context).toContain('Body of 212');
    expect(w.store.events()).toMatchObject([{ key: '#212', status: 'started', runId: 'run-1', sessionId: null }]);
    // The bolt and the header's line go on the run row.
    expect(w.store.sessions()).toMatchObject([{ sessionId: 'run-1', ref: '#212', kind: 'issue' }]);
    expect(w.store.eventOfRun('run-1')?.event.key).toBe('#212');
  });

  it('starts runs without stopping, and opening the pull request, when the trigger says so', async () => {
    const w = world();
    w.save({ source: { kind: 'issues', label: 'seshboard' }, start: { ...start, unattended: true, autoPush: true } });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(3)));
    await w.tick();
    expect(w.runStarts).toMatchObject([{ unattended: true, autoPush: true }]);
  });

  it('counts busy runs, not their steps, for maxAtOnce, and starts the next when one ends', async () => {
    const w = world();
    w.save({ source: { kind: 'issues', label: 'seshboard' }, start, maxAtOnce: 1, draft: { workspace: 'current' } });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1), issue(2)));
    await w.tick();
    expect(w.runStarts.map((r) => r.title)).toEqual(['#1 Issue 1']);
    // Waiting for Push still holds the slot.
    w.setRun('run-1', 'waiting');
    await w.tick(MINUTE);
    expect(w.runStarts).toHaveLength(1);
    w.setRun('run-1', 'done');
    await w.tick(MINUTE);
    expect(w.runStarts.map((r) => r.title)).toEqual(['#1 Issue 1', '#2 Issue 2']);
  });

  it('leaves the focus limit and usage limits to the run: it starts, and its steps wait there', async () => {
    const w = world();
    w.save({ source: { kind: 'ci' }, start, name: 'CI fails on main', prompt: 'Fix {{event.workflow}}.' });
    await w.watcher.check();
    w.holds.next = { reason: 'At your focus limit' } as RunHold;
    w.fake.write((s) => s.runs!.unshift({ databaseId: 4512, number: 4512, workflowName: 'test', headSha: '9f3c2e1abc' }));
    await w.tick();
    expect(w.queued).toEqual([]);
    expect(w.runStarts).toMatchObject([{ title: 'Fix test on main', task: 'Fix test.' }]);
    expect(w.runStarts[0]!.context).toMatch(/The failed (jobs' log|run)/);
    expect(w.notices).toMatchObject([{ kind: 'started', eventKind: 'ci', ref: 'CI #4512', sessionId: 'run-1' }]);
  });

  it('moves the state label with the run, and takes it off when the run is deleted', async () => {
    const w = world();
    w.save({ source: { kind: 'issues', label: 'seshboard' }, start, stateLabels: { on: true } });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(7), issue(8)));
    await w.tick();
    expect(w.fake.issue(7).labels).toEqual(['seshboard: working']);
    // Push waits for you: needs input. Then Push opens the pull request.
    w.setRun('run-1', 'waiting');
    await w.tick(MINUTE);
    expect(w.fake.issue(7).labels).toEqual(['seshboard: needs input']);
    w.setRun('run-1', 'done', { pr: { number: 30, url: 'https://github.com/o/r/pull/30' } });
    await w.tick(MINUTE);
    expect(w.fake.issue(7).labels).toEqual(['seshboard: pr open']);
    // A run stopped for good fails its issue; one deleted by hand while it works takes the label off.
    w.setRun('run-2', 'stopped');
    await w.tick(MINUTE);
    expect(w.fake.issue(8).labels).toEqual(['seshboard: failed']);
  });

  it('takes working off an issue whose run is deleted while it works', async () => {
    const w = world();
    w.save({ source: { kind: 'issues', label: 'seshboard' }, start, stateLabels: { on: true } });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(9)));
    await w.tick();
    expect(w.fake.issue(9).labels).toEqual(['seshboard: working']);
    w.runs.delete('run-1');
    w.watcher.released('run-1');
    await w.tick(MINUTE);
    expect(w.fake.issue(9).labels).toEqual([]);
  });

  it('pauses the trigger when its pipeline is deleted, or no longer fits, and starts nothing', async () => {
    const w = world();
    const mine: Pipeline = { ...w.pipelines.get(PIPELINE)!, id: 'mine', name: 'Ship it', builtIn: false, scope: { kind: 'project', root: w.dir } };
    w.pipelines.set('mine', mine);
    const t = w.save({ source: { kind: 'issues', label: 'seshboard' }, start: { kind: 'pipeline', pipelineId: 'mine' } });
    await w.watcher.check();
    w.pipelines.delete('mine');
    w.fake.write((s) => s.issues!.push(issue(1)));
    await w.tick();
    expect(w.runStarts).toEqual([]);
    expect(w.store.get(t.id)).toMatchObject({ paused: true, pausedReason: 'Its pipeline was deleted' });
    expect(w.notices).toMatchObject([{ kind: 'paused', reason: 'Its pipeline was deleted' }]);

    // Back, but with a step that bypasses permissions: resumed, it pauses again.
    w.pipelines.set('mine', { ...mine, steps: [{ ...(mine.steps[0] as Extract<Pipeline['steps'][number], { kind: 'claude' }>), permissionMode: 'bypassPermissions' }] });
    w.store.setPaused(t.id, false);
    await w.tick();
    expect(w.store.get(t.id)).toMatchObject({ paused: true, pausedReason: expect.stringMatching(/bypasses permissions/) });
    expect(w.runStarts).toEqual([]);
  });
});

describe('reviews for you', () => {
  const pr = (number: number, extra: Partial<FakePr> = {}): FakePr => ({ number, title: `PR ${number}`, body: `What ${number} does`, reviewers: ['estruyf'], association: 'MEMBER', updatedAt: new Date(START + number * 1000).toISOString(), ...extra });

  it('starts a session on the pull request that asks for your review, with what it read, and again when it asks again', async () => {
    const w = world({ prs: [pr(1)] });
    w.save({ name: 'Reviews for you', source: { kind: 'reviews' }, prompt: 'Review {{event.title}} ({{event.url}}) against {{event.base}}.' });
    await w.watcher.check();
    expect(w.started).toEqual([]);
    w.fake.write((s) => s.prs!.push(pr(88, { title: 'Add a dark theme', headRefName: 'feat/dark', baseRefName: 'dev', comments: [{ author: 'mara-k', body: 'Ready for a look.' }] }), pr(89, { draft: true }), pr(90, { reviewers: ['someone'] })));
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['Review #88 Add a dark theme']);
    const [run] = w.started;
    expect(run!.draft.prompt).toMatch(/^Review Add a dark theme \(https:\/\/github\.com\/o\/r\/pull\/88\) against dev\./);
    expect(run!.draft.prompt).toContain('What 88 does');
    expect(run!.draft.prompt).toContain('@mara-k: Ready for a look.');
    expect(run!.draft.pullRequest).toEqual({ number: 88, repo: 'o/r', branch: 'feat/dark', fork: false });
    expect(w.store.sessions()).toMatchObject([{ sessionId: 'session-1', ref: 'PR #88', kind: 'pr' }]);
    expect(w.notices).toMatchObject([{ kind: 'started', eventKind: 'pr', ref: 'PR #88', title: 'Review #88 Add a dark theme' }]);
    // Who opened it is asked of the pull request, not an issue.
    expect(w.fake.calls().some((c) => c[1] === 'graphql' && c.some((arg) => arg.includes('i88: pullRequest(number: 88)')))).toBe(true);

    // Reviewed: the request is gone. Asked again: a re-review starts, and reads the review it got.
    w.sessions.set('session-1', null);
    w.fake.write((s) => {
      s.prs!.find((p) => p.number === 88)!.reviewers = [];
    });
    await w.tick();
    expect(w.started).toHaveLength(1);
    w.fake.write((s) => {
      const again = s.prs!.find((p) => p.number === 88)!;
      again.reviewers = ['estruyf'];
      again.reviews = [{ author: 'estruyf', state: 'CHANGES_REQUESTED', body: 'Rename the token.' }];
    });
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['Review #88 Add a dark theme', 'Review #88 Add a dark theme']);
    expect(w.started[1]!.draft.prompt).toContain('@estruyf (changes requested): Rename the token.');
  });

  it('keeps a state label on the pull request: working while it reviews, reviewed when its turn ends, and again on a re-review', async () => {
    const w = world({ prs: [] });
    w.save({ name: 'Reviews for you', source: { kind: 'reviews', label: 'seshboard' }, stateLabels: { on: true } });
    await w.watcher.check();
    w.fake.write((s) => s.prs!.push(pr(88, { labels: ['seshboard'] })));
    await w.tick();
    expect(w.started).toHaveLength(1);
    // `gh pr edit`, and the trigger's label stays: it says what to review again.
    expect(w.fake.calls().filter((c) => c[1] === 'edit')).toEqual([['pr', 'edit', '88', '--add-label', 'seshboard: working']]);
    expect(w.fake.read().labels).toEqual(['seshboard', 'seshboard: working', 'seshboard: needs input', 'seshboard: reviewed', 'seshboard: failed']);
    const labels = () => w.fake.read().prs!.find((p) => p.number === 88)!.labels;
    expect(labels()).toEqual(['seshboard', 'seshboard: working']);

    // Its session works on the pull request's branch: that pull request is not one it opened.
    w.prs.set('session-1', { number: 88, url: 'https://github.com/o/r/pull/88' });
    w.sessions.set('session-1', 'waiting');
    await w.tick(MINUTE);
    expect(labels()).toEqual(['seshboard', 'seshboard: needs input']);
    w.sessions.set('session-1', null);
    w.watcher.turnEnded('session-1', { ok: true });
    await w.tick(MINUTE);
    expect(labels()).toEqual(['seshboard', 'seshboard: reviewed']);
    // Still asking for the review, with its label: it was seen, so nothing starts.
    await w.tick();
    expect(w.started).toHaveLength(1);

    // It asks again after the review: a new session, and the reviewed label makes way for working.
    w.fake.write((s) => {
      s.prs!.find((p) => p.number === 88)!.reviewers = [];
    });
    await w.tick();
    w.fake.write((s) => {
      s.prs!.find((p) => p.number === 88)!.reviewers = ['estruyf'];
    });
    await w.tick();
    expect(w.started).toHaveLength(2);
    expect(labels()).toEqual(['seshboard', 'seshboard: working']);
  });

  it('fails a review whose session failed before Claude Code started, takes its label off, and tries again at the next check', async () => {
    const w = world({ prs: [] });
    w.save({ name: 'Reviews for you', source: { kind: 'reviews', label: 'seshboard' }, stateLabels: { on: true } });
    await w.watcher.check();
    w.fake.write((s) => s.prs!.push(pr(88, { labels: ['seshboard'] })));
    await w.tick();
    expect(w.started).toHaveLength(1);
    const labels = () => w.fake.read().prs!.find((p) => p.number === 88)!.labels;
    expect(labels()).toEqual(['seshboard', 'seshboard: working']);

    // Its worktree couldn't be made: the session never reached Claude Code, and leaves no transcript.
    w.sessions.set('session-1', null);
    w.failures.set('session-1', 'Could not make the worktree: fatal: Unable to create \'/r/.git/index.lock\': File exists.');
    w.watcher.turnEnded('session-1', { ok: false });
    await w.tick(MINUTE);
    const event = w.store.events().find((e) => e.fields.number === '88')!;
    // git's own words are in the reason, not only that a command failed.
    expect(event).toMatchObject({ status: 'failed', startTries: 1, reason: "couldn't start, tries again at the next check (1 of 3): Could not make the worktree: fatal: Unable to create '/r/.git/index.lock': File exists." });
    expect(labels()).toEqual(['seshboard', 'seshboard: failed']);
    // Not before the trigger's next check.
    await w.tick(MINUTE);
    expect(w.started).toHaveLength(1);
    // The next check starts it again, picked up again.
    await w.tick();
    expect(w.started).toHaveLength(2);
    expect(w.store.event(event.id)!.event).toMatchObject({ status: 'started', sessionId: 'session-2', startTries: 1 });
    expect(labels()).toEqual(['seshboard', 'seshboard: working']);
    // One item, one start of the day, however often it was tried.
    expect(w.store.startsSince(0)).toBe(1);
  });

  it('starts again when the pull request asks again within one check after your review (#2863)', async () => {
    const w = world({ prs: [] });
    const t = w.save({ name: 'Reviews for you', source: { kind: 'reviews' } });
    await w.watcher.check();
    w.fake.write((s) => s.prs!.push(pr(88)));
    await w.tick();
    expect(w.started).toHaveLength(1);
    // The session posts the review and its turn ends; no check runs before the author asks again.
    w.sessions.set('session-1', null);
    w.fake.write((s) => {
      s.prs!.find((p) => p.number === 88)!.reviews = [{ author: 'estruyf', state: 'COMMENTED', body: 'Two nits.', at: new Date(w.now() + MINUTE).toISOString() }];
    });
    await w.tick();
    expect(w.started).toHaveLength(2);
    // Still asked, no newer review: nothing starts again.
    w.sessions.set('session-2', null);
    await w.tick();
    expect(w.started).toHaveLength(2);
    expect(w.store.seen(t.id)['#88']).toEqual({ mark: 'match', reviewedAt: w.now() - 2 * 5 * MINUTE + MINUTE });
  });

  it("doesn't start a second review while the first still works or waits for you, and starts it after", async () => {
    const w = world({ prs: [] });
    w.save({ name: 'Reviews for you', source: { kind: 'reviews' } });
    await w.watcher.check();
    w.fake.write((s) => s.prs!.push(pr(88)));
    await w.tick();
    w.sessions.set('session-1', 'waiting');
    w.fake.write((s) => {
      s.prs!.find((p) => p.number === 88)!.reviews = [{ author: 'estruyf', state: 'COMMENTED', at: new Date(w.now() + MINUTE).toISOString() }];
    });
    await w.tick();
    await w.tick();
    expect(w.started).toHaveLength(1);
    w.sessions.set('session-1', null);
    await w.tick();
    expect(w.started).toHaveLength(2);
  });

  it('reads seen marks stored before, and starts on the next review after it', async () => {
    const w = world({ prs: [pr(88, { reviews: [{ author: 'estruyf', state: 'APPROVED', at: new Date(START - MINUTE).toISOString() }] })] });
    const t = w.save({ name: 'Reviews for you', source: { kind: 'reviews' } });
    await w.watcher.check();
    w.db.prepare('UPDATE triggers SET seen_json = ? WHERE id = ?').run(JSON.stringify({ '#88': 'match', '#5': 'released' }), t.id);
    expect(w.store.seen(t.id)).toEqual({ '#88': 'match', '#5': 'released' });
    await w.tick();
    expect(w.started).toEqual([]);
    expect(w.store.seen(t.id)['#88']).toEqual({ mark: 'match', reviewedAt: START - MINUTE });
    w.fake.write((s) => {
      s.prs![0]!.reviews!.push({ author: 'estruyf', state: 'COMMENTED', at: new Date(w.now()).toISOString() });
    });
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['Review #88 PR 88']);
  });

  it('starts a failed review once when it stops asking and asks again', async () => {
    const w = world({ prs: [] });
    w.save({ name: 'Reviews for you', source: { kind: 'reviews' }, maxAtOnce: 1 });
    await w.watcher.check();
    let failing = true;
    w.hooks.start = () => {
      if (failing) throw new Error('Could not make the worktree: busy');
    };
    w.fake.write((s) => s.prs!.push(pr(88)));
    await w.tick();
    const event88 = () => w.store.events().find((e) => e.fields.number === '88')!;
    expect(event88()).toMatchObject({ status: 'failed', startTries: 1 });
    // An older pull request takes the one slot, so the retry gets none and stays failed.
    failing = false;
    w.fake.write((s) => s.prs!.push(pr(87)));
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['Review #88 PR 88', 'Review #87 PR 87']);
    expect(event88().status).toBe('failed');
    // #88 stops asking for the review, then asks again once #87's session is done.
    w.fake.write((s) => {
      s.prs!.find((p) => p.number === 88)!.reviewers = [];
    });
    await w.tick();
    w.fake.write((s) => {
      s.prs!.find((p) => p.number === 88)!.reviewers = ['estruyf'];
    });
    w.sessions.set('session-2', null);
    w.watcher.turnEnded('session-2', { ok: true });
    await w.tick();
    await w.tick();
    // Found as new and failed before: one start, as the new one, its tries from 0.
    expect(w.started.map((s) => s.title)).toEqual(['Review #88 PR 88', 'Review #87 PR 87', 'Review #88 PR 88']);
    expect(event88()).toMatchObject({ status: 'started', sessionId: 'session-3', startTries: 0 });
  });

  it('never counts an error after the session started as a failed start', async () => {
    const w = world({ prs: [] });
    w.save({ name: 'Reviews for you', source: { kind: 'reviews' } });
    await w.watcher.check();
    w.fake.write((s) => s.prs!.push(pr(88)));
    // The session is there, and telling about it goes wrong.
    w.notices.push = () => {
      throw new Error('the window went away');
    };
    await w.tick();
    await w.tick();
    expect(w.started).toHaveLength(1);
    expect(w.store.events().find((e) => e.fields.number === '88')).toMatchObject({ status: 'started', sessionId: 'session-1', startTries: 0 });
  });

  it('tries a start that fails three times in all, then leaves it failed until Start anyway', async () => {
    const w = world({ prs: [] });
    w.save({ name: 'Reviews for you', source: { kind: 'reviews' } });
    await w.watcher.check();
    w.fake.write((s) => s.prs!.push(pr(88)));
    let failing = true;
    w.hooks.start = () => {
      if (failing) throw new Error('Could not make the worktree: git worktree add took longer than 120s and was stopped.');
    };
    await w.tick();
    const event = () => w.store.events().find((e) => e.fields.number === '88')!;
    expect(event()).toMatchObject({ status: 'failed', startTries: 1 });
    await w.tick();
    expect(event()).toMatchObject({ status: 'failed', startTries: 2, reason: "couldn't start, tries again at the next check (2 of 3): Could not make the worktree: git worktree add took longer than 120s and was stopped." });
    await w.tick();
    expect(event()).toMatchObject({ status: 'failed', startTries: 3, reason: "couldn't start after 3 tries: Could not make the worktree: git worktree add took longer than 120s and was stopped." });
    expect(w.started).toHaveLength(3);
    // Given up: later checks leave it failed, and it never shows as skipped.
    await w.tick();
    await w.tick();
    expect(w.started).toHaveLength(3);
    expect(event().status).toBe('failed');
    // Start anyway still starts it.
    failing = false;
    await w.watcher.startEvent(event().id);
    expect(w.started).toHaveLength(4);
    expect(event()).toMatchObject({ status: 'started', sessionId: 'session-4' });
  });

  it('tries a start that failed again at a later check, not when a look-up checks its trigger in the same pass', async () => {
    const w = world();
    w.automation.saveTriggerSettings({ maxAtOnce: 2 });
    w.save({ source: { kind: 'issues', label: 'seshboard' }, name: 'Normal', maxAtOnce: 5 });
    w.save({ source: { kind: 'issues', label: 'urgent' }, name: 'High', priority: 'high', intervalMinutes: 15, maxAtOnce: 1 });
    await w.watcher.check();
    // High's check at :15 starts #10, and #11 waits for its one slot.
    w.fake.write((s) => s.issues!.push(issue(10, { labels: ['urgent'] }), issue(11, { labels: ['urgent'] })));
    await w.tick();
    await w.tick();
    await w.tick();
    const event11 = () => w.store.events().find((e) => e.fields.number === '11')!;
    expect(event11().status).toBe('waiting');
    // #10 is done: #11 takes the slot at the next pass and fails. Normal's last slot under the cap then checks High
    // (not due), which must not put #11 back in the line.
    w.sessions.set('session-1', null);
    let failures = 1;
    w.hooks.start = () => {
      if (failures-- > 0) throw new Error('Could not make the worktree: busy');
    };
    w.fake.write((s) => s.issues!.push(issue(1), issue(2)));
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#10 Issue 10', '#11 Issue 11', '#1 Issue 1', '#2 Issue 2']);
    expect(event11()).toMatchObject({ status: 'failed', startTries: 1 });
  });

  it('never counts an error after a pipeline run started as a failed start', async () => {
    const w = world({ prs: [] });
    w.save({ name: 'Reviews for you', source: { kind: 'reviews' }, start: { kind: 'pipeline', pipelineId: 'builtin-plan-execute-validate-push' } });
    await w.watcher.check();
    w.fake.write((s) => s.prs!.push(pr(88)));
    // The run is there, and telling about it goes wrong.
    w.notices.push = () => {
      throw new Error('the window went away');
    };
    await w.tick();
    await w.tick();
    expect(w.runStarts).toHaveLength(1);
    expect(w.store.events().find((e) => e.fields.number === '88')).toMatchObject({ status: 'started', runId: 'run-1', startTries: 0 });
  });

  it('fails a start at once, without tries, when trying again gives the same answer', async () => {
    const w = world({ prs: [] });
    w.save({ name: 'Reviews for you', source: { kind: 'reviews' } });
    await w.watcher.check();
    w.fake.write((s) => s.prs!.push(pr(88)));
    // The trigger's profile was deleted: the engine refuses every start the same way.
    w.hooks.start = () => {
      throw new RpcError('NOT_FOUND', 'No profile work');
    };
    await w.tick();
    const event = () => w.store.events().find((e) => e.fields.number === '88')!;
    expect(event()).toMatchObject({ status: 'failed', startTries: 3, reason: "couldn't start: No profile work" });
    await w.tick();
    expect(w.started).toHaveLength(1);
  });

  it('keeps a long reason short enough to read back', async () => {
    const w = world({ prs: [] });
    w.save({ name: 'Reviews for you', source: { kind: 'reviews' } });
    await w.watcher.check();
    w.fake.write((s) => s.prs!.push(pr(88)));
    w.hooks.start = () => {
      throw new Error(`Could not make the worktree: ${'fatal: something long. '.repeat(40)}`);
    };
    await w.tick();
    const event = w.store.events().find((e) => e.fields.number === '88')!;
    expect(event.status).toBe('failed');
    expect(event.reason!.length).toBeLessThanOrEqual(300);
    expect(event.reason).toMatch(/^couldn't start, tries again at the next check \(1 of 3\): Could not make the worktree: fatal: something long\./);
  });

  it('leaves a review whose session started and then failed as started', async () => {
    const w = world({ prs: [] });
    w.save({ name: 'Reviews for you', source: { kind: 'reviews' } });
    await w.watcher.check();
    w.fake.write((s) => s.prs!.push(pr(88)));
    await w.tick();
    w.sessions.set('session-1', null);
    w.watcher.turnEnded('session-1', { ok: false });
    await w.tick(MINUTE);
    expect(w.store.events().find((e) => e.fields.number === '88')).toMatchObject({ status: 'started', sessionId: 'session-1' });
  });

  it('skips a pull request another session reviews, and takes the working label off when its session is archived', async () => {
    const w = world();
    w.save({ name: 'Reviews for you', source: { kind: 'reviews' }, stateLabels: { on: true } });
    await w.watcher.check();
    w.fake.write((s) => {
      s.labels!.push('seshboard: working', 'seshboard: reviewed');
      s.prs = [pr(7, { labels: ['seshboard: working'] }), pr(8)];
    });
    await w.tick();
    expect(w.started.map((s) => s.draft.pullRequest?.number)).toEqual([8]);
    expect(w.store.events().find((e) => e.key === '#7')).toMatchObject({ status: 'skipped', reason: 'already has the seshboard: working label' });
    // Its review there ends: it was seen, so it doesn't start here.
    w.fake.write((s) => {
      s.prs!.find((p) => p.number === 7)!.labels = ['seshboard: reviewed'];
    });
    await w.tick();
    expect(w.started).toHaveLength(1);

    w.watcher.released('session-1');
    await w.tick(MINUTE);
    expect(w.fake.read().prs!.find((p) => p.number === 8)!.labels).toEqual([]);
    await w.tick();
    expect(w.started).toHaveLength(1);
  });

  it("works on a fork's branch, skips an outsider, and writes nothing to GitHub", async () => {
    const w = world();
    w.save({ name: 'Reviews for you', source: { kind: 'reviews' } });
    await w.watcher.check();
    w.fake.write((s) => {
      s.prs = [pr(5, { fork: true, headOwner: 'stranger', headRefName: 'fix-typo', association: 'COLLABORATOR' }), pr(6, { association: 'NONE' })];
    });
    await w.tick();
    expect(w.started.map((s) => s.draft.pullRequest)).toEqual([{ number: 5, repo: 'o/r', branch: 'stranger/fix-typo', fork: true }]);
    expect(w.store.events().find((e) => e.key === '#6')).toMatchObject({ status: 'skipped', reason: "opened by someone outside the repository's collaborators" });
    expect(w.fake.calls().filter((c) => c[0] === 'pr' && c[1] !== 'list' && c[1] !== 'view')).toEqual([]);
  });
});

describe('moving finished work to Done', () => {
  /** A trigger with one issue started: session-1 works on it. */
  async function startedOne(over: Partial<TriggerSave> = {}) {
    const w = world();
    w.save({ source: { kind: 'issues', label: 'seshboard' }, ...over });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(5)));
    await w.tick();
    return w;
  }

  it('leaves a finished session in To review when the trigger doesn\'t say so', async () => {
    const w = await startedOne();
    w.sessions.set('session-1', null);
    w.watcher.turnEnded('session-1', { ok: true });
    await w.tick(MINUTE);
    expect(w.done).toEqual([]);
  });

  it('moves a session to Done once its turn ended cleanly and its transcript is quiet, and only once', async () => {
    const w = await startedOne({ doneWhenFinished: true });
    // Still working: nothing yet.
    await w.tick(MINUTE);
    expect(w.done).toEqual([]);
    w.sessions.set('session-1', null);
    w.watcher.turnEnded('session-1', { ok: true });
    // The transcript just changed: it waits for it to be quiet, or new activity would bring it straight back.
    w.activity.set('session-1', w.now());
    await w.tick(1_000);
    expect(w.done).toEqual([]);
    await w.tick(DONE_QUIET_MS);
    expect(w.done).toEqual(['session-1']);
    expect(w.store.events()).toMatchObject([{ key: '#5', doneAt: w.now() }]);
    // Brought back from Done and finished again: it stays.
    w.watcher.turnEnded('session-1', { ok: true });
    await w.tick(MINUTE);
    expect(w.done).toEqual(['session-1']);
  });

  it('lets the branch go only in a worktree the trigger made', async () => {
    for (const workspace of ['worktree', 'current'] as const) {
      const w = await startedOne({ doneWhenFinished: true, draft: { workspace } as TriggerSave['draft'] });
      w.sessions.set('session-1', null);
      w.watcher.turnEnded('session-1', { ok: true });
      await w.tick(DONE_QUIET_MS + 1_000);
      expect(w.doneTargets).toEqual([{ sessionId: 'session-1', worktree: workspace === 'worktree' }]);
    }
  });

  it('leaves a session that failed or was stopped for you', async () => {
    const w = await startedOne({ doneWhenFinished: true });
    w.sessions.set('session-1', null);
    w.watcher.turnEnded('session-1', { ok: false });
    await w.tick(MINUTE);
    w.watcher.turnEnded('session-1', { ok: false, stopped: true });
    await w.tick(MINUTE);
    expect(w.done).toEqual([]);
  });

  it('moves a pipeline run to Done when it is done, not when it stopped', async () => {
    const w = world();
    w.save({ source: { kind: 'issues', label: 'seshboard' }, start: { kind: 'pipeline', pipelineId: 'builtin-plan-execute-validate-push' }, doneWhenFinished: true });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1), issue(2)));
    await w.tick();
    w.setRun('run-1', 'waiting');
    w.setRun('run-2', 'stopped');
    await w.tick(MINUTE);
    expect(w.done).toEqual([]);
    w.setRun('run-1', 'done');
    await w.tick(MINUTE);
    expect(w.done).toEqual(['run:run-1']);
    expect(w.doneTargets).toEqual([{ runId: 'run-1', worktree: true }]);
  });

  it('keeps the choice across a save and a read', () => {
    const w = world();
    const t = w.save({ source: { kind: 'ci' }, doneWhenFinished: true });
    expect(w.store.get(t.id)?.doneWhenFinished).toBe(true);
    expect(w.store.get(w.save({ id: t.id, source: { kind: 'ci' } }).id)?.doneWhenFinished).toBe(false);
  });
});

describe('switches', () => {
  const issues = { source: { kind: 'issues' as const, label: 'seshboard' } };

  it('off for all triggers or a project: no gh calls and no starts, waiting events stay, and a trigger\'s own pause is untouched', async () => {
    const w = world();
    const t = w.save({ ...issues, maxAtOnce: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1), issue(2)));
    await w.tick();
    expect(w.started).toHaveLength(1);
    expect(w.store.events().find((e) => e.key === '#2')!.status).toBe('waiting');
    w.watcher.setSwitch({ kind: 'all' }, false);
    w.sessions.set('session-1', null);
    w.fake.write((s) => s.issues!.push(issue(3)));
    w.fake.clearCalls();
    await w.tick();
    await w.watcher.checkNow(t.id);
    expect(w.fake.calls()).toEqual([]);
    expect(w.started).toHaveLength(1);
    expect(w.store.events().find((e) => e.key === '#2')!.status).toBe('waiting');
    expect(w.store.get(t.id)!.paused).toBe(false);
    expect(w.watcher.offBy(t)).toBe('all');

    // All on, the project off: still nothing.
    w.watcher.setSwitch({ kind: 'all' }, true, null, 'start');
    w.watcher.setSwitch({ kind: 'project', root: w.dir }, false);
    await w.tick();
    expect(w.fake.calls()).toEqual([]);
    expect(w.watcher.offBy(t)).toBe('project');
    expect(w.automation.projectSwitches()).toMatchObject([{ root: w.dir, switch: { on: false } }]);

    // On again with Start: the waiting one starts first, then what came in meanwhile.
    w.watcher.setSwitch({ kind: 'project', root: w.dir }, true, null, 'start');
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#1 Issue 1', '#2 Issue 2']);
    expect(w.store.events().find((e) => e.key === '#3')!.status).toBe('waiting');
  });

  it('turning on with Skip marks what came in meanwhile as seen; Start keeps it to start, oldest first', async () => {
    for (const choice of ['skip', 'start'] as const) {
      const w = world();
      w.save(issues);
      await w.watcher.check();
      w.watcher.setSwitch({ kind: 'all' }, false);
      w.fake.write((s) => s.issues!.push(issue(5), issue(4)));
      await w.tick();
      w.watcher.setSwitch({ kind: 'all' }, true, null, choice);
      await w.tick();
      expect(w.started.map((s) => s.title)).toEqual(choice === 'start' ? ['#4 Issue 4', '#5 Issue 5'] : []);
      // The search asks for the oldest first, so the oldest aren't cut off by the limit.
      expect(w.fake.calls().some((c) => c[0] === 'issue' && c[1] === 'list' && c.includes('--search') && c[c.indexOf('--search') + 1] === 'sort:created-asc')).toBe(true);
    }
  });

  it('goes on by itself when its time off ends, as Triggers settings say (Ask starts)', async () => {
    const w = world();
    w.save(issues);
    await w.watcher.check();
    w.automation.saveTriggerSettings({ whenOnAgain: 'ask' });
    w.watcher.setSwitch({ kind: 'all' }, false, w.now() + 30 * MINUTE);
    w.fake.write((s) => s.issues!.push(issue(6, { updatedAt: new Date(w.now() + MINUTE).toISOString() })));
    w.fake.clearCalls();
    await w.tick(20 * MINUTE);
    expect(w.fake.calls()).toEqual([]);
    await w.tick(11 * MINUTE);
    expect(w.automation.globalSwitch()).toEqual({ on: true, offSince: null, offUntil: null });
    expect(w.fake.calls().length).toBeGreaterThan(0);
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#6 Issue 6']);

    // With Skip in settings, a project's time off ending marks what came in as seen.
    w.automation.saveTriggerSettings({ whenOnAgain: 'skip' });
    w.watcher.setSwitch({ kind: 'project', root: w.dir }, false, w.now() + 10 * MINUTE);
    w.fake.write((s) => s.issues!.push(issue(7, { updatedAt: new Date(w.now() + MINUTE).toISOString() })));
    await w.tick(11 * MINUTE);
    await w.tick();
    expect(w.automation.projectSwitches()).toEqual([]);
    expect(w.started.map((s) => s.title)).toEqual(['#6 Issue 6']);
  });

  it('starts nothing once turned off in the middle of a pass, and starts what was found then as it is once on again', async () => {
    // Without a waiting list: switched off while its check reads gh, what it found isn't started, nor recorded.
    const w = world();
    w.save({ ...issues, waiting: 'none', maxAtOnce: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1)));
    w.intercept.answer = (args) => {
      if (args[0] === 'issue' && args[1] === 'list') w.automation.setGlobalSwitch(false);
      return null;
    };
    await w.tick();
    w.intercept.answer = null;
    expect(w.started).toEqual([]);
    expect(w.store.events()).toEqual([]);
    // On again: the next check finds it again, as it is now.
    w.fake.write((s) => (s.issues![0]!.title = 'Issue 1, renamed'));
    w.watcher.setSwitch({ kind: 'all' }, true, null, 'start');
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#1 Issue 1, renamed']);

    // With a waiting list: switched off while the next in line is looked at again, it keeps waiting.
    const v = world();
    v.save({ ...issues, maxAtOnce: 1 });
    await v.watcher.check();
    v.fake.write((s) => s.issues!.push(issue(1), issue(2)));
    await v.tick();
    v.sessions.set('session-1', null);
    v.intercept.answer = (args) => {
      if (args[0] === 'issue' && args[1] === 'view') v.automation.setProjectSwitch(v.dir, false);
      return null;
    };
    await v.tick(MINUTE);
    expect(v.started).toHaveLength(1);
    expect(v.store.events().find((e) => e.key === '#2')!.status).toBe('waiting');
  });

  it('records and labels nothing more for the waiting list of a trigger switched off while it picks them up', async () => {
    const w = world();
    w.save({ ...issues, stateLabels: { on: true }, maxAtOnce: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1), issue(2), issue(3)));
    w.intercept.answer = (args) => {
      if (args[0] === 'issue' && args[1] === 'edit' && args[2] === '2') w.automation.setGlobalSwitch(false);
      return null;
    };
    await w.tick();
    expect(edits(w.fake.calls()).map((c) => c[2])).toEqual(['1', '2']);
    expect(w.store.events().map((e) => [e.key, e.status])).toEqual([
      ['#1', 'started'],
      ['#2', 'waiting'],
    ]);
  });

  it('records and labels nothing it found once switched off while the line asked the usage guard', async () => {
    const w = world();
    w.save({ ...issues, stateLabels: { on: true }, maxAtOnce: 2 });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1), issue(2)));
    // The usage guard is asked before the first start: all triggers go off meanwhile.
    w.automation.saveTriggerSettings({ usageGuardPercent: 90 });
    const deps = (w.watcher as unknown as { deps: { usageAbove: NonNullable<ConstructorParameters<typeof TriggerWatcher>[0]['usageAbove']> } }).deps;
    const usageAbove = deps.usageAbove;
    deps.usageAbove = async (target, percent) => {
      w.automation.setGlobalSwitch(false);
      return usageAbove(target, percent);
    };
    await w.tick();
    expect(edits(w.fake.calls())).toEqual([]);
    expect(w.store.events()).toEqual([]);
    expect(w.started).toEqual([]);
  });

  it('labels and assigns nothing more for a trigger deleted or switched off while it picks issues up', async () => {
    for (const how of ['delete', 'off'] as const) {
      const w = world();
      const t = w.save({ ...issues, stateLabels: { on: true }, assignOnPickUp: true, maxAtOnce: 2 });
      await w.watcher.check();
      w.fake.write((s) => s.issues!.push(issue(1), issue(2)));
      w.intercept.answer = (args) => {
        if (args[0] === 'issue' && args[1] === 'edit') {
          if (how === 'delete') w.store.remove(t.id);
          else w.automation.setGlobalSwitch(false);
        }
        return null;
      };
      await w.tick();
      expect([how, edits(w.fake.calls()).map((c) => c[2])]).toEqual([how, ['1']]);
      expect(w.started).toEqual([]);
    }
  });

  it('starts nothing for a trigger deleted in the middle of a pass', async () => {
    const w = world();
    const t = w.save({ ...issues, maxAtOnce: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1), issue(2)));
    await w.tick();
    w.sessions.set('session-1', null);
    w.intercept.answer = (args) => {
      if (args[0] === 'issue' && args[1] === 'view') w.store.remove(t.id);
      return null;
    };
    await w.tick(MINUTE);
    expect(w.started.map((s) => s.title)).toEqual(['#1 Issue 1']);
  });

  it('resumes one trigger with Start or Skip', async () => {
    for (const choice of ['skip', 'start'] as const) {
      const w = world();
      const t = w.save(issues);
      await w.watcher.check();
      w.store.setPaused(t.id, true);
      w.fake.write((s) => s.issues!.push(issue(8)));
      await w.tick();
      w.store.setPaused(t.id, false, null, choice);
      await w.tick();
      expect(w.started.map((s) => s.title)).toEqual(choice === 'start' ? ['#8 Issue 8'] : []);
    }
  });
});

describe('looking without starting', () => {
  it('counts what the next checks would find and what waits, records nothing, and says when a read failed', async () => {
    const w = world({ runs: [] });
    const issues = w.save({ source: { kind: 'issues', label: 'seshboard' }, maxAtOnce: 1 });
    const ci = w.save({ name: 'CI', source: { kind: 'ci' }, prompt: 'Fix it' });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1), issue(2)));
    await w.tick();
    expect(w.store.events().map((e) => [e.key, e.status])).toEqual([
      ['#1', 'started'],
      ['#2', 'waiting'],
    ]);
    w.watcher.setSwitch({ kind: 'all' }, false);
    w.fake.write((s) => {
      s.issues!.push(issue(3), issue(4, { association: 'NONE' }));
      s.runs!.unshift({ databaseId: 9, workflowName: 'test', headSha: 'abc' });
    });
    const seenBefore = w.store.seen(issues.id);
    await w.tick(2 * MINUTE);
    const look = await w.watcher.look([w.store.get(issues.id)!, w.store.get(ci.id)!]);
    // The outsider's issue would be skipped, not started.
    expect(look).toEqual({ issues: 1, prs: 0, runs: 1, waiting: 1, ownChoice: 0, complete: true });
    expect(w.store.events()).toHaveLength(2);
    expect(w.store.seen(issues.id)).toEqual(seenBefore);
    expect(w.store.get(issues.id)!.lastCheckedAt).toBe(START + 5 * MINUTE);

    w.fake.write((s) => (s.fail = 'offline'));
    await w.tick(2 * MINUTE);
    expect(await w.watcher.look([w.store.get(ci.id)!])).toMatchObject({ runs: 0, complete: false });
    // A failed look counts nothing against the trigger.
    expect(w.store.get(ci.id)!.failures).toBe(0);
  });
});

describe('looking again before a waiting event starts', () => {
  const issues = { source: { kind: 'issues' as const, label: 'seshboard' } };
  const status = (w: ReturnType<typeof world>) => Object.fromEntries(w.store.events().map((e) => [e.key, [e.status, e.reason]]));

  it('skips an issue closed, unlabelled or labelled elsewhere while it waited, and starts one that fits with what it says now', async () => {
    const w = world();
    w.save({ ...issues, maxAtOnce: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1), issue(2), issue(3), issue(4), issue(5)));
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#1 Issue 1']);
    w.fake.write((s) => {
      s.issues!.find((i) => i.number === 2)!.closed = true;
      s.issues!.find((i) => i.number === 3)!.labels = [];
      s.issues!.find((i) => i.number === 4)!.labels = ['seshboard', 'seshboard: working'];
      s.issues!.find((i) => i.number === 5)!.title = 'Issue 5, renamed';
    });
    w.sessions.set('session-1', null);
    await w.tick(MINUTE);
    expect(status(w)).toMatchObject({
      '#2': ['skipped', 'closed while waiting'],
      '#3': ['skipped', 'lost the seshboard label while waiting'],
      '#4': ['skipped', 'got the seshboard: working label while waiting'],
      '#5': ['started', null],
    });
    expect(w.started.map((s) => s.title)).toEqual(['#1 Issue 1', '#5 Issue 5, renamed']);
    expect(w.started[1]!.draft.prompt).toContain('Work on Issue 5, renamed');
  });

  it('takes the working label off an issue that no longer fits, and keeps one gh can\'t answer about waiting', async () => {
    const w = world();
    w.save({ ...issues, stateLabels: { on: true }, maxAtOnce: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1), issue(2), issue(3)));
    await w.tick();
    // Picked up: the trigger's label came off, the working label went on; it still fits by that label.
    expect(w.fake.issue(2).labels).toEqual(['seshboard: working']);
    w.fake.write((s) => (s.issues!.find((i) => i.number === 2)!.closed = true));
    w.sessions.set('session-1', null);
    await w.tick(MINUTE);
    expect(status(w)['#2']).toEqual(['skipped', 'closed while waiting']);
    expect(w.fake.issue(2).labels).toEqual([]);
    expect(w.started.map((s) => s.title)).toEqual(['#1 Issue 1', '#3 Issue 3']);

    // gh can't answer: it keeps waiting, and starts once gh answers again.
    const v = world();
    v.save({ ...issues, maxAtOnce: 1 });
    await v.watcher.check();
    v.fake.write((s) => s.issues!.push(issue(1), issue(2)));
    await v.tick();
    v.sessions.set('session-1', null);
    v.fake.write((s) => (s.fail = 'offline'));
    await v.tick(MINUTE);
    expect(status(v)['#2']).toEqual(['waiting', null]);
    v.fake.write((s) => (s.fail = null));
    await v.tick(MINUTE);
    expect(v.started.map((s) => s.title)).toEqual(['#1 Issue 1', '#2 Issue 2']);
  });

  it('skips a review whose pull request was merged or no longer asks, and starts one on its new head commit', async () => {
    const pr = (number: number, extra: Partial<FakePr> = {}): FakePr => ({ number, title: `PR ${number}`, reviewers: ['estruyf'], association: 'MEMBER', updatedAt: new Date(START + number * 1000).toISOString(), ...extra });
    const w = world({ prs: [] });
    w.save({ name: 'Reviews', source: { kind: 'reviews' }, prompt: 'Review {{event.title}} at {{event.commit}}.', maxAtOnce: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.prs!.push(pr(1), pr(2), pr(3), pr(4), pr(5, { headRefOid: 'aaaaaaa000' })));
    await w.tick();
    w.fake.write((s) => {
      s.prs!.find((p) => p.number === 2)!.merged = true;
      s.prs!.find((p) => p.number === 3)!.reviewers = [];
      // Asked of a team: still counts.
      Object.assign(s.prs!.find((p) => p.number === 4)!, { reviewers: [], teams: ['core'] });
      s.prs!.find((p) => p.number === 5)!.headRefOid = 'bbbbbbb111';
    });
    w.sessions.set('session-1', null);
    await w.tick(MINUTE);
    expect(status(w)).toMatchObject({ '#2': ['skipped', 'merged while waiting'], '#3': ['skipped', 'no longer asks for the review'], '#4': ['started', null], '#5': ['waiting', null] });
    w.sessions.set('session-2', null);
    await w.tick(MINUTE);
    expect(w.started.map((s) => s.draft.prompt.split('\n')[0])).toEqual(['Review PR 1 at abcdef1.', 'Review PR 4 at abcdef1.', 'Review PR 5 at bbbbbbb.']);
  });

  it('skips a CI failure that passed on a re-run, or that a later run fixed', async () => {
    const w = world({ runs: [] });
    w.save({ name: 'CI', source: { kind: 'ci' }, prompt: 'Fix {{event.workflow}}', maxAtOnce: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.runs!.unshift(...[1, 2, 3].map((n) => ({ databaseId: n, workflowName: ['lint', 'test', 'build'][n - 1]!, headSha: ['aaa', 'bbb', 'ccc'][n - 1]!, createdAt: new Date(START + n * 1000).toISOString() }))));
    await w.tick();
    expect(w.started).toHaveLength(1);
    w.fake.write((s) => {
      s.runs!.find((r) => r.databaseId === 2)!.conclusion = 'success';
      s.runs!.unshift({ databaseId: 4, workflowName: 'build', headSha: 'ddd', conclusion: 'success' });
    });
    w.sessions.set('session-1', null);
    await w.tick(MINUTE);
    const left = Object.fromEntries(w.store.events().map((e) => [e.fields.workflow, [e.status, e.reason]]));
    expect(left).toMatchObject({ test: ['skipped', 'passed on a re-run'], build: ['skipped', 'a later run passed'] });
    expect(w.started).toHaveLength(1);
  });

  it('looks again when the queue starts a held event: drops one that no longer fits, and starts one that fits as it is now', async () => {
    const w = world();
    w.save(issues);
    await w.watcher.check();
    w.holds.next = { reason: 'at the focus limit', detail: '' };
    w.fake.write((s) => s.issues!.push(issue(7), issue(8)));
    await w.tick();
    expect(status(w)).toMatchObject({ '#7': ['queued', 'at the focus limit'], '#8': ['queued', 'at the focus limit'] });
    w.fake.write((s) => {
      s.issues!.find((i) => i.number === 7)!.closed = true;
      s.issues!.find((i) => i.number === 8)!.title = 'Issue 8, now clearer';
    });
    expect(await w.watcher.beforeQueuedStart('item-1')).toEqual({ skip: 'closed while waiting' });
    expect(status(w)['#7']).toEqual(['skipped', 'closed while waiting']);
    const fits = await w.watcher.beforeQueuedStart('item-2');
    expect(fits && 'prompt' in fits && fits.prompt).toMatch(/^Work on Issue 8, now clearer/);
    // With the prompt it went on the queue with, so an edit made since is kept.
    expect(fits && 'prompt' in fits && fits.queuedPrompt).toBe(w.queued[1]!.prompt);
    expect(await w.watcher.beforeQueuedStart('not-a-trigger-item')).toBeNull();
  });

  it('keeps the prompt a queued event was queued with across a delete and its Undo', async () => {
    const w = world();
    const t = w.save(issues);
    await w.watcher.check();
    w.holds.next = { reason: 'at the focus limit', detail: '' };
    w.fake.write((s) => s.issues!.push(issue(7)));
    await w.tick();
    // As triggers.delete and triggers.restore do, through the contract (JSON both ways).
    const deleted = contract.requests['triggers.delete'].result.parse(JSON.parse(JSON.stringify({ trigger: w.store.get(t.id), ...eventsForUndo(w.store.eventsOf(t.id)) })));
    w.store.remove(t.id);
    const params = contract.requests['triggers.restore'].params.parse(JSON.parse(JSON.stringify({ trigger: deleted.trigger, events: deleted.events, queuedPrompts: deleted.queuedPrompts })));
    w.store.restore(params.trigger, eventsFromUndo(params.events, params.queuedPrompts));
    const looked = await w.watcher.beforeQueuedStart('item-1');
    expect(looked && 'queuedPrompt' in looked && looked.queuedPrompt).toBe(w.queued[0]!.prompt);
  });

  it('skips an issue deleted on GitHub at once, and the next in line takes its slot', async () => {
    const w = world();
    w.save({ ...issues, maxAtOnce: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1), issue(2), issue(3)));
    await w.tick();
    w.fake.write((s) => (s.issues = s.issues!.filter((i) => i.number !== 2)));
    w.sessions.set('session-1', null);
    await w.tick(MINUTE);
    expect(status(w)['#2']).toEqual(['skipped', 'No longer on GitHub']);
    expect(w.started.map((s) => s.title)).toEqual(['#1 Issue 1', '#3 Issue 3']);
  });

  it('starts a CI failure whose workflow was renamed, instead of holding it for good', async () => {
    const w = world({ runs: [] });
    w.save({ name: 'CI', source: { kind: 'ci' }, prompt: 'Fix {{event.workflow}}', maxAtOnce: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.runs!.unshift({ databaseId: 2, workflowName: 'test', headSha: 'bbb', createdAt: new Date(START + 2000).toISOString() }, { databaseId: 1, workflowName: 'lint', headSha: 'aaa', createdAt: new Date(START + 1000).toISOString() }));
    await w.tick();
    expect(w.started).toHaveLength(1);
    // `test` is `unit` now: asked for by its old name, gh fails outright.
    w.fake.write((s) => (s.runs!.find((r) => r.workflowName === 'test')!.workflowName = 'unit'));
    const refused: string[][] = [];
    w.intercept.answer = (args) => (args[0] === 'run' && args[1] === 'list' && args.includes('--workflow') ? (refused.push(args), { code: 1, stdout: '', stderr: 'could not find any workflows named test', missing: false }) : null);
    w.fake.clearCalls();
    w.sessions.set('session-1', null);
    await w.tick(MINUTE);
    expect(w.started.map((s) => s.draft.prompt.split('\n')[0])).toEqual(['Fix lint', 'Fix test']);
    // Asked by its name first; gh said it isn't there, so the branch's runs were read and matched by name.
    expect(refused).toHaveLength(1);
    expect(w.fake.calls().filter((c) => c[0] === 'run' && c[1] === 'list' && !c.includes('--status'))).toHaveLength(1);
  });

  it('finds a later pass of the workflow on a busy branch, past the other workflows’ runs', async () => {
    const w = world({ runs: [] });
    w.save({ name: 'CI', source: { kind: 'ci' }, prompt: 'Fix {{event.workflow}}', maxAtOnce: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.runs!.unshift({ databaseId: 2, workflowName: 'test', headSha: 'bbb', createdAt: new Date(START + 2000).toISOString() }, { databaseId: 1, workflowName: 'lint', headSha: 'aaa', createdAt: new Date(START + 1000).toISOString() }));
    await w.tick();
    expect(w.started).toHaveLength(1);
    // `test` passed later, and 60 runs of another workflow came after that.
    w.fake.write((s) => {
      s.runs!.unshift({ databaseId: 3, workflowName: 'test', headSha: 'ccc', conclusion: 'success' });
      s.runs!.unshift(...Array.from({ length: 60 }, (_, i) => ({ databaseId: 100 + i, workflowName: 'deploy', headSha: `d${i}`, conclusion: 'success' })));
    });
    w.sessions.set('session-1', null);
    await w.tick(MINUTE);
    expect(Object.fromEntries(w.store.events().map((e) => [e.fields.workflow, [e.status, e.reason]]))).toMatchObject({ test: ['skipped', 'a later run passed'] });
    expect(w.started).toHaveLength(1);
  });

  it('reads gh saying the item or workflow is not there as gone, not as an answer to ask for again', async () => {
    const w = world({ runs: [] });
    w.save({ name: 'CI', source: { kind: 'ci' }, prompt: 'Fix', maxAtOnce: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.runs!.unshift({ databaseId: 2, workflowName: 'test', headSha: 'bbb', createdAt: new Date(START + 2000).toISOString() }, { databaseId: 1, workflowName: 'lint', headSha: 'aaa', createdAt: new Date(START + 1000).toISOString() }));
    await w.tick();
    // Only the look again (all of the branch's runs, not just the failed ones) gets gh's answer.
    w.intercept.answer = (args) => (args[0] === 'run' && args[1] === 'list' && !args.includes('--status') ? { code: 1, stdout: '', stderr: 'could not resolve to a unique workflow; found: test.yml test-2.yml', missing: false } : null);
    w.sessions.set('session-1', null);
    await w.tick(MINUTE);
    expect(Object.fromEntries(w.store.events().map((e) => [e.fields.workflow, [e.status, e.reason]]))).toMatchObject({ test: ['skipped', 'No longer on GitHub'] });
  });

  it("gives the slot of one gh can't answer about to the next, and skips it after five answers about it in a row", async () => {
    const w = world();
    w.save({ ...issues, maxAtOnce: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1), issue(2), issue(3)));
    await w.tick();
    // GitHub fails to answer about #2 alone.
    w.intercept.answer = (args) => (args[0] === 'issue' && args[1] === 'view' && args[2] === '2' ? { code: 1, stdout: '', stderr: 'HTTP 502: Bad Gateway (issue 2)', missing: false } : null);
    w.sessions.set('session-1', null);
    await w.tick(MINUTE);
    expect(status(w)['#2']).toEqual(['waiting', null]);
    expect(w.started.map((s) => s.title)).toEqual(['#1 Issue 1', '#3 Issue 3']);
    // Each pass with a free slot asks once more; #2 keeps waiting until the fifth.
    w.sessions.set('session-2', null);
    for (let looks = 2; looks < TRIGGER_LATER_TO_SKIP; looks++) {
      await w.tick(MINUTE);
      expect(status(w)['#2']).toEqual(['waiting', null]);
    }
    await w.tick(MINUTE);
    expect(status(w)['#2']).toEqual(['skipped', "couldn't look at it again: HTTP 502: Bad Gateway (issue 2)"]);
  });

  it('never skips what waits while gh can\'t ask at all, however long: offline, a rate limit, signed out', async () => {
    for (const [code, stderr] of [
      [1, 'dial tcp: lookup api.github.com: no such host'],
      [1, 'API rate limit exceeded for user ID 1.'],
      [4, 'To get started with GitHub CLI, please run:  gh auth login'],
    ] as const) {
      const w = world();
      w.save({ ...issues, maxAtOnce: 1 });
      await w.watcher.check();
      w.fake.write((s) => s.issues!.push(issue(1), issue(2)));
      await w.tick();
      w.sessions.set('session-1', null);
      w.intercept.answer = (args) => (args[0] === 'issue' && args[1] === 'view' ? { code, stdout: '', stderr, missing: false } : null);
      for (let pass = 0; pass < 3 * TRIGGER_LATER_TO_SKIP; pass++) await w.tick(MINUTE);
      expect([stderr, status(w)['#2']]).toEqual([stderr, ['waiting', null]]);
      w.intercept.answer = null;
      await w.tick(MINUTE);
      expect(w.started.map((s) => s.title)).toEqual(['#1 Issue 1', '#2 Issue 2']);
    }
  });

  it("without a waiting list, one gh can't answer about leaves room for what is new", async () => {
    const w = world();
    w.save({ ...issues, waiting: 'none', maxAtOnce: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1)));
    await w.tick();
    // #1 waits again (its session failed to start, say), and gh can't answer about it.
    w.store.setStatus(w.store.events()[0]!.id, 'waiting');
    w.sessions.clear();
    w.intercept.answer = (args) => (args[0] === 'issue' && args[1] === 'view' && args[2] === '1' ? { code: 1, stdout: '', stderr: 'dial tcp: lookup api.github.com: no such host', missing: false } : null);
    await w.tick();
    expect(status(w)['#1']).toEqual(['waiting', null]);
    w.fake.write((s) => s.issues!.push(issue(2)));
    await w.tick();
    expect(status(w)['#2']).toEqual(['started', null]);
    expect(w.started.map((s) => s.title)).toEqual(['#1 Issue 1', '#2 Issue 2']);
  });
});

describe('no waiting list', () => {
  const issues = { source: { kind: 'issues' as const, label: 'seshboard' } };

  it('records only what gets a slot, finds the rest again at the next check, oldest first, and never starts one twice', async () => {
    const w = world();
    const t = w.save({ ...issues, waiting: 'none', maxAtOnce: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(3), issue(1), issue(2)));
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#1 Issue 1']);
    expect(w.store.events().map((e) => [e.key, e.status])).toEqual([['#1', 'started']]);
    expect(Object.keys(w.store.seen(t.id))).toEqual(['#1']);
    // Still busy: nothing is recorded, and #1 doesn't start again.
    await w.tick();
    expect(w.started).toHaveLength(1);
    expect(w.store.events()).toHaveLength(1);
    // A slot frees: the next check finds #2 (the oldest left) and starts it; #3 was closed meanwhile and never starts.
    w.sessions.set('session-1', null);
    w.fake.write((s) => (s.issues!.find((i) => i.number === 3)!.closed = true));
    await w.tick();
    w.sessions.set('session-2', null);
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#1 Issue 1', '#2 Issue 2']);
    expect(w.store.events().map((e) => [e.key, e.status])).toEqual([
      ['#1', 'started'],
      ['#2', 'started'],
    ]);
  });

  it('records one the queue holds as queued, so it isn\'t found again', async () => {
    const w = world();
    w.save({ ...issues, waiting: 'none', maxAtOnce: 2 });
    await w.watcher.check();
    w.holds.next = { reason: 'at the focus limit', detail: '' };
    w.fake.write((s) => s.issues!.push(issue(1), issue(2), issue(3)));
    await w.tick();
    expect(w.store.events().map((e) => [e.key, e.status])).toEqual([
      ['#1', 'queued'],
      ['#2', 'queued'],
    ]);
    await w.tick();
    expect(w.queued).toHaveLength(2);
  });

  it('with a waiting list of 0, still skips what doesn\'t fit and marks it as seen', async () => {
    const w = world();
    w.save({ ...issues, waiting: 'list', maxWaiting: 0, maxAtOnce: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1), issue(2)));
    await w.tick();
    expect(w.store.events().map((e) => [e.key, e.status, e.reason])).toEqual([
      ['#1', 'started', null],
      ['#2', 'skipped', 'no slot free, and none may wait'],
    ]);
    w.sessions.set('session-1', null);
    await w.tick();
    expect(w.started).toHaveLength(1);
  });
});

describe('limits over all triggers', () => {
  const issues = { source: { kind: 'issues' as const, label: 'seshboard' } };
  const statuses = (w: ReturnType<typeof world>) => w.store.events().map((e) => [e.key, e.status]);

  it('caps what all triggers have busy at once, on top of each trigger\'s own', async () => {
    const w = world({ runs: [] });
    w.automation.saveTriggerSettings({ maxAtOnce: 2 });
    w.save(issues);
    w.save({ name: 'CI', source: { kind: 'ci' }, prompt: 'Fix it' });
    await w.watcher.check();
    w.fake.write((s) => {
      s.issues!.push(issue(1), issue(2));
      s.runs!.unshift({ databaseId: 9, workflowName: 'test', headSha: 'abc' });
    });
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#1 Issue 1', '#2 Issue 2']);
    expect(w.store.events().find((e) => e.kind === 'ci')!.status).toBe('waiting');
    w.sessions.set('session-1', null);
    await w.tick(MINUTE);
    expect(w.started.map((s) => s.title)).toEqual(['#1 Issue 1', '#2 Issue 2', 'Fix test on main']);
  });

  it('caps starts per local day, holding in the queue included, and starts the rest the next day', async () => {
    const w = world();
    w.automation.saveTriggerSettings({ maxStartsPerDay: 2 });
    w.save({ ...issues, waiting: 'none' });
    await w.watcher.check();
    w.holds.next = { reason: 'at the focus limit', detail: '' };
    w.fake.write((s) => s.issues!.push(issue(1)));
    await w.tick();
    w.holds.next = null;
    w.fake.write((s) => s.issues!.push(issue(2), issue(3)));
    await w.tick();
    expect(statuses(w)).toEqual([
      ['#1', 'queued'],
      ['#2', 'started'],
    ]);
    await w.tick(24 * 60 * MINUTE);
    expect(statuses(w)).toEqual([
      ['#1', 'queued'],
      ['#2', 'started'],
      ['#3', 'started'],
    ]);
  });

  it('checks and starts only inside active hours; Check now looks, and what it finds waits for the window', async () => {
    const w = world();
    const tomorrow = (new Date(START).getDay() + 1) % 7;
    w.automation.saveTriggerSettings({ activeHours: { days: [tomorrow], from: '00:00', to: '00:00' } });
    const t = w.save(issues);
    w.fake.write((s) => s.issues!.push(issue(1)));
    w.fake.clearCalls();
    await w.tick();
    expect(w.fake.calls()).toEqual([]);
    await w.watcher.checkNow(t.id);
    w.fake.write((s) => s.issues!.push(issue(2)));
    await w.watcher.checkNow(t.id);
    expect(statuses(w)).toEqual([['#2', 'waiting']]);
    expect(w.started).toEqual([]);
    await w.tick(24 * 60 * MINUTE);
    expect(w.started.map((s) => s.title)).toEqual(['#2 Issue 2']);
  });

  it('starts nothing new above the usage guard, and leaves what came in for later', async () => {
    const w = world();
    w.save(issues);
    w.save({ ...issues, name: 'No list', waiting: 'none' });
    await w.watcher.check();
    w.usage.above = 'its 5-hour limit is at 91%';
    w.automation.saveTriggerSettings({ usageGuardPercent: 90 });
    w.fake.write((s) => s.issues!.push(issue(1)));
    await w.tick();
    expect(w.started).toEqual([]);
    // The list keeps it waiting; without a list it isn't recorded.
    expect(statuses(w)).toEqual([['#1', 'waiting']]);
    w.usage.above = null;
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#1 Issue 1', '#1 Issue 1']);
  });

  it('counts the starts per day of all triggers in one pass together', async () => {
    const w = world({ runs: [] });
    w.automation.saveTriggerSettings({ maxStartsPerDay: 2 });
    w.save(issues);
    w.save({ name: 'CI', source: { kind: 'ci' }, prompt: 'Fix it' });
    await w.watcher.check();
    w.fake.write((s) => {
      s.issues!.push(issue(1));
      s.runs!.unshift({ databaseId: 9, workflowName: 'test', headSha: 'abc' }, { databaseId: 8, workflowName: 'lint', headSha: 'abc' });
    });
    await w.tick();
    expect(w.started).toHaveLength(2);
    expect(w.store.events().filter((e) => e.status === 'waiting')).toHaveLength(1);
  });

  it('asks the usage guard per project, as a project may start with its own profile', async () => {
    const w = world();
    const other = resolve(w.dir, '..');
    w.automation.saveTriggerSettings({ usageGuardPercent: 80 });
    w.usage.byFolder.set(w.dir, 'its 5-hour limit is at 95%');
    w.usage.byFolder.set(other, null);
    w.save(issues);
    w.save({ ...issues, projectRoot: other, name: 'Elsewhere' });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1)));
    await w.tick();
    expect(w.started.map((s) => s.draft.cwd)).toEqual([other]);
  });
});

describe('checks on the clock', () => {
  it('checks triggers with the same interval in the same pass, on the beat, and a missed beat once', async () => {
    const w = world({ runs: [] });
    const a = w.save({ source: { kind: 'issues', label: 'seshboard' } });
    const b = w.save({ name: 'CI', source: { kind: 'ci' }, prompt: 'Fix it' });
    await w.watcher.check();
    const checked = () => [w.store.get(a.id)!.lastCheckedAt, w.store.get(b.id)!.lastCheckedAt];
    // Check now moves one trigger by itself; the next beat checks both again, together.
    await w.tick(3 * MINUTE);
    await w.watcher.checkNow(a.id);
    expect(checked()).toEqual([START + 3 * MINUTE, START]);
    expect(w.watcher.nextDue()).toBe(START + 5 * MINUTE);
    await w.tick(2 * MINUTE);
    expect(checked()).toEqual([START + 5 * MINUTE, START + 5 * MINUTE]);
    // Asleep past four beats: one check each when it wakes, then the next beat.
    await w.tick(23 * MINUTE);
    expect(checked()).toEqual([START + 28 * MINUTE, START + 28 * MINUTE]);
    w.fake.clearCalls();
    await w.tick(MINUTE);
    expect(w.fake.calls()).toEqual([]);
    expect(w.watcher.nextDue()).toBe(START + 30 * MINUTE);
    await w.tick(MINUTE);
    expect(checked()).toEqual([START + 30 * MINUTE, START + 30 * MINUTE]);
  });
});

describe('priority and one line', () => {
  const issues = { source: { kind: 'issues' as const, label: 'seshboard' } };
  /** Each trigger's events by its name, with their status and why. */
  const byName = (w: ReturnType<typeof world>) => Object.fromEntries(w.store.list().map((t) => [t.name, w.store.eventsOf(t.id).map((s) => [s.event.key, s.event.status, s.event.reason])]));

  it('checks High first, so a rate limit hits the Low ones', async () => {
    const w = world();
    // Another label, so the two don't share one gh answer.
    const low = w.save({ source: { kind: 'issues', label: 'later' }, name: 'Low', priority: 'low' });
    const high = w.save({ ...issues, name: 'High', priority: 'high' });
    await w.watcher.check();
    w.fake.clearCalls();
    w.fake.write((s) => (s.rateLimitAfter = 1));
    await w.tick();
    expect(w.store.get(high.id)).toMatchObject({ blockedUntil: null, lastCheckedAt: START + 5 * MINUTE });
    expect(w.store.get(low.id)!.blockedUntil).toBe(START + 65 * MINUTE);
  });

  it('gives free slots from one line across triggers: High, then the project order, then oldest first', async () => {
    const w = world();
    const other = resolve(w.dir, '..');
    w.automation.saveTriggerSettings({ maxAtOnce: 3, projectOrder: [other] });
    w.save({ ...issues, name: 'Low', priority: 'low' });
    w.save({ ...issues, name: 'Here' });
    w.store.save({ ...issues, projectRoot: other, name: 'There', prompt: 'Work on {{event.title}}.', paused: false });
    w.save({ ...issues, name: 'High', priority: 'high' });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1)));
    await w.tick();
    expect(byName(w)).toEqual({
      Low: [['#1', 'waiting', 'waits: 3 at once across all triggers']],
      Here: [['#1', 'started', null]],
      There: [['#1', 'started', null]],
      High: [['#1', 'started', null]],
    });
    expect(w.started.map((s) => s.draft.cwd)).toEqual([w.dir, other, w.dir]);
    // Each trigger's own maxAtOnce still holds, under the cap.
    expect(w.store.list().find((t) => t.name === 'High')!.maxAtOnce).toBe(3);
  });

  it('keeps slots of the cap for High: Normal and Low share the rest, High can use them all', async () => {
    const w = world();
    w.automation.saveTriggerSettings({ maxAtOnce: 3, highSlots: 1 });
    w.save({ ...issues, name: 'Normal' });
    w.save({ source: { kind: 'issues', label: 'urgent' }, name: 'High', priority: 'high' });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1), issue(2), issue(3)));
    await w.tick();
    expect(byName(w)).toEqual({
      Normal: [
        ['#1', 'started', null],
        ['#2', 'started', null],
        ['#3', 'waiting', 'waits: 1 of 3 at once kept for High'],
      ],
      High: [],
    });
    w.fake.write((s) => s.issues!.push(issue(4, { labels: ['urgent'] })));
    await w.tick();
    expect(byName(w)).toEqual({
      Normal: [
        ['#1', 'started', null],
        ['#2', 'started', null],
        ['#3', 'waiting', 'waits: 3 at once across all triggers'],
      ],
      High: [['#4', 'started', null]],
    });
  });

  it('starts with the trigger as it is saved when it starts, not as the line read it', async () => {
    const w = world();
    const t = w.save(issues);
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1)));
    // The usage guard is asked as the line gives the slot: the prompt and the model are changed meanwhile.
    w.automation.saveTriggerSettings({ usageGuardPercent: 90 });
    const deps = (w.watcher as unknown as { deps: { usageAbove: NonNullable<ConstructorParameters<typeof TriggerWatcher>[0]['usageAbove']> } }).deps;
    const usageAbove = deps.usageAbove;
    deps.usageAbove = async (target, percent) => {
      const { createdAt: _c, updatedAt: _u, ...now } = w.store.get(t.id)!;
      w.store.save({ ...now, prompt: 'Changed: {{event.title}}', draft: { ...now.draft, model: 'opus' } });
      return usageAbove(target, percent);
    };
    await w.tick();
    expect(w.started.map((s) => [s.draft.prompt.split('\n')[0], s.draft.model])).toEqual([['Changed: Issue 1', 'opus']]);
  });

  it('counts a start of the line once against the cap while its session is made', async () => {
    const w = world();
    w.automation.saveTriggerSettings({ maxAtOnce: 2 });
    w.save(issues);
    await w.watcher.check();
    const holds: Array<unknown> = [];
    w.hooks.start = () => void holds.push(w.watcher.scheduleHold());
    w.fake.write((s) => s.issues!.push(issue(1)));
    await w.tick();
    expect(w.started).toHaveLength(1);
    // One start on its way of a cap of 2: a schedule's run may still start.
    expect(holds).toEqual([null]);
  });

  it('says when a trigger\'s own settings hold its queued item, for the queue\'s count of what may start', async () => {
    const w = world();
    const t = w.save(issues);
    await w.watcher.check();
    w.holds.next = { reason: 'at the focus limit', detail: '' };
    w.fake.write((s) => s.issues!.push(issue(1)));
    await w.tick();
    expect([w.watcher.heldByOwnSettings('item-1'), w.watcher.heldByOwnSettings('yours')]).toEqual([false, false]);
    w.store.setPaused(t.id, true);
    expect(w.watcher.heldByOwnSettings('item-1')).toBe(true);
  });

  it('says which queued items the cap holds, with a cap set: a trigger\'s queued event and a schedule\'s run, nothing else', async () => {
    const w = world();
    w.save(issues);
    await w.watcher.check();
    w.holds.next = { reason: 'at the focus limit', detail: '' };
    w.fake.write((s) => s.issues!.push(issue(1)));
    await w.tick();
    w.scheduleRuns.held = ['schedule-item'];
    // Without a cap, nothing is the cap's.
    expect([w.watcher.capsItem('item-1'), w.watcher.capsItem('schedule-item')]).toEqual([false, false]);
    w.automation.saveTriggerSettings({ maxAtOnce: 3 });
    expect([w.watcher.capsItem('item-1'), w.watcher.capsItem('schedule-item'), w.watcher.capsItem('yours')]).toEqual([true, true, false]);
  });

  it('keeps the slots for High when a Normal item waits in the queue: the cap holds it, so it takes no slot', async () => {
    const w = world();
    w.save({ ...issues, name: 'Normal', maxAtOnce: 5 });
    w.save({ source: { kind: 'issues', label: 'urgent' }, name: 'High', priority: 'high' });
    await w.watcher.check();
    // A Normal item went to the queue (the focus limit held it), then three Normal sessions started.
    w.holds.next = { reason: 'at the focus limit', detail: '' };
    w.fake.write((s) => s.issues!.push(issue(1)));
    await w.tick();
    w.holds.next = null;
    w.fake.write((s) => s.issues!.push(issue(2), issue(3), issue(4)));
    await w.tick();
    // Now a cap of 4, one kept for High: the queued Normal item may start as far as the focus limit goes, but not the cap.
    w.automation.saveTriggerSettings({ maxAtOnce: 4, highSlots: 1 });
    expect(w.watcher.queuedHeld('item-1')).toBe(true);
    w.fake.write((s) => s.issues!.push(issue(5, { labels: ['urgent'] })));
    await w.tick();
    expect(byName(w).High).toEqual([['#5', 'started', null]]);
    // A schedule's run is High: the slot left goes to it, not to the Normal item ahead of it.
    w.sessions.set(w.started.at(-1)!.id, null);
    w.scheduleRuns.held = ['schedule-item'];
    expect(w.watcher.queuedHeld('schedule-item')).toBe(false);
    // And it takes that slot: a new schedule run now waits behind it.
    expect(w.watcher.scheduleHold()).not.toBeNull();
  });

  it('lets a queued schedule run use the slots kept for High, where a Normal item waits', async () => {
    const w = world();
    w.save({ ...issues, name: 'Normal', maxAtOnce: 5 });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1), issue(2)));
    await w.tick();
    // Two Normal busy of a cap of 3 with one kept for High: no room for Normal, one for High.
    w.automation.saveTriggerSettings({ maxAtOnce: 3, highSlots: 1 });
    w.scheduleRuns.held = ['schedule-item'];
    expect(w.watcher.queuedHeld('schedule-item')).toBe(false);
  });

  it('counts a queued schedule run ahead as High: it doesn\'t take a Normal start\'s share', async () => {
    const w = world();
    w.save({ ...issues, name: 'Normal', maxAtOnce: 5 });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1)));
    await w.tick();
    // One Normal busy, a schedule run waits ahead, a cap of 3 with one kept for High: one more Normal fits.
    w.automation.saveTriggerSettings({ maxAtOnce: 3, highSlots: 1 });
    w.scheduleRuns.held = ['schedule-item'];
    w.fake.write((s) => s.issues!.push(issue(2)));
    await w.tick();
    expect(byName(w).Normal).toEqual([
      ['#1', 'started', null],
      ['#2', 'started', null],
    ]);
  });

  it('leaves a queued item its trigger\'s own settings hold out of the cap', async () => {
    const w = world();
    const held = w.save({ ...issues, name: 'Held' });
    w.save({ source: { kind: 'issues', label: 'urgent' }, name: 'Other' });
    await w.watcher.check();
    w.holds.next = { reason: 'at the focus limit', detail: '' };
    w.fake.write((s) => s.issues!.push(issue(1)));
    await w.tick();
    w.holds.next = null;
    // Its trigger is paused: the queue holds the item, so it takes no slot of the cap of 1.
    w.store.setPaused(held.id, true);
    w.automation.saveTriggerSettings({ maxAtOnce: 1 });
    w.fake.write((s) => s.issues!.push(issue(2, { labels: ['urgent'] })));
    await w.tick();
    expect(byName(w).Other).toEqual([['#2', 'started', null]]);
  });

  it('checks no High trigger before the last shared slot goes to Normal while slots are kept for High', async () => {
    const w = world();
    w.automation.saveTriggerSettings({ maxAtOnce: 2, highSlots: 1 });
    w.save({ ...issues, name: 'Normal' });
    w.save({ source: { kind: 'issues', label: 'urgent' }, name: 'High', priority: 'high', intervalMinutes: 15 });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1)));
    w.fake.clearCalls();
    await w.tick();
    expect(byName(w).Normal).toEqual([['#1', 'started', null]]);
    // High has a slot kept for it anyway: it isn't checked before its time.
    expect(w.fake.calls().some((c) => c[0] === 'issue' && c[1] === 'list' && c.includes('urgent'))).toBe(false);
  });

  it('checks a higher priority not checked in the last minute before the last slot goes to a lower one, and only then', async () => {
    const w = world();
    w.automation.saveTriggerSettings({ maxAtOnce: 2 });
    w.save({ ...issues, name: 'Normal' });
    const high = w.save({ source: { kind: 'issues', label: 'urgent' }, name: 'High', priority: 'high', intervalMinutes: 15 });
    await w.watcher.check();
    const urgentReads = () => w.fake.calls().filter((c) => c[0] === 'issue' && c[1] === 'list' && c.includes('urgent')).length;
    w.fake.clearCalls();
    // Not the last slot: High isn't asked.
    w.fake.write((s) => s.issues!.push(issue(1)));
    await w.tick();
    expect(urgentReads()).toBe(0);
    // The last slot: High (due only at :15) is checked first, and what it found takes the slot.
    w.fake.write((s) => s.issues!.push(issue(2), issue(3, { labels: ['urgent'] })));
    await w.tick();
    expect(urgentReads()).toBe(1);
    expect(w.store.get(high.id)!.lastCheckedAt).toBe(START + 10 * MINUTE);
    expect(byName(w)).toEqual({
      Normal: [
        ['#1', 'started', null],
        ['#2', 'waiting', 'waits: 2 at once across all triggers'],
      ],
      High: [['#3', 'started', null]],
    });
  });

  it('counts schedule runs as High against the cap: one due at a full cap waits in the queue, ahead of triggers, for a slot', async () => {
    const w = world();
    w.automation.saveTriggerSettings({ maxAtOnce: 2, highSlots: 1 });
    w.save({ ...issues, name: 'Normal' });
    await w.watcher.check();
    expect(w.watcher.scheduleHold()).toBeNull();
    // A schedule run works: it takes the kept slot, so Normal still has its one.
    w.scheduleRuns.busy = 1;
    w.fake.write((s) => s.issues!.push(issue(1), issue(2)));
    await w.tick();
    expect(byName(w)).toEqual({
      Normal: [
        ['#1', 'started', null],
        ['#2', 'waiting', 'waits: 2 at once across all triggers'],
      ],
    });
    // The cap is full when the next schedule is due: its run goes to the queue, and stays held there.
    expect(w.watcher.scheduleHold()).toMatchObject({ reason: 'at 2 at once across triggers and schedules' });
    w.scheduleRuns.held = ['schedule-item'];
    expect(w.watcher.queuedHeld('schedule-item')).toBe(true);
    // A trigger's session ends: the slot is the waiting run's, not the trigger's next event.
    w.sessions.set('session-1', null);
    await w.tick(MINUTE);
    expect(byName(w).Normal).toContainEqual(['#2', 'waiting', 'waits: 2 at once across all triggers']);
    expect(w.watcher.queuedHeld('schedule-item')).toBe(false);
    // Without a cap, nothing holds it.
    w.sessions.set('session-1', 'working');
    w.automation.saveTriggerSettings({ maxAtOnce: null });
    expect(w.watcher.queuedHeld('schedule-item')).toBe(false);
    expect(w.watcher.scheduleHold()).toBeNull();
  });

  it('starts nothing more of a trigger paused, switched off or deleted while the line is filled', async () => {
    const w = world();
    const t = w.save({ ...issues, name: 'Normal', waiting: 'list' });
    await w.watcher.check();
    w.hooks.start = () => void w.store.setPaused(t.id, true);
    w.fake.write((s) => s.issues!.push(issue(1), issue(2), issue(3)));
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#1 Issue 1']);
    // What was just found isn't recorded: it is found again once it runs.
    expect(byName(w)).toEqual({ Normal: [['#1', 'started', null]] });
    expect(Object.keys(w.store.seen(t.id))).toEqual(['#1']);
  });

  it('leaves an event that started by hand during the pass as it is, instead of skipping it from an old copy', async () => {
    const w = world();
    const a = w.save({ ...issues, name: 'A', maxAtOnce: 1, maxWaiting: 1 });
    w.save({ source: { kind: 'issues', label: 'other' }, name: 'B' });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1), issue(2)));
    await w.tick();
    expect(byName(w).A).toEqual([
      ['#1', 'started', null],
      ['#2', 'waiting', null],
    ]);
    // Its waiting list shrinks to none, and while B starts, #2 is started by hand.
    w.store.save({ ...a, maxWaiting: 0 });
    const second = w.store.events().find((e) => e.key === '#2')!;
    w.hooks.start = async () => {
      w.hooks.start = undefined;
      await w.watcher.startEvent(second.id);
    };
    w.fake.write((s) => s.issues!.push(issue(3, { labels: ['other'] })));
    await w.tick();
    expect(byName(w).A).toEqual([
      ['#1', 'started', null],
      ['#2', 'started', null],
    ]);
  });

  it('stops looking up higher priorities once gh says rate limited', async () => {
    const w = world();
    w.automation.saveTriggerSettings({ maxAtOnce: 2 });
    w.save({ ...issues, name: 'Normal' });
    w.save({ source: { kind: 'issues', label: 'urgent' }, name: 'High 1', priority: 'high', intervalMinutes: 15 });
    w.save({ source: { kind: 'issues', label: 'pressing' }, name: 'High 2', priority: 'high', intervalMinutes: 15 });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1)));
    await w.tick();
    w.fake.clearCalls();
    w.fake.write((s) => {
      s.issues!.push(issue(2));
      s.rateLimitArg = 'urgent';
    });
    await w.tick();
    const reads = (label: string) => w.fake.calls().filter((c) => c[0] === 'issue' && c[1] === 'list' && c.includes(label)).length;
    expect(reads('urgent')).toBe(1);
    expect(reads('pressing')).toBe(0);
    expect(byName(w).Normal).toContainEqual(['#2', 'started', null]);
  });

  it('drops why an event waits for a limit over all triggers once its trigger is paused or switched off', async () => {
    for (const how of ['pause', 'off'] as const) {
      const w = world();
      w.automation.saveTriggerSettings({ maxAtOnce: 1 });
      const t = w.save({ ...issues, name: 'Normal' });
      await w.watcher.check();
      w.fake.write((s) => s.issues!.push(issue(1), issue(2)));
      await w.tick();
      expect(byName(w).Normal).toContainEqual(['#2', 'waiting', 'waits: 1 at once across all triggers']);
      if (how === 'pause') w.store.setPaused(t.id, true);
      else w.watcher.setSwitch({ kind: 'project', root: w.dir }, false);
      await w.tick();
      expect([how, byName(w).Normal]).toContainEqual(expect.arrayContaining([['#2', 'waiting', null]]));
    }
  });

  it('stops looking up higher priorities once a look again is rate limited too', async () => {
    const w = world();
    w.automation.saveTriggerSettings({ maxAtOnce: 1 });
    w.save({ ...issues, name: 'Normal', maxAtOnce: 5 });
    w.save({ source: { kind: 'issues', label: 'urgent' }, name: 'High', priority: 'high', intervalMinutes: 15 });
    await w.watcher.check();
    // #1 works, #2 to #4 wait for the cap.
    w.fake.write((s) => s.issues!.push(issue(1), issue(2), issue(3), issue(4)));
    await w.tick();
    expect(byName(w).Normal!.map((e) => e[1])).toEqual(['started', 'waiting', 'waiting', 'waiting']);
    // The cap goes to 3: #2's look again meets a rate limit, #3 starts, and the last slot goes to #4 without a look-up.
    w.automation.saveTriggerSettings({ maxAtOnce: 3 });
    w.intercept.answer = (args) => (args[0] === 'issue' && args[1] === 'view' && args[2] === '2' ? { code: 1, stdout: '', stderr: 'API rate limit exceeded for user ID 1.', missing: false } : null);
    w.fake.clearCalls();
    await w.tick(MINUTE);
    expect(w.fake.calls().some((c) => c[0] === 'issue' && c[1] === 'list' && c.includes('urgent'))).toBe(false);
    expect(byName(w).Normal!.map((e) => e[1])).toEqual(['started', 'waiting', 'started', 'started']);
  });

  it('records a check at the start of a pass that runs past the next beat, so that beat isn\'t skipped', async () => {
    const w = world();
    w.save({ ...issues, name: 'A' });
    const b = w.save({ source: { kind: 'issues', label: 'other' }, name: 'B' });
    await w.watcher.check();
    // A's read takes until after 12:10 (the clock moves while it runs).
    w.hooks.gh = (args) => {
      if (args.includes('seshboard')) {
        w.hooks.gh = undefined;
        w.setNow(START + 10 * MINUTE + 30_000);
      }
    };
    await w.tick();
    expect(w.store.get(b.id)!.lastCheckedAt).toBe(START + 5 * MINUTE);
    await w.tick(0);
    expect(w.store.get(b.id)!.lastCheckedAt).toBe(START + 10 * MINUTE + 30_000);
  });

  it('starts the oldest item first across triggers of the same priority and project, not the oldest trigger\'s', async () => {
    const w = world();
    w.automation.saveTriggerSettings({ maxAtOnce: 1 });
    w.save({ source: { kind: 'issues', label: 'first' }, name: 'Made first' });
    w.save({ source: { kind: 'issues', label: 'second' }, name: 'Made second' });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(5, { labels: ['first'] }), issue(1, { labels: ['second'] })));
    await w.tick();
    expect(byName(w)).toEqual({
      'Made first': [['#5', 'waiting', 'waits: 1 at once across all triggers']],
      'Made second': [['#1', 'started', null]],
    });
    // It keeps its place across passes: the one waiting is still the older item's turn after a newer one comes in.
    w.sessions.set('session-1', null);
    w.fake.write((s) => s.issues!.push(issue(9, { labels: ['second'] })));
    await w.tick();
    expect(byName(w)['Made first']).toEqual([['#5', 'started', null]]);
  });

  it('counts what works and the queued items that may start now against the cap, not those a limit holds', async () => {
    const w = world();
    w.automation.saveTriggerSettings({ maxAtOnce: 1 });
    w.save({ ...issues, name: 'Normal' });
    await w.watcher.check();
    // The focus limit holds #1 in the queue: it doesn't take the slot, so #2 starts.
    w.holds.next = { reason: 'at the focus limit', detail: '' };
    w.fake.write((s) => s.issues!.push(issue(1)));
    w.notReady.add('item-1');
    await w.tick();
    w.holds.next = null;
    // A schedule run held by its account's usage limit doesn't block it either.
    w.scheduleRuns.held = ['schedule-item'];
    w.notReady.add('schedule-item');
    w.fake.write((s) => s.issues!.push(issue(2)));
    await w.tick();
    expect(byName(w).Normal).toEqual([
      ['#1', 'queued', 'at the focus limit'],
      ['#2', 'started', null],
    ]);
    // The focus limit lets go: #1 may start now, but the cap has no slot for it until #2 is done.
    w.notReady.delete('item-1');
    expect(w.watcher.queuedHeld('item-1')).toBe(true);
    w.sessions.set('session-1', null);
    expect(w.watcher.queuedHeld('item-1')).toBe(false);
  });

  it('counts a start of the line against the cap while it awaits gh, so a schedule\'s run meanwhile waits', async () => {
    const w = world();
    w.automation.saveTriggerSettings({ maxAtOnce: 1 });
    w.save({ ...issues, name: 'Normal', stateLabels: { on: true } });
    await w.watcher.check();
    // #1 is picked up (its labels change) before its session starts; a schedule comes due meanwhile.
    const holds: Array<unknown> = [];
    w.hooks.gh = (args) => {
      if (args[1] === 'edit' || args[0] === 'label') holds.push(w.watcher.scheduleHold());
    };
    w.fake.write((s) => s.issues!.push(issue(1)));
    await w.tick();
    expect(byName(w).Normal).toEqual([['#1', 'started', null]]);
    expect(holds.length).toBeGreaterThan(0);
    expect(holds.every((hold) => hold !== null)).toBe(true);
  });

  it('starts what came in while off in the one order when triggers go on again', async () => {
    const w = world();
    w.automation.saveTriggerSettings({ maxAtOnce: 1 });
    const low = w.save({ ...issues, name: 'Low', priority: 'low', waiting: 'none' });
    w.save({ ...issues, name: 'High', priority: 'high', waiting: 'none' });
    await w.watcher.check();
    w.watcher.setSwitch({ kind: 'all' }, false);
    w.fake.write((s) => s.issues!.push(issue(1), issue(2)));
    await w.tick();
    w.watcher.setSwitch({ kind: 'all' }, true, null, 'start');
    await w.tick();
    expect(byName(w)).toEqual({ Low: [], High: [['#1', 'started', null]] });
    // Low's aren't recorded (no waiting list): its next check finds them again, once a slot is free.
    expect(w.store.seen(low.id)).toEqual({});
  });
});

describe('reading long lists', () => {
  const issues = { source: { kind: 'issues' as const, label: 'seshboard' } };

  it('lines events up by when they were opened, not when they last changed', async () => {
    const w = world();
    w.save({ ...issues, maxAtOnce: 1 });
    await w.watcher.check();
    // #8 was opened first but changed last.
    w.fake.write((s) => s.issues!.push(issue(7, { createdAt: new Date(START + 2000).toISOString(), updatedAt: new Date(START + 1000).toISOString() }), issue(8, { createdAt: new Date(START + 1000).toISOString(), updatedAt: new Date(START + 3000).toISOString() })));
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#8 Issue 8']);
  });

  it('asks newest first too when the oldest first answer is full, so a new item is found, and keeps what it read seen', async () => {
    const many = Array.from({ length: 250 }, (_, i) => issue(i + 1));
    const w = world({ issues: many });
    w.save(issues);
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(300)));
    w.fake.clearCalls();
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#300 Issue 300']);
    const lists = w.fake.calls().filter((c) => c[0] === 'issue' && c[1] === 'list').map((c) => c[c.indexOf('--search') + 1]);
    expect(lists).toEqual(['sort:created-asc', 'sort:created-desc']);
    // What was read before stays seen, also once it is in the middle of the list (more came in since).
    w.fake.write((s) => s.issues!.push(...Array.from({ length: 30 }, (_, i) => issue(400 + i, { association: 'NONE' }))));
    await w.tick();
    expect(w.started).toHaveLength(1);
    expect(w.store.events().filter((e) => e.status !== 'skipped').map((e) => e.key)).toEqual(['#300']);
  });

  it('an item it saw that dropped into the unread middle of a long list is not new when it is read again', async () => {
    // 150: both ends of the answer cover all of them, so all are seen.
    const w = world({ issues: Array.from({ length: 150 }, (_, i) => issue(i + 1)) });
    w.save(issues);
    await w.watcher.check();
    // 100 newer ones (from outsiders, so skipped) push #101 to #150 into the middle no read covers.
    w.fake.write((s) => s.issues!.push(...Array.from({ length: 100 }, (_, i) => issue(201 + i, { association: 'NONE' }))));
    await w.tick();
    // They go again: the middle is read once more, and none of it is new.
    w.fake.write((s) => s.issues!.forEach((i) => (i.closed = i.number > 200)));
    await w.tick();
    expect(w.started).toEqual([]);
  });
});

describe('never twice, and Skip from the moment it went on', () => {
  const issues = { source: { kind: 'issues' as const, label: 'seshboard' } };

  it('never starts an item again while its event works, waits or is held, even when what the trigger saw is lost', async () => {
    const w = world();
    const t = w.save({ ...issues, maxAtOnce: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1), issue(2)));
    await w.tick();
    expect(w.store.events().map((e) => [e.key, e.status])).toEqual([
      ['#1', 'started'],
      ['#2', 'waiting'],
    ]);
    // As a check that read a stale trigger would: everything there looks new.
    w.store.checked(t.id, { at: w.now(), seen: {} });
    await w.tick();
    expect(w.started).toHaveLength(1);
    expect(w.store.events().map((e) => [e.key, e.status])).toEqual([
      ['#1', 'started'],
      ['#2', 'waiting'],
    ]);
    // The store never takes over a waiting (or held) event either.
    const again = w.store.addEvent(t.id, { key: '#2', kind: 'issue', title: 'x', url: '', fields: {}, at: 0, context: null }, 'skipped', 'x');
    expect(again).toMatchObject({ key: '#2', status: 'waiting' });
  });

  it('Skip marks as seen only what changed before it went on, also when the next check comes late', async () => {
    const w = world();
    w.save(issues);
    await w.watcher.check();
    w.watcher.setSwitch({ kind: 'all' }, false);
    await w.tick();
    w.fake.write((s) => s.issues!.push(issue(1, { updatedAt: new Date(w.now()).toISOString() })));
    await w.tick();
    const onAt = w.now();
    w.watcher.setSwitch({ kind: 'all' }, true, null, 'skip');
    // gh can't answer for a while; meanwhile a new issue comes in.
    w.fake.write((s) => (s.fail = 'offline'));
    await w.tick();
    w.fake.write((s) => {
      s.fail = null;
      s.issues!.push(issue(2, { updatedAt: new Date(onAt + 7 * MINUTE).toISOString() }));
    });
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#2 Issue 2']);
  });

  it('one trigger resumed with Skip works the same way', async () => {
    const w = world();
    const t = w.save(issues);
    await w.watcher.check();
    w.store.setPaused(t.id, true);
    w.fake.write((s) => s.issues!.push(issue(1, { updatedAt: new Date(w.now()).toISOString() })));
    await w.tick();
    w.store.setPaused(t.id, false, null, 'skip');
    w.fake.write((s) => s.issues!.push(issue(2, { updatedAt: new Date(w.now() + MINUTE).toISOString() })));
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#2 Issue 2']);
    expect(w.store.skipRange(t.id)).toBeNull();
  });

  it('without a waiting list, Skip keeps what was there before it went off and never got a slot', async () => {
    for (const how of ['switch', 'pause'] as const) {
      const w = world();
      const t = w.save({ ...issues, waiting: 'none', maxAtOnce: 1 });
      await w.watcher.check();
      w.fake.write((s) => s.issues!.push(issue(1), issue(2)));
      await w.tick();
      // #2 found no slot: not recorded, so the next check finds it again.
      expect(w.store.events().map((e) => e.key)).toEqual(['#1']);
      if (how === 'switch') w.watcher.setSwitch({ kind: 'all' }, false);
      else w.store.setPaused(t.id, true);
      await w.tick();
      w.fake.write((s) => s.issues!.push(issue(3, { updatedAt: new Date(w.now()).toISOString() })));
      await w.tick();
      if (how === 'switch') w.watcher.setSwitch({ kind: 'all' }, true, null, 'skip');
      else w.store.setPaused(t.id, false, null, 'skip');
      w.sessions.set('session-1', null);
      await w.tick();
      w.sessions.set('session-2', null);
      await w.tick();
      expect(w.started.map((s) => s.title)).toEqual(['#1 Issue 1', '#2 Issue 2']);
    }
  });

  it('resuming a trigger that isn\'t paused changes nothing, and marks nothing as seen', async () => {
    const w = world();
    const t = w.save({ ...issues, waiting: 'none', maxAtOnce: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1), issue(2)));
    await w.tick();
    const before = w.store.get(t.id)!;
    expect(w.store.setPaused(t.id, false, null, 'skip')).toEqual(before);
    expect(w.store.skipRange(t.id)).toBeNull();
    w.sessions.set('session-1', null);
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#1 Issue 1', '#2 Issue 2']);
  });

  it('a time off that ended while the app was closed skips only up to its end', async () => {
    const w = world();
    w.automation.saveTriggerSettings({ whenOnAgain: 'skip' });
    w.save({ ...issues, maxAtOnce: 5 });
    await w.watcher.check();
    const offAt = w.now();
    w.watcher.setSwitch({ kind: 'all' }, false, offAt + 10 * MINUTE);
    // One came in during the time off, one after it ended, while nothing ran.
    w.fake.write((s) => s.issues!.push(issue(1, { updatedAt: new Date(offAt + 5 * MINUTE).toISOString() }), issue(2, { updatedAt: new Date(offAt + 20 * MINUTE).toISOString() })));
    await w.tick(60 * MINUTE);
    expect(w.automation.globalSwitch().on).toBe(true);
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#2 Issue 2']);
  });

  it('a project turned on with Skip while all triggers stay off skips nothing; all on with Start then starts it', async () => {
    const w = world();
    w.save(issues);
    await w.watcher.check();
    w.watcher.setSwitch({ kind: 'all' }, false);
    w.watcher.setSwitch({ kind: 'project', root: w.dir }, false);
    await w.tick();
    w.fake.write((s) => s.issues!.push(issue(1, { updatedAt: new Date(w.now()).toISOString() })));
    await w.tick();
    w.watcher.setSwitch({ kind: 'project', root: w.dir }, true, null, 'skip');
    await w.tick();
    w.watcher.setSwitch({ kind: 'all' }, true, null, 'start');
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#1 Issue 1']);
  });
});

describe("a trigger's own choice after a pause", () => {
  const issues = { source: { kind: 'issues' as const, label: 'seshboard' } };
  /** What each trigger started, by its events. */
  const startedBy = (w: ReturnType<typeof world>, id: string) => w.store.eventsOf(id).filter((s) => s.event.status === 'started').map((s) => s.event.key);
  /** Three triggers on the same issues: on default, set to start, set to skip. */
  const three = (w: ReturnType<typeof world>) => ({
    byDefault: w.save({ ...issues, name: 'Default' }),
    starts: w.save({ ...issues, name: 'Starts', afterPause: 'start' }),
    skips: w.save({ ...issues, name: 'Skips', afterPause: 'skip' }),
  });
  /** An issue that came in now, while they are off. */
  const meanwhile = (w: ReturnType<typeof world>, n: number) => w.fake.write((s) => s.issues!.push(issue(n, { updatedAt: new Date(w.now()).toISOString() })));

  it('a new trigger is on default, a changed one keeps its own, and Triggers settings start by default', () => {
    const w = world();
    const t = w.save(issues);
    expect(t.afterPause).toBe('default');
    const set = w.store.save({ ...t, afterPause: 'skip' });
    expect(set.afterPause).toBe('skip');
    const { afterPause: _a, createdAt: _c, updatedAt: _u, ...rest } = set;
    expect(w.store.save({ ...rest, name: 'Renamed' }).afterPause).toBe('skip');
    expect(w.store.get(t.id)!.afterPause).toBe('skip');
    expect(w.automation.triggerSettings().whenOnAgain).toBe('start');
  });

  it('follows its own choice whatever the turn-on of all triggers sent; on default it follows the turn-on', async () => {
    for (const sent of ['start', 'skip'] as const) {
      const w = world();
      const t = three(w);
      await w.watcher.check();
      w.watcher.setSwitch({ kind: 'all' }, false);
      await w.tick();
      meanwhile(w, 1);
      await w.tick();
      w.watcher.setSwitch({ kind: 'all' }, true, null, sent);
      await w.tick();
      expect(startedBy(w, t.byDefault.id)).toEqual(sent === 'start' ? ['#1'] : []);
      expect(startedBy(w, t.starts.id)).toEqual(['#1']);
      expect(startedBy(w, t.skips.id)).toEqual([]);
    }
  });

  it("its own resume follows its own choice too, and on default the resume's, else Triggers settings (Ask starts)", async () => {
    for (const [afterPause, sent, settings, starts] of [
      ['skip', 'start', 'ask', false],
      ['start', 'skip', 'ask', true],
      ['default', 'skip', 'start', false],
      ['default', undefined, 'ask', true],
      ['default', undefined, 'skip', false],
    ] as const) {
      const w = world();
      w.automation.saveTriggerSettings({ whenOnAgain: settings });
      const t = w.save({ ...issues, afterPause });
      await w.watcher.check();
      w.store.setPaused(t.id, true);
      meanwhile(w, 1);
      await w.tick();
      // As the engine's triggers.setPaused does: the resume's choice, else Triggers settings.
      w.store.setPaused(t.id, false, null, w.watcher.resumeChoice(sent));
      await w.tick();
      expect([afterPause, sent, settings, startedBy(w, t.id)]).toEqual([afterPause, sent, settings, starts ? ['#1'] : []]);
    }
  });

  it('resumed by a save, it follows the same rule instead of marking everything as seen', async () => {
    const w = world();
    const t = w.save({ ...issues, paused: true });
    w.store.setPaused(t.id, false);
    await w.watcher.check();
    w.store.setPaused(t.id, true);
    meanwhile(w, 1);
    await w.tick();
    const { createdAt: _c, updatedAt: _u, ...saved } = w.store.get(t.id)!;
    w.store.save({ ...saved, paused: false }, { onResume: w.watcher.resumeChoice() });
    await w.tick();
    expect(startedBy(w, t.id)).toEqual(['#1']);
  });

  it('a time off that ends by itself: each follows its own choice, the rest Triggers settings', async () => {
    for (const settings of ['ask', 'skip'] as const) {
      const w = world();
      w.automation.saveTriggerSettings({ whenOnAgain: settings });
      const t = three(w);
      await w.watcher.check();
      w.watcher.setSwitch({ kind: 'all' }, false, w.now() + 10 * MINUTE);
      await w.tick(MINUTE);
      meanwhile(w, 1);
      await w.tick(10 * MINUTE);
      expect(w.automation.globalSwitch().on).toBe(true);
      await w.tick();
      expect(startedBy(w, t.byDefault.id)).toEqual(settings === 'ask' ? ['#1'] : []);
      expect(startedBy(w, t.starts.id)).toEqual(['#1']);
      expect(startedBy(w, t.skips.id)).toEqual([]);
    }
  });

  it('an Undo of an off or a pause starts what came in, whatever the trigger\'s own choice', async () => {
    const w = world();
    const t = w.save({ ...issues, afterPause: 'skip' });
    await w.watcher.check();
    w.watcher.setSwitch({ kind: 'all' }, false);
    await w.tick();
    meanwhile(w, 1);
    await w.tick();
    w.watcher.setSwitch({ kind: 'all' }, true, null, 'start', true);
    await w.tick();
    expect(startedBy(w, t.id)).toEqual(['#1']);
    w.store.setPaused(t.id, true);
    await w.tick();
    meanwhile(w, 2);
    await w.tick();
    w.store.setPaused(t.id, false, null, 'start', { undo: true });
    await w.tick();
    expect(startedBy(w, t.id)).toEqual(['#1', '#2']);
  });

  it('held off by two switches, or a switch and its pause, a Skip covers the time of both', async () => {
    for (const order of [['all', 'project'], ['project', 'all'], ['all', 'pause']] as const) {
      const w = world();
      w.automation.saveTriggerSettings({ whenOnAgain: 'skip' });
      const t = w.save(issues);
      await w.watcher.check();
      const off = (which: string) => (which === 'pause' ? w.store.setPaused(t.id, true) : w.watcher.setSwitch(which === 'all' ? { kind: 'all' } : { kind: 'project', root: w.dir }, false));
      const on = (which: string) =>
        which === 'pause' ? w.store.setPaused(t.id, false, null, w.watcher.resumeChoice(), { heldSince: (at) => w.watcher.heldSince(t, at) }) : w.watcher.setSwitch(which === 'all' ? { kind: 'all' } : { kind: 'project', root: w.dir }, true);
      // The first goes off, one issue comes in, the second goes off, another comes in; then both go on, first first.
      off(order[0]);
      await w.tick();
      meanwhile(w, 1);
      await w.tick();
      off(order[1]);
      await w.tick();
      meanwhile(w, 2);
      await w.tick();
      on(order[0]);
      await w.tick();
      on(order[1]);
      await w.tick();
      expect([order, startedBy(w, t.id)]).toEqual([order, []]);
      // What comes in once both are on starts.
      meanwhile(w, 3);
      await w.tick();
      expect([order, startedBy(w, t.id)]).toEqual([order, ['#3']]);
    }
  });

  it('the turn-on look counts only triggers on default, and says how many follow their own choice', async () => {
    const w = world();
    const t = three(w);
    await w.watcher.check();
    w.watcher.setSwitch({ kind: 'all' }, false);
    // Past gh's answers of the last minute.
    await w.tick(2 * MINUTE);
    meanwhile(w, 1);
    const look = await w.watcher.look([t.byDefault, t.starts, t.skips].map((x) => w.store.get(x.id)!));
    expect(look).toEqual({ issues: 1, prs: 0, runs: 0, waiting: 0, ownChoice: 2, complete: true });
  });
});

describe("a trigger's own active hours", () => {
  const issues = { source: { kind: 'issues' as const, label: 'seshboard' } };
  const DAY = 24 * 60 * MINUTE;
  /** The whole of one local weekday, from the test's clock: 0 today, 1 tomorrow. */
  const allDay = (w: ReturnType<typeof world>, offset: number) => ({ days: [(new Date(w.now()).getDay() + offset) % 7], from: '00:00', to: '00:00' });

  it('follows its own hours instead of Triggers settings\'', async () => {
    const w = world();
    w.automation.saveTriggerSettings({ activeHours: allDay(w, 1) });
    const own = w.save({ ...issues, name: 'Own hours', activeHours: allDay(w, 0) });
    const settings = w.save({ ...issues, name: 'Settings hours' });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1, { updatedAt: new Date(w.now()).toISOString() })));
    await w.tick();
    expect(w.store.eventsOf(own.id).map((e) => [e.event.key, e.event.status])).toEqual([['#1', 'started']]);
    expect(w.store.get(settings.id)!.seededAt).toBeNull();
  });

  it('holds its queued item by its own hours, not Triggers settings\'', async () => {
    const w = world();
    const t = w.save({ ...issues, activeHours: allDay(w, 0) });
    await w.watcher.check();
    w.holds.next = { reason: 'at the focus limit', detail: '' };
    w.fake.write((s) => s.issues!.push(issue(1)));
    await w.tick();
    // Triggers settings' hours are tomorrow, its own today: it isn't held.
    w.automation.saveTriggerSettings({ activeHours: allDay(w, 1) });
    expect(w.watcher.heldByOwnSettings('item-1')).toBe(false);
    // Its own tomorrow, Triggers settings' today: it is.
    w.automation.saveTriggerSettings({ activeHours: allDay(w, 0) });
    w.store.save({ ...t, activeHours: allDay(w, 1) });
    expect(w.watcher.heldByOwnSettings('item-1')).toBe(true);
  });

  it('checks nothing outside its hours, and keeps them after a restart', async () => {
    const w = world();
    const t = w.save({ ...issues, activeHours: allDay(w, 1) });
    w.fake.clearCalls();
    await w.tick();
    expect(w.fake.calls()).toEqual([]);
    expect(w.store.get(t.id)!.activeHours).toEqual(allDay(w, 1));
  });

  for (const afterPause of ['start', 'skip'] as const) {
    it(`when its hours open again, follows its choice after a pause (${afterPause})`, async () => {
      const w = world();
      const t = w.save({ ...issues, afterPause, activeHours: allDay(w, 0) });
      await w.watcher.check();
      // Tomorrow it is quiet: what comes in waits for the same weekday next week.
      await w.tick(DAY);
      w.fake.write((s) => s.issues!.push(issue(1, { updatedAt: new Date(w.now()).toISOString() })));
      await w.tick();
      expect(w.started).toEqual([]);
      await w.tick(6 * DAY);
      expect(w.store.eventsOf(t.id).filter((e) => e.event.status === 'started').map((e) => e.event.key)).toEqual(afterPause === 'start' ? ['#1'] : []);
    });
  }

  it('skips only the last quiet stretch: what changed in hours the app was off for still starts', async () => {
    const w = world();
    const day = (offset: number) => (new Date(w.now()).getDay() + offset) % 7;
    const t = w.save({ ...issues, afterPause: 'skip', activeHours: { days: [day(0), day(2), day(4)], from: '00:00', to: '00:00' } });
    await w.watcher.check();
    // The app is off from today until day 4: #1 changes inside its hours (day 2), #2 in the last quiet stretch (day 3).
    w.fake.write((s) => s.issues!.push(issue(1, { updatedAt: new Date(w.now() + 2 * DAY).toISOString() }), issue(2, { updatedAt: new Date(w.now() + 3 * DAY).toISOString() })));
    await w.tick(4 * DAY);
    expect(w.store.eventsOf(t.id).filter((e) => e.event.status === 'started').map((e) => e.event.key)).toEqual(['#1']);
  });

  it('starts what changed after its last check and before its hours ended', async () => {
    const w = world();
    const day = (offset: number) => (new Date(w.now()).getDay() + offset) % 7;
    const midnight = new Date(w.now()).setHours(0, 0, 0, 0);
    w.setNow(midnight + (17 * 60 + 50) * MINUTE);
    const t = w.save({ ...issues, afterPause: 'skip', intervalMinutes: 15, activeHours: { days: [day(0), day(1)], from: '09:00', to: '18:00' } });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1, { updatedAt: new Date(midnight + (17 * 60 + 55) * MINUTE).toISOString() }), issue(2, { updatedAt: new Date(midnight + 20 * 60 * MINUTE).toISOString() })));
    // 18:00 is outside: nothing checks until 09:00 tomorrow.
    await w.tick(10 * MINUTE);
    w.setNow(midnight + DAY + 9 * 60 * MINUTE);
    await w.tick(0);
    expect(w.store.eventsOf(t.id).filter((e) => e.event.status === 'started').map((e) => e.event.key)).toEqual(['#1']);
  });

  it('keeps the Skip when the first check after its hours open fails', async () => {
    const w = world();
    const day = (offset: number) => (new Date(w.now()).getDay() + offset) % 7;
    const midnight = new Date(w.now()).setHours(0, 0, 0, 0);
    w.setNow(midnight + (17 * 60 + 50) * MINUTE);
    const t = w.save({ ...issues, afterPause: 'skip', intervalMinutes: 15, activeHours: { days: [day(0), day(1)], from: '09:00', to: '18:00' } });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1, { updatedAt: new Date(midnight + 20 * 60 * MINUTE).toISOString() })));
    // 09:00 tomorrow: gh is signed out, so the check fails (and records its time).
    w.fake.write((s) => (s.fail = 'signed-out'));
    w.setNow(midnight + DAY + 9 * 60 * MINUTE);
    await w.tick(0);
    expect(w.store.get(t.id)!.failures).toBe(1);
    w.fake.write((s) => {
      s.fail = null;
      s.issues!.push(issue(2, { updatedAt: new Date(midnight + DAY + (9 * 60 + 5) * MINUTE).toISOString() }));
    });
    await w.tick(15 * MINUTE);
    expect(w.store.eventsOf(t.id).filter((e) => e.event.status === 'started').map((e) => e.event.key)).toEqual(['#2']);
  });

  it('skips what came in outside Triggers settings\' active hours too, for a trigger set to skip', async () => {
    const w = world();
    w.automation.saveTriggerSettings({ activeHours: allDay(w, 0) });
    const t = w.save({ ...issues, afterPause: 'skip' });
    await w.watcher.check();
    await w.tick(DAY);
    w.fake.write((s) => s.issues!.push(issue(1, { updatedAt: new Date(w.now()).toISOString() })));
    await w.tick(6 * DAY);
    w.fake.write((s) => s.issues!.push(issue(2, { updatedAt: new Date(w.now()).toISOString() })));
    await w.tick();
    expect(w.store.eventsOf(t.id).filter((e) => e.event.status === 'started').map((e) => e.event.key)).toEqual(['#2']);
  });
});

describe('held back by a limit over all triggers', () => {
  const issues = { source: { kind: 'issues' as const, label: 'seshboard' } };

  it('never skips what only a limit over all triggers holds back, says why it waits, and leaves what doesn\'t fit in the list for later', async () => {
    const w = world();
    w.automation.saveTriggerSettings({ maxAtOnce: 1 });
    const t = w.save({ ...issues, maxAtOnce: 3, maxWaiting: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1), issue(2), issue(3), issue(4)));
    await w.tick();
    expect(w.store.events().map((e) => [e.key, e.status, e.reason])).toEqual([
      ['#1', 'started', null],
      ['#2', 'waiting', 'waits: 1 at once across all triggers'],
    ]);
    expect(Object.keys(w.store.seen(t.id)).sort()).toEqual(['#1', '#2']);
    w.sessions.set('session-1', null);
    await w.tick();
    expect(w.store.events().map((e) => [e.key, e.status, e.reason])).toEqual([
      ['#1', 'started', null],
      ['#2', 'started', null],
      ['#3', 'waiting', 'waits: 1 at once across all triggers'],
    ]);
    // The cap goes: the reason goes with it.
    w.automation.saveTriggerSettings({ maxAtOnce: null });
    w.sessions.set('session-2', null);
    w.sessions.set('session-3', 'working');
    await w.tick(MINUTE);
    expect(w.store.events().find((e) => e.key === '#3')).toMatchObject({ status: 'started', reason: null });
  });

  it('counts an item held in the queue since an earlier day on the day it starts, not again today', async () => {
    const w = world();
    w.automation.saveTriggerSettings({ maxStartsPerDay: 1 });
    w.save(issues);
    await w.watcher.check();
    w.holds.next = { reason: 'at the focus limit', detail: '' };
    w.fake.write((s) => s.issues!.push(issue(1)));
    await w.tick();
    expect(w.queued).toHaveLength(1);
    w.holds.next = null;
    w.fake.write((s) => s.issues!.push(issue(2)));
    await w.tick(24 * 60 * MINUTE);
    expect(w.started.map((s) => s.title)).toEqual(['#2 Issue 2']);
  });
});

describe('switches reach the windows and the queue', () => {
  const issues = { source: { kind: 'issues' as const, label: 'seshboard' } };

  it('tells the windows when a time off ends by itself', async () => {
    const w = world();
    // Not due in the pass that ends it: only the switch going on can tell the windows.
    w.save({ ...issues, intervalMinutes: 60 });
    await w.watcher.check();
    w.watcher.setSwitch({ kind: 'project', root: w.dir }, false, w.now() + 10 * MINUTE);
    const before = w.changes.n;
    await w.tick(11 * MINUTE);
    expect(w.automation.projectSwitches()).toEqual([]);
    expect(w.changes.n).toBeGreaterThan(before);
  });

  it('holds a trigger\'s queued item while its triggers are off, outside active hours or above the usage guard', async () => {
    const w = world();
    w.save(issues);
    await w.watcher.check();
    w.holds.next = { reason: 'at the focus limit', detail: '' };
    w.fake.write((s) => s.issues!.push(issue(1)));
    await w.tick();
    expect(w.watcher.queuedHeld('item-1')).toBe(false);
    w.watcher.setSwitch({ kind: 'project', root: w.dir }, false);
    expect(w.watcher.queuedHeld('item-1')).toBe(true);
    w.watcher.setSwitch({ kind: 'project', root: w.dir }, true, null, 'start');
    w.automation.saveTriggerSettings({ activeHours: { days: [(new Date(w.now()).getDay() + 1) % 7], from: '00:00', to: '00:00' } });
    expect(w.watcher.queuedHeld('item-1')).toBe(true);
    w.automation.saveTriggerSettings({ activeHours: null, usageGuardPercent: 80 });
    w.usage.above = 'its weekly limit is at 85%';
    w.fake.write((s) => s.issues!.push(issue(2)));
    await w.tick();
    expect(w.watcher.queuedHeld('item-1')).toBe(true);
    w.usage.above = null;
    await w.tick();
    expect(w.watcher.queuedHeld('item-1')).toBe(false);
    expect(w.watcher.queuedHeld('not-a-trigger-item')).toBe(false);
  });

  it('asks the usage guard again for a held item, and holds it until the guard first answers', async () => {
    const w = world();
    // One at a time, and its item is held in the queue: the passes have no slot to give, so they never ask the guard.
    w.save({ ...issues, maxAtOnce: 1 });
    await w.watcher.check();
    w.holds.next = { reason: 'at the focus limit', detail: '' };
    w.fake.write((s) => s.issues!.push(issue(1)));
    await w.tick();
    // The guard goes on (as after a restart, nothing is known yet): held until it answers, then by what it says.
    w.automation.saveTriggerSettings({ usageGuardPercent: 80 });
    w.usage.above = 'its weekly limit is at 85%';
    expect(w.watcher.queuedHeld('item-1')).toBe(true);
    await vi.waitFor(() => expect(w.usage.asked).toBe(1));
    // Below it now; a minute on, the next look asks again and lets it start.
    w.usage.above = null;
    expect(w.watcher.queuedHeld('item-1')).toBe(true);
    expect(w.usage.asked).toBe(1);
    await w.tick(MINUTE);
    expect(w.usage.asked).toBe(1);
    w.watcher.queuedHeld('item-1');
    await vi.waitFor(() => expect(w.watcher.queuedHeld('item-1')).toBe(false));
    expect(w.usage.asked).toBe(2);
  });
});

describe('watch only', () => {
  const watched = { source: { kind: 'issues' as const, label: 'seshboard' }, stateLabels: { on: true }, assignOnPickUp: true, watchOnly: true };

  it('records what it would start and starts, queues, labels and counts nothing', async () => {
    const w = world();
    // Limits that would hold or skip a real start: a watch-only match is recorded past all of them, and asks none.
    w.automation.saveTriggerSettings({ maxAtOnce: 1, maxStartsPerDay: 1, usageGuardPercent: 50 });
    const t = w.save(watched);
    expect(t.watchOnly).toBe(true);
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(7, { title: 'Fix login' }), issue(8)));
    w.fake.clearCalls();
    await w.tick();
    expect(w.started).toEqual([]);
    expect(w.queued).toEqual([]);
    expect(w.notices).toEqual([]);
    expect(w.usage.asked).toBe(0);
    expect(w.store.events().map((e) => [e.key, e.status, e.title])).toEqual([
      ['#7', 'watched', 'Fix login'],
      ['#8', 'watched', 'Issue 8'],
    ]);
    // No gh writes: no labels made or changed, no one assigned.
    expect(w.fake.calls().filter((c) => c.includes('edit') || c[0] === 'label')).toEqual([]);
    // Recorded once: the next check has them as seen.
    await w.tick();
    expect(w.store.events()).toHaveLength(2);
    expect(w.store.startsSince(START)).toBe(0);
  });

  it('starts only what comes in after it is switched to normal', async () => {
    const w = world();
    const t = w.save(watched);
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(7)));
    await w.tick();
    expect(w.store.events().map((e) => e.status)).toEqual(['watched']);
    const { createdAt: _c, updatedAt: _u, watchOnly: _w, ...rest } = t;
    // A save without the field keeps it.
    expect(w.store.save(rest).watchOnly).toBe(true);
    expect(w.store.save({ ...rest, watchOnly: false }).watchOnly).toBe(false);
    await w.tick();
    expect(w.started).toEqual([]);
    w.fake.write((s) => s.issues!.push(issue(9)));
    await w.tick();
    expect(w.started.map((s) => s.title)).toEqual(['#9 Issue 9']);
    // Not in a version: a restore or an Undo never turns a dry run into real starts.
    expect(w.store.history(t.id).every((v) => !('watchOnly' in v.trigger))).toBe(true);
  });

  it('never starts what it queued before, also after more matches than it keeps', async () => {
    const w = world();
    const t = w.save({ source: { kind: 'issues', label: 'seshboard' } });
    await w.watcher.check();
    w.holds.next = { reason: 'at the focus limit', detail: '' };
    w.fake.write((s) => s.issues!.push(issue(1)));
    await w.tick();
    expect(w.store.events().map((e) => e.status)).toEqual(['queued']);
    w.holds.next = null;
    w.store.save({ ...t, watchOnly: true });
    w.fake.write((s) => s.issues!.push(...Array.from({ length: 60 }, (_, i) => issue(100 + i))));
    await w.tick();
    expect(w.store.events().filter((e) => e.status === 'watched')).toHaveLength(20);
    expect(w.store.eventOfItem('item-1')?.event.status).toBe('queued');
    expect(w.watcher.queuedHeld('item-1')).toBe(true);
    expect(w.started).toEqual([]);
  });

  it('stops a start that was on its way when Watch only is saved', async () => {
    const w = world();
    const t = w.save({ source: { kind: 'issues', label: 'seshboard' } });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1)));
    // Saved while the start reads the issue for its context.
    w.hooks.gh = (args) => {
      if (args[0] === 'issue' && args[1] === 'view' && !w.store.get(t.id)!.watchOnly) w.store.save({ ...t, watchOnly: true });
    };
    await w.tick();
    expect(w.started).toEqual([]);
    expect(w.store.events().map((e) => e.status)).toEqual(['waiting']);
  });

  it('keeps a CI failure that waited from before when a newer one comes in while it watches', async () => {
    const run = (id: number, sha: string, workflowName = 'CI') => ({ databaseId: id, number: id, conclusion: 'failure', workflowName, headSha: sha, headBranch: 'main', createdAt: new Date(START + id * 1000).toISOString(), displayTitle: `Run ${id}` });
    const w = world({ defaultBranch: 'main' });
    const t = w.save({ source: { kind: 'ci' }, maxAtOnce: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.runs!.push(run(1, 'a1'), run(2, 'b2', 'Lint')));
    await w.tick();
    expect(w.store.events().map((e) => e.status).sort()).toEqual(['started', 'waiting']);
    w.store.save({ ...t, watchOnly: true });
    w.fake.write((s) => s.runs!.push(run(3, 'c3', 'Lint')));
    await w.tick();
    expect(w.store.events().map((e) => e.status).sort()).toEqual(['started', 'waiting', 'watched']);
  });

  it('leaves what waited from before alone while it watches', async () => {
    const w = world();
    const t = w.save({ source: { kind: 'issues', label: 'seshboard' }, maxAtOnce: 1 });
    await w.watcher.check();
    w.fake.write((s) => s.issues!.push(issue(1), issue(2)));
    await w.tick();
    expect(w.store.events().map((e) => e.status).sort()).toEqual(['started', 'waiting']);
    w.store.save({ ...t, watchOnly: true });
    w.sessions.set('session-1', null);
    await w.tick();
    expect(w.started).toHaveLength(1);
    expect(w.store.events().map((e) => e.status).sort()).toEqual(['started', 'waiting']);
  });
});

describe('a trigger whose profile is not on this computer', () => {
  it('is not checked, starts nothing and holds its queued item, and finds what came in once the profile is there', async () => {
    const w = world();
    w.fake.write((s) => void (s.issues = []));
    const trigger = w.save({ source: { kind: 'issues', label: 'seshboard' } });
    await w.tick();
    w.blocked.why = 'Uses the profile Work, which isn’t matched on this computer';
    w.fake.write((s) => void (s.issues = [issue(1)]));
    w.fake.clearCalls();
    await w.tick();
    expect(w.fake.calls()).toEqual([]);
    expect(w.started).toEqual([]);
    expect(w.store.eventsOf(trigger.id)).toEqual([]);
    w.blocked.why = null;
    await w.tick();
    expect(w.started.map((s) => s.title)).toHaveLength(1);
    // Queued at a limit, then the profile goes: the queue keeps it.
    w.holds.next = { reason: 'at the focus limit', detail: 'x' };
    w.fake.write((s) => void (s.issues = [issue(1), issue(2)]));
    w.sessions.set('session-1', null);
    await w.tick();
    expect(w.queued).toHaveLength(1);
    expect(w.watcher.queuedHeld('item-1')).toBe(false);
    w.blocked.why = 'gone';
    expect(w.watcher.queuedHeld('item-1')).toBe(true);
  });
});
