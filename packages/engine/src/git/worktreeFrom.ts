import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { isSameOrInside, joinPath, type WorktreeBranchBase, type WorktreeRequest } from '@seshboard/protocol';
import { git, GitError } from './gitChanges.ts';
import { firstUsefulLine } from './pullRequest.ts';
import { isGitLockError, withRepoLock } from './repoLock.ts';

/** git (or a check before it) refused to make the worktree: what to say, in one line. */
export class WorktreeFromError extends Error {}

/**
 * How long `git worktree add` may take. It checks out every file of the branch, which in a large repository with
 * other worktrees being made can take well past git's usual 20 seconds.
 */
export const WORKTREE_ADD_MS = 120_000;

/** How long to wait before trying a change again that met another git's lock file. */
export const LOCK_RETRY_MS = 1_000;

/**
 * What git said, in one line for the session and the trigger's event: that it ran out of time when it did (git itself
 * never prints that, and it goes first so a long reason can't cut it off), then its first useful line (an error, not a
 * hint).
 */
export function gitSaid(message: string): string {
  const stopped = message.split('\n').map((l) => l.trim()).find((l) => / took longer than | was stopped/.test(l));
  const first = firstUsefulLine(message);
  return [stopped ?? null, first && first !== stopped ? first : null].filter(Boolean).join(' ') || message.trim();
}

/**
 * Runs a git command that changes the repository at `root`: after the others queued for it (`withRepoLock`), and once
 * more after a moment when another git held a lock file. Refuses with WorktreeFromError, saying what git said.
 */
async function changeRepo(root: string, args: string[], options: { env: Record<string, string>; timeout: number }): Promise<string> {
  const once = () => withRepoLock(root, () => git(root, args, options));
  try {
    try {
      return await once();
    } catch (error) {
      if (!(error instanceof GitError) || !isGitLockError(error.message)) throw error;
      await new Promise((r) => setTimeout(r, LOCK_RETRY_MS));
      return await once();
    }
  } catch (error) {
    const message = error instanceof GitError ? error.message : String(error);
    throw new WorktreeFromError(gitSaid(message));
  }
}

/** Where a worktree named `name` goes: the place Claude Code's `--worktree` uses, so Seshboard treats it like one. */
export const worktreePath = (root: string, name: string) => joinPath(root, `.claude/worktrees/${name}`);

/** How a worktree is made: git's environment, and `fetchBranch` to fetch a remote's branch the shared way (`BaseFetches`). */
export interface WorktreeOptions {
  env?: Record<string, string>;
  fetchBranch?: (remote: string, branch: string) => Promise<void>;
}

/** The folder a branch is checked out in (the main checkout or another worktree), or null. */
async function checkedOutAt(root: string, branch: string): Promise<string | null> {
  const out = await git(root, ['worktree', 'list', '--porcelain']).catch(() => '');
  let path: string | null = null;
  for (const line of out.split('\n')) {
    if (line.startsWith('worktree ')) path = line.slice('worktree '.length);
    else if (line === `branch refs/heads/${branch}`) return path;
  }
  return null;
}

/**
 * Makes a worktree from a branch, the way Claude Code would make one (session linking's "start from its branch", New
 * session from a pull request, and Branch from with any other branch), in `<root>/.claude/worktrees/<name>`. Claude
 * Code's own worktree setting only knows origin's default branch and HEAD, so the engine runs `git worktree add`
 * itself and the session starts in the folder. Git-ignored files `.worktreeinclude` lists are copied in, as Claude
 * Code does.
 *
 * - A pull request (`pullRequest`): its latest commit is fetched into its branch first (`pull/<n>/head`, which works
 *   for forks too, without adding a remote), and the worktree works on that branch. One from this repository then
 *   tracks the branch on the remote, so a push updates the pull request.
 * - Any other branch: the worktree gets a branch of its own, `worktree-<name>`, started from it, that tracks nothing.
 *   With `remote`, or when only the remote has the branch, it starts from the remote's copy, fetched first.
 *
 * Refuses (WorktreeFromError, git's first useful line) when the folder is taken, the branch is checked out somewhere
 * else or its local copy can't move to the pull request's latest commit (unless `ifTaken` is `ownBranch`: a pull
 * request then gets `review-<n>-<name>`), or git says no. Nothing is pushed.
 */
export async function makeWorktreeFrom(root: string, name: string, base: WorktreeBranchBase & { fork?: boolean }, options: WorktreeOptions & { remote?: string } = {}): Promise<{ path: string; branch: string }> {
  const path = worktreePath(root, name);
  if (existsSync(path)) throw new WorktreeFromError(`There is a worktree named ${name} already. Give this one another name.`);
  const env = { ...options.env, GIT_TERMINAL_PROMPT: '0' };
  const remote = options.remote ?? 'origin';
  const run = (args: string[], timeout = 20_000) => changeRepo(root, args, { env, timeout });
  const exists = (ref: string) => git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { allowExitCodes: [1, 128] }).then((out) => out.trim() !== '', () => false);

  if (base.pullRequest) {
    // A branch of its own at the pull request's latest commit, made by the fetch, tracking nothing: the local branch
    // and any folder it is checked out in are left as they are.
    const ownBranch = async () => {
      const own = `review-${base.pullRequest}-${name}`;
      await run(['fetch', '--quiet', remote, `pull/${base.pullRequest}/head:refs/heads/${own}`], 120_000);
      await run(['worktree', 'add', '--quiet', path, own], WORKTREE_ADD_MS);
      await copyIncluded(root, path);
      return { path, branch: own };
    };
    const elsewhere = await checkedOutAt(root, base.branch);
    // Git checks a branch out in one folder at a time.
    if (elsewhere && base.ifTaken === 'ownBranch') return ownBranch();
    if (elsewhere) throw new WorktreeFromError(`${base.branch} is checked out in ${elsewhere}. Work on it there, or switch that folder to another branch first.`);
    const hadBranch = await exists(`refs/heads/${base.branch}`);
    try {
      // Without `+`: a local branch with commits the pull request doesn't have is never overwritten.
      await run(['fetch', '--quiet', remote, `pull/${base.pullRequest}/head:${base.branch}`], 120_000);
    } catch (error) {
      // The local branch is behind a rebased or force-pushed pull request (or has commits of its own), so git refuses
      // to move it: a review then works on a branch of its own, as when the branch is taken.
      if (hadBranch && base.ifTaken === 'ownBranch') return ownBranch();
      throw error;
    }
    await run(['worktree', 'add', '--quiet', path, base.branch], WORKTREE_ADD_MS);
    await finishWorktree(root, path, base, options);
    return { path, branch: base.branch };
  }

  let from = `refs/heads/${base.branch}`;
  if (base.remote || !(await exists(from))) {
    // The remote's copy, asked for or because only the remote has it: fetch it first. Offline, the copy here will do.
    const at = base.remote ?? remote;
    from = `refs/remotes/${at}/${base.branch}`;
    if (options.fetchBranch) await options.fetchBranch(at, base.branch).catch(() => {});
    else await run(['fetch', '--quiet', '--no-tags', at, `+refs/heads/${base.branch}:${from}`], 120_000).catch(() => '');
    if (!(await exists(from))) throw new WorktreeFromError(base.remote ? `There is no branch ${base.branch} on ${at}.` : `There is no branch ${base.branch} here or on ${at}.`);
  }
  const branch = `worktree-${name}`;
  // --no-track: a worktree started from origin/dev must never push to dev itself.
  await run(['worktree', 'add', '--quiet', '--no-track', '-b', branch, path, from], WORKTREE_ADD_MS);
  await copyIncluded(root, path);
  return { path, branch };
}

/** What a worktree gets once git has made it: the files `.worktreeinclude` lists and, for a pull request, its branch on the remote to track. */
export async function finishWorktree(root: string, path: string, base: WorktreeRequest['baseRef'], options: WorktreeOptions & { remote?: string } = {}): Promise<void> {
  await copyIncluded(root, path);
  if (typeof base !== 'object' || !base.pullRequest || base.fork) return;
  const env = { ...options.env, GIT_TERMINAL_PROMPT: '0' };
  const remote = options.remote ?? 'origin';
  // Track the branch on the remote, so pushing goes back to the pull request. A branch that isn't there is fine.
  const fetched = await changeRepo(root, ['fetch', '--quiet', remote, `refs/heads/${base.branch}:refs/remotes/${remote}/${base.branch}`], { env, timeout: 60_000 }).then(() => true, () => false);
  if (fetched) await changeRepo(root, ['branch', `--set-upstream-to=${remote}/${base.branch}`, base.branch], { env, timeout: 20_000 }).catch(() => '');
}

/**
 * Whether the worktree at `path` has all its files. A post-checkout hook that failed makes git report a failure for one
 * that does; a `git worktree add` that was stopped leaves some out.
 */
export async function isWholeWorktree(path: string): Promise<boolean> {
  // Without it, git would answer for the repository around the folder.
  if (!existsSync(join(path, '.git'))) return false;
  const status = await git(path, ['status', '--porcelain', '--untracked-files=no']).catch(() => null);
  return status !== null && !status.split('\n').some((line) => line.slice(0, 2).includes('D'));
}

/**
 * Makes a worktree the way Claude Code's `--worktree` does, for an agent without it (GitHub Copilot): `head` starts it
 * from the commit checked out now, `fresh` from origin's default branch (fetched first; this checkout's HEAD when there
 * is no origin, or it doesn't say which branch is its default). Same folder, branch (`worktree-<name>`, tracking
 * nothing) and copied files as `makeWorktreeFrom`.
 */
export async function makeWorktree(root: string, name: string, baseRef: 'fresh' | 'head', options: WorktreeOptions = {}): Promise<{ path: string; branch: string }> {
  if (baseRef === 'fresh') {
    // `origin/main`: what origin's HEAD points at, as the last fetch or clone recorded it.
    const head = (await git(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], { allowExitCodes: [1, 128] }).catch(() => '')).trim();
    const branch = head.startsWith('origin/') ? head.slice('origin/'.length) : '';
    if (branch) return makeWorktreeFrom(root, name, { branch, remote: 'origin' }, options);
  }
  const path = worktreePath(root, name);
  if (existsSync(path)) throw new WorktreeFromError(`There is a worktree named ${name} already. Give this one another name.`);
  const branch = `worktree-${name}`;
  await changeRepo(root, ['worktree', 'add', '--quiet', '--no-track', '-b', branch, path, 'HEAD'], { env: { ...options.env, GIT_TERMINAL_PROMPT: '0' }, timeout: WORKTREE_ADD_MS });
  await copyIncluded(root, path);
  return { path, branch };
}

/** How a removed worktree can be made again: its folder, its branch, and what still has the branch's commits. */
export interface WorktreeAgain {
  path: string;
  branch: string;
  from: 'branch' | 'recoveryRef';
  /** What it starts from: the branch, or the recovery ref a clean-up saved. */
  ref: string;
}

/** The newest recovery ref saved for `branch` (`saveRecoveryRef`): the latest day, then the highest number. */
export function newestRecoveryRef(refs: readonly string[], branch: string): string | null {
  const prefix = `refs/switchboard/removed/${branch}-`;
  const saved = refs.flatMap((ref) => {
    const match = ref.startsWith(prefix) ? /^(\d{4}-\d{2}-\d{2})(?:-(\d+))?$/.exec(ref.slice(prefix.length)) : null;
    return match ? [{ ref, day: match[1]!, n: Number(match[2] ?? 1) }] : [];
  });
  return saved.sort((a, b) => b.day.localeCompare(a.day) || b.n - a.n)[0]?.ref ?? null;
}

/**
 * How the removed worktree at `path` can be made again, from the first of `branches` (the likeliest first) that still
 * exists, else from the newest recovery ref of one. Null when the folder is there, when it isn't one of
 * `.claude/worktrees`, or when nothing has its commits any more. A branch checked out somewhere else can't be used.
 */
export async function worktreeAgain(root: string, path: string, branches: readonly string[]): Promise<WorktreeAgain | null> {
  if (existsSync(path) || path !== worktreePath(root, basename(path))) return null;
  const names = [...new Set(branches)].filter((b) => b && !b.startsWith('-'));
  const refs = (await git(root, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/switchboard/removed'])).split('\n').filter(Boolean);
  for (const branch of names) {
    if (!refs.includes(`refs/heads/${branch}`)) continue;
    const at = await checkedOutAt(root, branch);
    // Git still lists a folder somebody deleted: that one is this worktree's own.
    if (at === null || resolve(at) === resolve(path)) return { path, branch, from: 'branch', ref: branch };
  }
  for (const branch of names) {
    const ref = refs.includes(`refs/heads/${branch}`) ? null : newestRecoveryRef(refs, branch);
    if (ref) return { path, branch, from: 'recoveryRef', ref };
  }
  return null;
}

/** Makes a removed worktree again at the same folder, on the same branch (`worktreeAgain`), and copies in what a new one gets. */
export async function makeWorktreeAgain(root: string, again: WorktreeAgain, options: WorktreeOptions = {}): Promise<void> {
  const env = { ...options.env, GIT_TERMINAL_PROMPT: '0' };
  // --force only for a folder git still lists though it is gone; the branch is known not to be checked out elsewhere.
  const listed = (await git(root, ['worktree', 'list', '--porcelain'])).split('\n').some((line) => line.startsWith('worktree ') && resolve(line.slice('worktree '.length)) === resolve(again.path));
  const what = again.from === 'branch' ? [again.path, again.branch] : ['-b', again.branch, again.path, again.ref];
  await changeRepo(root, ['worktree', 'add', '--quiet', ...(listed ? ['--force'] : []), ...what], { env, timeout: WORKTREE_ADD_MS });
  await copyIncluded(root, again.path);
}

/**
 * Copies the untracked files that match `.worktreeinclude` (gitignore syntax) and are git-ignored too, such as `.env`,
 * into a new worktree, as Claude Code does for the worktrees it makes. A file that can't be copied is skipped.
 */
async function copyIncluded(root: string, path: string): Promise<void> {
  const list = join(root, '.worktreeinclude');
  if (!existsSync(list)) return;
  const matching = (await git(root, ['ls-files', '-z', '--others', '--ignored', `--exclude-from=${list}`]).catch(() => '')).split('\0').filter(Boolean);
  const ignored: string[] = [];
  // Which of them the repository's own ignore rules ignore, in batches so a long list can't run past the command line's limit.
  for (let i = 0; i < matching.length; i += 200) {
    const out = await git(root, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', ...matching.slice(i, i + 200)]).catch(() => '');
    ignored.push(...out.split('\0').filter(Boolean));
  }
  // The branch checked out decides what is in the worktree: a link it holds where `.env` goes, or in a folder on the
  // way, must not have the copy written somewhere else.
  const worktree = realpathSync(path);
  for (const file of ignored) {
    const target = join(path, file);
    // lstat: a link that points nowhere is something too.
    if (lstatSync(target, { throwIfNoEntry: false })) continue;
    try {
      mkdirSync(dirname(target), { recursive: true });
      if (!isSameOrInside(realpathSync(dirname(target)), worktree)) continue;
      copyFileSync(join(root, file), target, constants.COPYFILE_EXCL);
    } catch {
      // A file that went away or can't be read: the others still come.
    }
  }
}
