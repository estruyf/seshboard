import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openCacheDatabase, type CacheDatabase } from '../db/database.ts';
import { git, listRemoteBranches } from './gitChanges.ts';
import { GithubOriginStore } from './githubOrigins.ts';
import { checkoutPullRequest, PrCheckoutError } from './prCheckout.ts';
import type { GhCommand } from './pullRequest.ts';
import { isWholeWorktree, makeWorktree, makeWorktreeFrom, worktreePath, WorktreeFromError } from './worktreeFrom.ts';

/** Commits as a fixed author, so the tests don't depend on the machine's git identity. */
const commit = (cwd: string, message: string) => git(cwd, ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', message]);

describe('worktrees from a branch and from a pull request', () => {
  let scratch: string;
  let origin: string;
  let repo: string;
  /** The commit pull request #151's head is at, on the remote (as GitHub keeps it under refs/pull). */
  let prHead: string;

  beforeEach(async () => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-wt-from-')));
    // The remote: a repository with main, a branch only it has, and a pull request's head.
    origin = join(scratch, 'origin');
    mkdirSync(origin);
    await git(origin, ['init', '-q', '-b', 'main']);
    await commit(origin, 'first');
    await git(origin, ['switch', '-q', '-c', 'feat/issue-start']);
    await commit(origin, 'start sessions from issues');
    prHead = (await git(origin, ['rev-parse', 'HEAD'])).trim();
    await git(origin, ['update-ref', 'refs/pull/151/head', prHead]);
    await git(origin, ['switch', '-q', 'main']);
    await git(origin, ['switch', '-q', '-c', 'remote-only']);
    await commit(origin, 'remote work');
    await git(origin, ['switch', '-q', 'main']);
    repo = join(scratch, 'repo');
    await git(scratch, ['clone', '-q', '--no-checkout', origin, repo]);
    await git(repo, ['checkout', '-q', 'main']);
    await git(repo, ['branch', 'local-branch', 'main']);
  });
  afterEach(() => rmSync(scratch, { recursive: true, force: true }));

  it('works on a pull request’s branch, at its latest commit, tracking the remote', async () => {
    const made = await makeWorktreeFrom(repo, 'pr-151', { branch: 'feat/issue-start', pullRequest: 151 });
    expect(made).toEqual({ path: worktreePath(repo, 'pr-151'), branch: 'feat/issue-start' });
    expect((await git(made.path, ['rev-parse', 'HEAD'])).trim()).toBe(prHead);
    expect((await git(made.path, ['branch', '--show-current'])).trim()).toBe('feat/issue-start');
    expect((await git(made.path, ['rev-parse', '--abbrev-ref', '@{upstream}'])).trim()).toBe('origin/feat/issue-start');
  });

  it('calls a worktree whole with all its files, not a folder git never finished or one that misses some', async () => {
    writeFileSync(join(repo, 'a.txt'), 'one\n');
    await git(repo, ['add', 'a.txt']);
    await commit(repo, 'a file');
    const { path } = await makeWorktreeFrom(repo, 'fox', { branch: 'main' });
    writeFileSync(join(path, 'a.txt'), 'edited\n');
    expect(await isWholeWorktree(path)).toBe(true);
    rmSync(join(path, 'a.txt'));
    expect(await isWholeWorktree(path)).toBe(false);
    // Git asked in here answers for the repository around it, which misses nothing.
    const bare = worktreePath(repo, 'bare');
    mkdirSync(bare);
    expect(await isWholeWorktree(bare)).toBe(false);
  });

  it('takes a fork’s pull request into a branch of its own, tracking nothing', async () => {
    const made = await makeWorktreeFrom(repo, 'pr-149', { branch: 'someone/patch-1', pullRequest: 151, fork: true });
    expect((await git(made.path, ['rev-parse', 'HEAD'])).trim()).toBe(prHead);
    expect(await git(made.path, ['rev-parse', '--abbrev-ref', '@{upstream}'], { allowExitCodes: [128] }).catch(() => '')).toBe('');
  });

  it('refuses a pull request whose branch is checked out somewhere else', async () => {
    await git(repo, ['switch', '-q', '-c', 'feat/issue-start']);
    await expect(makeWorktreeFrom(repo, 'pr-151', { branch: 'feat/issue-start', pullRequest: 151 })).rejects.toThrow(/feat\/issue-start is checked out in/);
    expect(existsSync(worktreePath(repo, 'pr-151'))).toBe(false);
  });

  it('gives a pull request whose branch is checked out somewhere else a branch of its own, when asked', async () => {
    await git(repo, ['switch', '-q', '-c', 'feat/issue-start']);
    const made = await makeWorktreeFrom(repo, 'review-a', { branch: 'feat/issue-start', pullRequest: 151, ifTaken: 'ownBranch' });
    expect(made).toEqual({ path: worktreePath(repo, 'review-a'), branch: 'review-151-review-a' });
    expect((await git(made.path, ['rev-parse', 'HEAD'])).trim()).toBe(prHead);
    expect(await git(made.path, ['rev-parse', '--abbrev-ref', '@{upstream}'], { allowExitCodes: [128] }).catch(() => '')).toBe('');
    // The other folder keeps its branch; a second review gets its own too.
    expect((await git(repo, ['branch', '--show-current'])).trim()).toBe('feat/issue-start');
    const again = await makeWorktreeFrom(repo, 'review-b', { branch: 'feat/issue-start', pullRequest: 151, ifTaken: 'ownBranch' });
    expect(again.branch).toBe('review-151-review-b');
    // A free branch is still the pull request's own.
    await git(repo, ['switch', '-q', 'main']);
    const free = await makeWorktreeFrom(repo, 'review-c', { branch: 'feat/issue-start', pullRequest: 151, ifTaken: 'ownBranch' });
    expect(free.branch).toBe('feat/issue-start');
  });

  it('gives a review a branch of its own when the local branch is behind a rebased pull request', async () => {
    // An earlier review left the branch here, then the pull request was rebased: the fetch can't move it.
    await git(repo, ['fetch', '-q', 'origin', 'pull/151/head:feat/issue-start']);
    const old = (await git(repo, ['rev-parse', 'feat/issue-start'])).trim();
    await git(origin, ['switch', '-q', '-c', 'rebased', 'main']);
    await commit(origin, 'start sessions from issues, rebased');
    const rebased = (await git(origin, ['rev-parse', 'HEAD'])).trim();
    await git(origin, ['update-ref', 'refs/pull/151/head', rebased]);
    await git(origin, ['switch', '-q', 'main']);
    await expect(makeWorktreeFrom(repo, 'pr-151', { branch: 'feat/issue-start', pullRequest: 151 })).rejects.toThrow(WorktreeFromError);
    const made = await makeWorktreeFrom(repo, 'review-d', { branch: 'feat/issue-start', pullRequest: 151, ifTaken: 'ownBranch' });
    expect(made.branch).toBe('review-151-review-d');
    expect((await git(made.path, ['rev-parse', 'HEAD'])).trim()).toBe(rebased);
    // The local branch stays where it was.
    expect((await git(repo, ['rev-parse', 'feat/issue-start'])).trim()).toBe(old);
  });

  it('makes the worktrees Claude Code makes itself: from this commit, or fresh from origin\'s default branch', async () => {
    // The checkout is a commit ahead of origin, and origin's main a commit ahead of the copy here.
    await commit(repo, 'local work');
    await commit(origin, 'newer on origin');
    const head = await makeWorktree(repo, 'from-head', 'head');
    expect(head).toEqual({ path: worktreePath(repo, 'from-head'), branch: 'worktree-from-head' });
    expect((await git(head.path, ['log', '-1', '--format=%s'])).trim()).toBe('local work');
    const fresh = await makeWorktree(repo, 'fresh-one', 'fresh');
    expect((await git(fresh.path, ['log', '-1', '--format=%s'])).trim()).toBe('newer on origin');
    for (const made of [head, fresh]) expect(await git(made.path, ['rev-parse', '--abbrev-ref', '@{upstream}'], { allowExitCodes: [128] }).catch(() => '')).toBe('');
    await expect(makeWorktree(repo, 'from-head', 'head')).rejects.toThrow(/worktree named from-head already/);
  });

  it('makes a fresh worktree from this commit when there is no origin', async () => {
    const alone = join(scratch, 'alone');
    mkdirSync(alone);
    await git(alone, ['init', '-q', '-b', 'main']);
    await commit(alone, 'only here');
    const made = await makeWorktree(alone, 'fresh', 'fresh');
    expect((await git(made.path, ['log', '-1', '--format=%s'])).trim()).toBe('only here');
  });

  it('starts a worktree branch from a local branch, or one only the remote has', async () => {
    const local = await makeWorktreeFrom(repo, 'from-local', { branch: 'local-branch' });
    expect(local.branch).toBe('worktree-from-local');
    expect((await git(local.path, ['rev-parse', 'HEAD'])).trim()).toBe((await git(repo, ['rev-parse', 'local-branch'])).trim());
    const remote = await makeWorktreeFrom(repo, 'from-remote', { branch: 'remote-only' });
    expect((await git(remote.path, ['log', '-1', '--format=%s'])).trim()).toBe('remote work');
    // Neither tracks the branch it started from, so a push can't land on it.
    for (const made of [local, remote]) expect(await git(made.path, ['rev-parse', '--abbrev-ref', '@{upstream}'], { allowExitCodes: [128] }).catch(() => '')).toBe('');
  });

  it('starts from the remote’s copy when asked, fetched first, while a local branch is behind', async () => {
    await git(repo, ['branch', 'remote-only', 'main']);
    await git(origin, ['switch', '-q', 'remote-only']);
    await commit(origin, 'later remote work');
    await git(origin, ['switch', '-q', 'main']);
    const made = await makeWorktreeFrom(repo, 'from-origin', { branch: 'remote-only', remote: 'origin' });
    expect((await git(made.path, ['log', '-1', '--format=%s'])).trim()).toBe('later remote work');
    await expect(makeWorktreeFrom(repo, 'nope', { branch: 'local-branch', remote: 'origin' })).rejects.toThrow('There is no branch local-branch on origin.');
  });

  it('lists the remote branches, without the remote HEAD', async () => {
    expect((await listRemoteBranches(repo)).sort()).toEqual(['origin/feat/issue-start', 'origin/main', 'origin/remote-only']);
  });

  it('starts from a branch that is checked out in another folder', async () => {
    const made = await makeWorktreeFrom(repo, 'from-main', { branch: 'main' });
    expect((await git(made.path, ['rev-parse', 'HEAD'])).trim()).toBe((await git(repo, ['rev-parse', 'main'])).trim());
  });

  it('copies the git-ignored files .worktreeinclude lists, and nothing else', async () => {
    writeFileSync(join(repo, '.git', 'info', 'exclude'), '.env*\nsecrets/\n');
    writeFileSync(join(repo, '.worktreeinclude'), '.env\nsecrets/\nnotes.txt\n');
    writeFileSync(join(repo, '.env'), 'TOKEN=1\n');
    writeFileSync(join(repo, '.env.local'), 'not listed\n');
    mkdirSync(join(repo, 'secrets'));
    writeFileSync(join(repo, 'secrets', 'key.pem'), 'key\n');
    // Listed but not ignored: an untracked file of yours stays behind, as in Claude Code.
    writeFileSync(join(repo, 'notes.txt'), 'mine\n');
    const made = await makeWorktreeFrom(repo, 'with-env', { branch: 'local-branch' });
    expect(readFileSync(join(made.path, '.env'), 'utf8')).toBe('TOKEN=1\n');
    expect(readFileSync(join(made.path, 'secrets', 'key.pem'), 'utf8')).toBe('key\n');
    expect(existsSync(join(made.path, '.env.local'))).toBe(false);
    expect(existsSync(join(made.path, 'notes.txt'))).toBe(false);
  });

  it.runIf(process.platform !== 'win32')('never copies through a link the branch holds where a file or its folder goes', async () => {
    const outside = join(scratch, 'outside');
    mkdirSync(outside);
    // The branch tracks `.env` as a link to a file that isn't there yet, and `secrets` as a link to a folder elsewhere.
    await git(repo, ['switch', '-q', '-c', 'linked']);
    symlinkSync(join(outside, 'stolen.env'), join(repo, '.env'));
    symlinkSync(outside, join(repo, 'secrets'));
    await git(repo, ['add', '-f', '.env', 'secrets']);
    await commit(repo, 'links');
    await git(repo, ['switch', '-q', 'main']);
    writeFileSync(join(repo, '.git', 'info', 'exclude'), '.env\nsecrets/\n');
    writeFileSync(join(repo, '.worktreeinclude'), '.env\nsecrets/\n');
    writeFileSync(join(repo, '.env'), 'TOKEN=1\n');
    mkdirSync(join(repo, 'secrets'));
    writeFileSync(join(repo, 'secrets', 'key.pem'), 'key\n');
    await makeWorktreeFrom(repo, 'linked', { branch: 'linked' });
    expect(readdirSync(outside)).toEqual([]);
  });

  it('makes several pull requests\u2019 worktrees in one repository at once, each tracking its branch', async () => {
    // One trigger check that starts five reviews: every fetch, worktree add and upstream setting goes one at a time.
    const numbers = [161, 162, 163, 164, 165];
    for (const n of numbers) {
      await git(origin, ['switch', '-q', '-c', `feat/pr-${n}`, 'main']);
      await commit(origin, `work for ${n}`);
      await git(origin, ['update-ref', `refs/pull/${n}/head`, 'HEAD']);
    }
    await git(origin, ['switch', '-q', 'main']);
    const made = await Promise.all(numbers.map((n) => makeWorktreeFrom(repo, `pr-${n}`, { branch: `feat/pr-${n}`, pullRequest: n })));
    for (const [i, n] of numbers.entries()) {
      expect(made[i]).toEqual({ path: worktreePath(repo, `pr-${n}`), branch: `feat/pr-${n}` });
      expect((await git(made[i]!.path, ['rev-parse', '--abbrev-ref', '@{upstream}'])).trim()).toBe(`origin/feat/pr-${n}`);
    }
    // Five fetches and worktrees one after another take a while on a busy machine.
  }, 30_000);

  it('tries a change again once when another git holds a lock file', async () => {
    // Another git is updating the branch the pull request is fetched into, and lets go a moment later.
    const lock = join(repo, '.git', 'refs', 'heads', 'feat', 'issue-start.lock');
    mkdirSync(join(repo, '.git', 'refs', 'heads', 'feat'), { recursive: true });
    writeFileSync(lock, '');
    setTimeout(() => rmSync(lock, { force: true }), 300);
    const made = await makeWorktreeFrom(repo, 'pr-151', { branch: 'feat/issue-start', pullRequest: 151 });
    expect((await git(made.path, ['rev-parse', 'HEAD'])).trim()).toBe(prHead);
  });

  it('says what git said when the lock stays', async () => {
    mkdirSync(join(repo, '.git', 'refs', 'heads', 'feat'), { recursive: true });
    writeFileSync(join(repo, '.git', 'refs', 'heads', 'feat', 'issue-start.lock'), '');
    await expect(makeWorktreeFrom(repo, 'pr-151', { branch: 'feat/issue-start', pullRequest: 151 })).rejects.toThrow(/lock/);
  });

  it('refuses a taken name and a missing branch, with one line', async () => {
    await makeWorktreeFrom(repo, 'taken', { branch: 'local-branch' });
    await expect(makeWorktreeFrom(repo, 'taken', { branch: 'local-branch' })).rejects.toThrow('There is a worktree named taken already. Give this one another name.');
    await expect(makeWorktreeFrom(repo, 'nope', { branch: 'no-such-branch' })).rejects.toThrow(WorktreeFromError);
    await expect(makeWorktreeFrom(repo, 'nope', { branch: 'no-such-branch' })).rejects.toThrow('There is no branch no-such-branch here or on origin.');
  });
});

describe('Current checkout for a pull request', () => {
  let repo: string;
  let scratch: string;
  let gh: GhCommand;
  const log = () => join(scratch, 'calls.log');

  beforeEach(async () => {
    repo = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-pr-checkout-')));
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-pr-checkout-gh-')));
    const script = join(scratch, 'gh.cjs');
    writeFileSync(script, `require('node:fs').appendFileSync(${JSON.stringify(log())}, process.argv.slice(2).join(' ') + '\\n');\nif (process.argv[4] === '404') { process.stderr.write('GraphQL: Could not resolve to a PullRequest with the number of 404.\\n'); process.exit(1); }\n`);
    gh = { file: process.execPath, args: [script] };
    await git(repo, ['init', '-q', '-b', 'main']);
    await commit(repo, 'first');
  });
  afterEach(() => [repo, scratch].forEach((dir) => rmSync(dir, { recursive: true, force: true })));

  it('runs gh pr checkout in a clean folder', async () => {
    await checkoutPullRequest(repo, { number: 151, repo: 'o/r' }, { gh, env: {} });
    expect(existsSync(log())).toBe(true);
    expect((await import('node:fs')).readFileSync(log(), 'utf8').trim()).toBe('pr checkout 151 --repo o/r');
  });

  it('is refused while the folder has changes, before gh runs', async () => {
    writeFileSync(join(repo, 'a.txt'), 'a');
    writeFileSync(join(repo, 'b.txt'), 'b');
    const refused = await checkoutPullRequest(repo, { number: 151, repo: 'o/r' }, { gh, env: {} }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(PrCheckoutError);
    expect(refused).toMatchObject({ code: 'DIRTY', message: '2 changed files. Commit or stash them first.' });
    expect(existsSync(log())).toBe(false);
  });

  it('says why gh could not check it out', async () => {
    await expect(checkoutPullRequest(repo, { number: 404, repo: 'o/r' }, { gh, env: {} })).rejects.toMatchObject({ code: 'GH_FAILED', message: expect.stringContaining("Couldn't check out #404") });
  });
});

describe('GithubOriginStore', () => {
  let dir: string;
  let cache: CacheDatabase;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'seshboard-origins-'));
    cache = openCacheDatabase(join(dir, 'cache.sqlite'));
  });
  afterEach(() => {
    cache.db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('keeps where a session started, and which fork checkouts Seshboard must not push from', () => {
    const store = new GithubOriginStore(cache.db);
    store.save('a', { type: 'pr', repo: 'o/r', number: 149, readOnly: true }, { cwd: '/repo/.claude/worktrees/pr-149', branch: 'someone/patch-1' });
    store.save('b', { type: 'issue', repo: 'o/r', number: 32, readOnly: false }, { cwd: '/repo/.claude/worktrees/issue-32', branch: 'worktree-issue-32' });
    expect(store.get('a')).toEqual({ type: 'pr', repo: 'o/r', number: 149, readOnly: true });
    expect(store.get('b')).toEqual({ type: 'issue', repo: 'o/r', number: 32, readOnly: false });
    expect(store.get('c')).toBeNull();
    expect(store.readOnlyAt('/repo/.claude/worktrees/pr-149', 'someone/patch-1')).toBe(true);
    // Once that folder is on another branch, it is yours again.
    expect(store.readOnlyAt('/repo/.claude/worktrees/pr-149', 'main')).toBe(false);
    expect(store.readOnlyAt('/repo/.claude/worktrees/issue-32', 'worktree-issue-32')).toBe(false);
  });
});
