import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WorktreeCleanupRun, WorktreePullRequest } from '@seshboard/protocol';
import { openCacheDatabase, type CacheDatabase } from '../db/database.ts';
import { git } from '../git/gitChanges.ts';
import { worktreeAgain, makeWorktreeAgain, newestRecoveryRef } from '../git/worktreeFrom.ts';
import type { SessionActivity } from '../git/worktrees.ts';
import { NO_USE, type WorktreeUse } from './candidates.ts';
import { WorktreeCleanup, type CleanupDeps } from './cleanupRunner.ts';
import { CLEANUP_HISTORY, CleanupStore } from './cleanupStore.ts';
import { lostFiles } from './closerLook.ts';

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60_000;
/** Commits are from three weeks ago; the clock the clean-up sees is the real one unless a test moves it. */
const OLD = new Date(Date.now() - 21 * DAY);
const OLD_ENV = { GIT_AUTHOR_DATE: OLD.toISOString(), GIT_COMMITTER_DATE: OLD.toISOString() };

let dir: string;
let origin: string;
let repo: string;
let cache: CacheDatabase;
const run = (cwd: string, ...args: string[]) => git(cwd, args, { env: OLD_ENV });
const wt = (name: string, root = repo) => join(root, '.claude', 'worktrees', name);

async function cloneRepo(name: string): Promise<string> {
  const path = join(dir, name);
  await git(dir, ['clone', '-q', origin, path]);
  await run(path, 'config', 'user.email', 'test@example.com');
  await run(path, 'config', 'user.name', 'Test');
  return path;
}

async function commit(cwd: string, file: string, text: string) {
  writeFileSync(join(cwd, file), text);
  await run(cwd, 'add', file);
  await run(cwd, 'commit', '-qm', `change ${file}`);
}

/** Makes the folder itself look as old as its commits. */
const age = (path: string) => utimesSync(path, OLD, OLD);

/** A worktree as Claude Code makes one, with a commit of its own that landed on origin's main by a merge. */
async function merged(name: string, root = repo): Promise<string> {
  const path = wt(name, root);
  await run(root, 'worktree', 'add', '-q', '-b', `worktree-${name}`, path);
  await commit(path, `${name}.txt`, `${name}\n`);
  await run(root, 'merge', '-q', '--no-edit', `worktree-${name}`);
  await run(root, 'push', '-q', 'origin', 'main');
  age(path);
  return path;
}

/** One whose commits landed as one new commit (a squash merge): git doesn't see it as merged. */
async function squashed(name: string): Promise<{ path: string; head: string }> {
  const path = wt(name);
  await run(repo, 'worktree', 'add', '-q', '-b', `worktree-${name}`, path);
  await commit(path, `${name}-1.txt`, '1\n');
  await commit(path, `${name}-2.txt`, '2\n');
  await run(repo, 'merge', '-q', '--squash', `worktree-${name}`);
  await run(repo, 'commit', '-qm', `${name} (#12)`);
  await run(repo, 'push', '-q', 'origin', 'main');
  age(path);
  return { path, head: (await run(path, 'rev-parse', 'HEAD')).trim() };
}

interface World {
  cleanup: WorktreeCleanup;
  store: CleanupStore;
  finished: WorktreeCleanupRun[];
  log: string[];
  clock: { now: number };
  set(patch: Partial<CleanupDeps>): void;
}

function world(patch: Partial<CleanupDeps> = {}, at = Date.now()): World {
  const clock = { now: at };
  const store = new CleanupStore(cache.db, () => clock.now);
  const finished: WorktreeCleanupRun[] = [];
  const log: string[] = [];
  const deps: CleanupDeps = {
    store,
    projects: () => [{ root: repo, name: 'App', keep: false }],
    env: async () => ({}),
    pullRequests: async () => null,
    sessions: () => [],
    useOf: () => NO_USE,
    activity: () => [],
    size: async () => 1_000_000,
    removed: () => {},
    changed: () => {},
    finished: (r) => void finished.push(r),
    log: (_level, message) => void log.push(message),
    now: () => clock.now,
    lateDelayMs: 3 * MINUTE,
    ...patch,
  };
  const cleanup = new WorktreeCleanup(deps);
  return { cleanup, store, finished, log, clock, set: (change) => Object.assign(deps, change) };
}

const of = (r: { items: WorktreeCleanupRun['items'] }, name: string) => r.items.find((i) => i.name === name);
const branches = async (root = repo) => (await run(root, 'for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/switchboard')).split('\n').filter(Boolean);

beforeEach(async () => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'seshboard-cleanup-')));
  origin = join(dir, 'origin.git');
  await git(dir, ['init', '-q', '--bare', '-b', 'main', origin]);
  repo = await cloneRepo('repo');
  writeFileSync(join(repo, '.gitignore'), '.claude/\nnode_modules/\ndist/\n.env*\nlogs/\n');
  await run(repo, 'add', '.gitignore');
  await run(repo, 'commit', '-qm', 'ignore');
  await run(repo, 'push', '-q', '-u', 'origin', 'main');
  await run(repo, 'remote', 'set-head', 'origin', 'main');
  cache = openCacheDatabase(join(dir, 'data', 'cache.sqlite'));
}, 30_000);

afterEach(() => {
  try {
    cache.close();
  } catch {
    // A test closed it.
  }
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

describe('WorktreeCleanup', () => {
  it('previews without touching anything, then removes what is merged and keeps the rest with the reason', async () => {
    const gone = await merged('done');
    const dirty = await merged('dirty');
    writeFileSync(join(dirty, 'wip.txt'), 'wip\n');
    const fresh = wt('fresh');
    await run(repo, 'worktree', 'add', '-q', '-b', 'worktree-fresh', fresh);
    const own = wt('own');
    await run(repo, 'worktree', 'add', '-q', '-b', 'worktree-own', own);
    await commit(own, 'own.txt', 'own\n');
    age(own);
    const { cleanup, finished } = world();

    const preview = await cleanup.preview();
    expect(preview.items.map((i) => [i.name, i.result, i.code]).sort()).toEqual([
      ['dirty', 'skipped', 'UNCOMMITTED'],
      ['done', 'would', null],
      ['fresh', 'skipped', 'ACTIVE'],
      ['own', 'skipped', 'NOT_MERGED'],
    ]);
    expect(existsSync(gone)).toBe(true);

    const done = await cleanup.runNow();
    expect(done).toMatchObject({ how: 'hand', removed: 1, freedBytes: 1_000_000, interrupted: false });
    expect(of(done, 'done')).toMatchObject({ result: 'removed', project: 'App', branch: 'worktree-done', branchDeleted: false, recoveryRef: null, bytes: 1_000_000 });
    expect(existsSync(gone)).toBe(false);
    for (const path of [dirty, fresh, own, repo]) expect(existsSync(path)).toBe(true);
    // The branch stays unless you ask for it to go.
    expect(await branches()).toContain('refs/heads/worktree-done');
    expect(finished).toHaveLength(1);
    expect(new CleanupStore(cache.db).runs()[0]).toEqual(done);
  }, 60_000);

  it('deletes merged branches when asked, each with a recovery ref the worktree can be made again from', async () => {
    const path = await merged('done');
    const head = (await run(path, 'rev-parse', 'HEAD')).trim();
    const { cleanup } = world();
    cleanup.save({ deleteBranches: true });
    const item = of(await cleanup.runNow(), 'done')!;
    expect(item).toMatchObject({ result: 'removed', branchDeleted: true });
    expect(await branches()).not.toContain('refs/heads/worktree-done');
    expect((await run(repo, 'rev-parse', item.recoveryRef!)).trim()).toBe(head);

    const again = await worktreeAgain(repo, path, ['worktree-done']);
    expect(again).toEqual({ path, branch: 'worktree-done', from: 'recoveryRef', ref: item.recoveryRef });
    await makeWorktreeAgain(repo, again!);
    expect((await run(path, 'rev-parse', 'HEAD')).trim()).toBe(head);
    expect((await run(path, 'branch', '--show-current')).trim()).toBe('worktree-done');
    // It is there now: nothing to make again.
    expect(await worktreeAgain(repo, path, ['worktree-done'])).toBeNull();
  }, 60_000);

  it('takes a squash merge from its pull request, not from git alone', async () => {
    const { path, head } = await squashed('squash');
    const pr = (headOid: string): Map<string, WorktreePullRequest> => new Map([['worktree-squash', { number: 12, state: 'merged', url: 'https://github.com/o/r/pull/12', mergedAt: OLD.getTime(), headOid }]]);
    const w = world();
    // gh is missing or signed out: only what git knows, and git sees commits of its own.
    expect(of(await w.cleanup.runNow(), 'squash')).toMatchObject({ result: 'skipped', code: 'NOT_MERGED' });
    // A commit made after the merge, or another branch that had this name: not what was merged.
    w.set({ pullRequests: async () => pr((await run(repo, 'rev-parse', `${head}^`)).trim()) });
    expect(of(await w.cleanup.runNow(), 'squash')).toMatchObject({ result: 'skipped', code: 'NOT_IN_PR' });
    w.set({ pullRequests: async () => pr('f'.repeat(40)) });
    expect(of(await w.cleanup.runNow(), 'squash')).toMatchObject({ result: 'skipped', code: 'NOT_IN_PR' });
    expect(existsSync(path)).toBe(true);
    w.set({ pullRequests: async () => pr(head) });
    expect(of(await w.cleanup.runNow(), 'squash')).toMatchObject({ result: 'removed' });
    expect(existsSync(path)).toBe(false);
  }, 60_000);

  it('goes on with what git knows when gh breaks', async () => {
    await merged('done');
    const { cleanup } = world({ pullRequests: () => Promise.reject(new Error('gh: not signed in')) });
    expect(of(await cleanup.runNow(), 'done')).toMatchObject({ result: 'removed' });
  }, 60_000);

  it('keeps a worktree whose ignored files would be lost, and names the file', async () => {
    writeFileSync(join(repo, '.env'), 'A=1\n');
    const same = await merged('same');
    writeFileSync(join(same, '.env'), 'A=1\n');
    mkdirSync(join(same, 'node_modules', 'x'), { recursive: true });
    writeFileSync(join(same, 'node_modules', 'x', 'i.js'), 'x');
    age(same);
    const changed = await merged('changed');
    writeFileSync(join(changed, '.env'), 'A=2\n');
    age(changed);
    const logs = await merged('logs');
    mkdirSync(join(logs, 'logs'));
    writeFileSync(join(logs, 'logs', 'today.log'), 'only here\n');
    age(logs);
    const { cleanup } = world();
    const done = await cleanup.runNow();
    expect(of(done, 'same')).toMatchObject({ result: 'removed' });
    expect(of(done, 'changed')).toMatchObject({ result: 'skipped', code: 'IGNORED_FILES', reason: '.env would be lost (git ignores it)' });
    expect(of(done, 'logs')).toMatchObject({ code: 'IGNORED_FILES', reason: 'logs/today.log would be lost (git ignores it)' });
    expect(readFileSync(join(changed, '.env'), 'utf8')).toBe('A=2\n');
  }, 60_000);

  it('judges each worktree again when it is its turn', async () => {
    const path = await merged('a');
    const other = await merged('b');
    // Between the look and the removal (the size is measured then) something starts to use it.
    let use: WorktreeUse = NO_USE;
    let activity: SessionActivity[] = [];
    const w = world({ useOf: () => use, activity: () => activity });
    w.set({ size: async () => ((use = { ...NO_USE, pinned: true }), 1) });
    expect((await w.cleanup.runNow()).items.map((i) => i.code)).toEqual(['PINNED', 'PINNED']);
    // A session opened there: one that is only open keeps it too, and is never stopped for it.
    use = NO_USE;
    w.set({ size: async () => ((activity = [{ sessionId: 's', cwd: path, busy: false, hosted: true }]), 1) });
    const second = await w.cleanup.runNow();
    expect(of(second, 'a')).toMatchObject({ result: 'skipped', code: 'SESSION_OPEN' });
    expect(of(second, 'b')).toMatchObject({ result: 'removed' });
    expect([existsSync(path), existsSync(other)]).toEqual([true, false]);
    // A commit or an edit made meanwhile.
    activity = [];
    w.set({ size: async () => (await commit(path, 'late.txt', 'late\n'), 1) });
    expect(of(await w.cleanup.runNow(), 'a')).toMatchObject({ result: 'skipped', code: 'CHANGED' });
    expect(existsSync(join(path, 'late.txt'))).toBe(true);
  }, 60_000);

  it('never touches the main checkout, a locked worktree or one outside .claude/worktrees', async () => {
    const locked = await merged('locked');
    await run(repo, 'worktree', 'lock', locked);
    const outside = join(dir, 'side');
    await run(repo, 'worktree', 'add', '-q', '-b', 'side', outside);
    age(outside);
    const { cleanup } = world({}, Date.now() + 60 * DAY);
    const done = await cleanup.runNow();
    expect(done.removed).toBe(0);
    expect(of(done, 'locked')).toMatchObject({ code: 'LOCKED' });
    expect(of(done, 'side')).toMatchObject({ code: 'OUTSIDE' });
    for (const path of [repo, locked, outside]) expect(existsSync(path)).toBe(true);
  }, 60_000);

  it('skips a project that is turned off or whose fetch fails, and goes on with the next', async () => {
    const off = await merged('off');
    const second = await cloneRepo('second');
    const theirs = await merged('theirs', second);
    const broken = await cloneRepo('broken');
    const stuck = await merged('stuck', broken);
    await run(broken, 'remote', 'set-url', 'origin', join(dir, 'nowhere.git'));
    const { cleanup } = world({
      projects: () => [
        { root: repo, name: 'App', keep: true },
        { root: broken, name: 'Broken', keep: false },
        { root: second, name: 'Second', keep: false },
      ],
    });
    const done = await cleanup.runNow();
    expect(done.projects).toEqual([
      { root: repo, project: 'App', reason: 'Turned off for this project' },
      { root: broken, project: 'Broken', reason: expect.stringMatching(/^Couldn’t fetch: /) as string },
    ]);
    // Two clones of one repository: each has its own worktrees, and only its own.
    expect(done.items.map((i) => [i.project, i.name, i.result])).toEqual([['Second', 'theirs', 'removed']]);
    expect([existsSync(off), existsSync(stuck), existsSync(theirs)]).toEqual([true, true, false]);
  }, 60_000);

  it('looks once at a repository two projects share, and keeps it for both when one is turned off', async () => {
    await merged('done');
    mkdirSync(join(repo, 'packages', 'x'), { recursive: true });
    const w = world({ projects: () => [{ root: repo, name: 'App', keep: false }, { root: join(repo, 'packages', 'x'), name: 'X', keep: true }] });
    expect(await w.cleanup.preview()).toEqual({ items: [], projects: [{ root: repo, project: 'App', reason: 'Turned off for this project' }] });
    w.set({ projects: () => [{ root: repo, name: 'App', keep: false }, { root: join(repo, 'packages', 'x'), name: 'X', keep: false }] });
    expect((await w.cleanup.preview()).items).toHaveLength(1);
  }, 60_000);

  it('sees a merge that only origin has, since it fetches first', async () => {
    const path = wt('remote');
    await run(repo, 'worktree', 'add', '-q', '-b', 'worktree-remote', path);
    await commit(path, 'r.txt', 'r\n');
    await run(path, 'push', '-q', 'origin', 'worktree-remote');
    age(path);
    const other = await cloneRepo('other');
    await run(other, 'merge', '-q', '--no-edit', 'origin/worktree-remote');
    await run(other, 'push', '-q', 'origin', 'main');
    expect(of(await world().cleanup.runNow(), 'remote')).toMatchObject({ result: 'removed' });
  }, 60_000);
});

describe('when it runs', () => {
  /** Monday 2 November 2026, 08:00 local. */
  const MONDAY = new Date(2026, 10, 2, 8, 0).getTime();
  const NINE = new Date(2026, 10, 2, 9, 0).getTime();
  /** Waits until the run that `check` started is done. */
  const settled = async (w: World) => {
    while (w.cleanup.state().running) await new Promise((r) => setTimeout(r, 5));
  };
  const idle = (at = MONDAY) => world({ projects: () => [] }, at);

  it('is off until you turn it on', async () => {
    const w = idle();
    expect(w.cleanup.state()).toEqual({ settings: { enabled: false, repeat: 'weekly', day: 1, time: '09:00', afterDays: 14, deleteBranches: false }, next: null, running: false });
    expect(w.store.saved()).toBeNull();
    w.clock.now = NINE + 1;
    w.cleanup.check();
    expect(w.cleanup.nextDue()).toBeNull();
    expect(w.store.runs()).toEqual([]);
  });

  it('runs at its time, once', async () => {
    const w = idle();
    w.cleanup.save({ enabled: true });
    expect(w.cleanup.state().next).toEqual({ at: NINE, skipped: false });
    expect(w.cleanup.nextDue()).toBe(NINE);
    w.cleanup.check();
    expect(w.store.runs()).toEqual([]);
    w.clock.now = NINE + 500;
    w.cleanup.check();
    w.cleanup.check();
    await settled(w);
    w.cleanup.check();
    expect(w.store.runs().map((r) => r.how)).toEqual(['schedule']);
    expect(w.cleanup.state().next?.at).toBe(NINE + 7 * DAY);
  });

  it('waits while nothing may go by itself, also when sync turns it on again', async () => {
    const w = idle();
    let held = true;
    w.set({ held: () => held });
    w.cleanup.save({ enabled: true });
    w.clock.now = NINE + 500;
    w.cleanup.check();
    expect([w.store.runs(), w.cleanup.nextDue()]).toEqual([[], null]);
    held = false;
    w.cleanup.check();
    await settled(w);
    expect(w.store.runs()).toHaveLength(1);
  });

  it('turned on after its time, waits for the next one; another time counts from now too', () => {
    const w = idle(NINE + MINUTE);
    w.cleanup.save({ enabled: true });
    w.cleanup.check();
    expect(w.store.runs()).toEqual([]);
    w.cleanup.save({ repeat: 'daily', time: '08:30' });
    w.cleanup.check();
    expect(w.store.runs()).toEqual([]);
    expect(w.cleanup.state().next?.at).toBe(new Date(2026, 10, 3, 8, 30).getTime());
  });

  it('runs a missed run once, a few minutes after the start', async () => {
    idle().cleanup.save({ enabled: true });
    // Off for over two weeks: three runs came due.
    const back = NINE + 16 * DAY;
    const w = idle(back);
    w.cleanup.check();
    expect(w.store.runs()).toEqual([]);
    expect(w.cleanup.nextDue()).toBe(back + 3 * MINUTE);
    w.clock.now = back + 3 * MINUTE;
    w.cleanup.check();
    await settled(w);
    w.clock.now += 10 * MINUTE;
    w.cleanup.check();
    await settled(w);
    expect(w.store.runs().map((r) => r.how)).toEqual(['missed']);
  });

  it('skips the one run you skipped', async () => {
    const w = idle();
    w.cleanup.save({ enabled: true });
    expect(w.cleanup.skipNext(NINE + 1, true)).toBe(false);
    expect(w.cleanup.skipNext(NINE, true)).toBe(true);
    expect(w.cleanup.state().next).toEqual({ at: NINE, skipped: true });
    w.clock.now = NINE + 500;
    w.cleanup.check();
    expect(w.store.runs()).toEqual([]);
    expect(w.cleanup.state().next).toEqual({ at: NINE + 7 * DAY, skipped: false });
    w.clock.now = NINE + 7 * DAY;
    w.cleanup.check();
    await settled(w);
    expect(w.store.runs()).toHaveLength(1);
  });

  it('counts from the new time when the clock goes far back', () => {
    const w = idle();
    w.cleanup.save({ enabled: true });
    w.clock.now = MONDAY - 30 * DAY;
    w.cleanup.check();
    expect(w.store.checkedAt()).toBe(MONDAY - 30 * DAY);
  });

  it('says a run was cut short, and does the rest once at the next start', async () => {
    const first = await merged('first');
    const half = await merged('half');
    await merged('rest');
    const start = Date.now();
    const w = world({}, start);
    // Its own time stays days away: the clock below moves on from the real one, past Monday 09:00 on some runs.
    w.cleanup.save({ enabled: true, day: (new Date(start).getDay() + 3) % 7 });
    // As the history is when Seshboard quits while `half` is being removed: `first` went, `half`'s folder is still there.
    const row = w.store.start('schedule');
    const item = { root: repo, project: 'App', branch: null, code: null, reason: null, bytes: 10, branchDeleted: false, recoveryRef: null };
    await run(repo, 'worktree', 'remove', first);
    w.store.keep({ ...row, items: [{ ...item, path: first, name: 'first', result: 'removing' }, { ...item, path: half, name: 'half', result: 'removing' }] });
    w.cleanup.close();

    const next = world({}, start);
    const [cut] = next.store.runs();
    expect(cut).toMatchObject({ interrupted: true, removed: 1, freedBytes: 10 });
    expect(cut!.items.map((i) => [i.name, i.result, i.code])).toEqual([['first', 'removed', null], ['half', 'skipped', 'INTERRUPTED']]);
    next.cleanup.check();
    expect(next.store.runs()).toHaveLength(1);
    next.clock.now = start + 3 * MINUTE;
    next.cleanup.check();
    await settled(next);
    expect(next.store.runs()[0]).toMatchObject({ how: 'resumed', removed: 2 });
    expect(existsSync(half)).toBe(false);

    // Cut short again, it waits for its next time: a run that brings Seshboard down isn't tried at every start.
    next.store.start('resumed');
    const last = world({}, start + 10 * MINUTE);
    expect(last.store.unfinished()).toEqual([]);
    last.clock.now += 10 * MINUTE;
    last.cleanup.check();
    expect(last.store.runs()).toHaveLength(3);
  }, 60_000);

  it('stops before the next worktree when it is turned off or held, and when Seshboard quits', async () => {
    await merged('a');
    await merged('b');
    const w = world();
    w.cleanup.save({ enabled: true, repeat: 'daily', time: '00:00' });
    w.set({ size: async () => (w.cleanup.save({ enabled: false }), 1) });
    w.clock.now = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() + 1).getTime();
    w.cleanup.check();
    await settled(w);
    expect(w.store.runs()[0]).toMatchObject({ how: 'schedule', removed: 1, interrupted: false });

    // The cache turns out damaged at its first worktree: the other one stays.
    await merged('c');
    let held = false;
    const h = world({ held: () => held });
    h.cleanup.save({ enabled: true, repeat: 'daily', time: '00:00' });
    h.set({ size: async () => ((held = true), 1) });
    h.clock.now = w.clock.now + DAY;
    h.cleanup.check();
    await settled(h);
    expect(h.store.runs()[0]).toMatchObject({ how: 'schedule', removed: 1 });

    const q = world();
    q.set({ size: async () => (q.cleanup.close(), 1) });
    await q.cleanup.runNow();
    expect(q.store.unfinished()).toHaveLength(1);
  }, 60_000);

  it('keeps the last runs only', () => {
    const { store } = idle();
    for (let i = 0; i < CLEANUP_HISTORY + 5; i++) store.keep({ ...store.start('hand'), finishedAt: i });
    expect(store.runs()).toHaveLength(CLEANUP_HISTORY);
    expect(store.runs()[0]!.finishedAt).toBe(CLEANUP_HISTORY + 4);
  });
});

describe('lostFiles', () => {
  it('compares bytes, looks into ignored folders, and follows no link out', async () => {
    const path = await merged('w');
    writeFileSync(join(repo, '.env'), 'A=1\n');
    writeFileSync(join(path, '.env'), 'A=2\n');
    mkdirSync(join(path, 'dist'));
    writeFileSync(join(path, 'dist', 'app.js'), 'built');
    for (const root of [repo, path]) {
      mkdirSync(join(root, 'logs'));
      writeFileSync(join(root, 'logs', 'same.log'), 'x'.repeat(200_000));
    }
    expect(await lostFiles(path, repo)).toEqual({ files: ['.env'], total: 1 });
    writeFileSync(join(path, 'logs', 'same.log'), `${'x'.repeat(199_999)}y`);
    expect(await lostFiles(path, repo)).toEqual({ files: ['.env', 'logs/same.log'], total: 2 });
  }, 60_000);

  it.skipIf(process.platform === 'win32')('loses nothing with a link to the main checkout’s own file', async () => {
    const path = await merged('w');
    writeFileSync(join(repo, '.env'), 'A=1\n');
    symlinkSync(join(repo, '.env'), join(path, '.env'));
    writeFileSync(join(dir, 'elsewhere'), 'A=1\n');
    expect((await lostFiles(path, repo)).total).toBe(0);
    symlinkSync(join(dir, 'elsewhere'), join(path, '.env.local'));
    expect(await lostFiles(path, repo)).toEqual({ files: ['.env.local'], total: 1 });
  }, 60_000);
});

describe('making a removed worktree again', () => {
  it('uses its branch first, also when git still lists the deleted folder', async () => {
    const path = await merged('w');
    rmSync(path, { recursive: true, force: true });
    const again = await worktreeAgain(repo, path, ['nope', 'worktree-w']);
    expect(again).toEqual({ path, branch: 'worktree-w', from: 'branch', ref: 'worktree-w' });
    await makeWorktreeAgain(repo, again!);
    expect(existsSync(join(path, 'w.txt'))).toBe(true);
  }, 60_000);

  it('has nothing to offer when the branch is in use elsewhere, gone, or the folder was never a worktree here', async () => {
    const path = await merged('w');
    await run(repo, 'worktree', 'remove', path);
    await run(repo, 'worktree', 'add', '-q', wt('other'), 'worktree-w');
    expect(await worktreeAgain(repo, path, ['worktree-w'])).toBeNull();
    expect(await worktreeAgain(repo, path, ['gone'])).toBeNull();
    expect(await worktreeAgain(repo, join(dir, 'away', 'w'), ['worktree-w'])).toBeNull();
  }, 60_000);

  it('picks the newest recovery ref of that branch only', () => {
    const at = (name: string) => `refs/switchboard/removed/${name}`;
    expect(newestRecoveryRef([at('w-2026-12-01'), at('w-2026-12-03'), at('w-2026-12-03-2'), at('w-2026-12-03-10'), at('w-x-2026-12-09')], 'w')).toBe(at('w-2026-12-03-10'));
    expect(newestRecoveryRef([at('w-x-2026-12-09')], 'w')).toBeNull();
  });
});
