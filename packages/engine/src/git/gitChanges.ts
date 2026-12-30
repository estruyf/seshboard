import { execFile } from 'node:child_process';
import { statSync, type Stats } from 'node:fs';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { remoteOnlyBranches, RpcError, type ChangedFile, type ChangesBase, type GitChanges, type GitSyncAction, type SeenCheckout, type WorktreeStatus } from '@seshboard/protocol';
import { programPath } from '../system/program.ts';
import { withRepoLock } from './repoLock.ts';

const MAX_DIFF_BYTES = 512 * 1024;
/** How much of the untracked files' contents `listChanges` reads in total to count their lines. */
const MAX_UNTRACKED_COUNT_BYTES = 16 * 1024 * 1024;

/**
 * `git diff` with the user's settings that would break parsing turned off: an external diff tool
 * (difftastic and the like), forced colours, and blank context lines written as empty lines.
 */
const DIFF = ['-c', 'diff.suppressBlankEmpty=false', 'diff', '--no-ext-diff', '--no-color'];

export class GitError extends Error {}

/**
 * Settings every git run here gets. On Windows, Git for Windows skips files whose full path is over 260 characters
 * without saying so (they would be missing from Changes) unless `core.longpaths` is on, which it isn't by default.
 */
export const GIT_SETTINGS: readonly string[] = process.platform === 'win32' ? ['-c', 'core.longpaths=true'] : [];

/** What to say when git can't be found. */
export const GIT_MISSING = 'git isn’t installed, or isn’t on the PATH.';

/** The git to start with `env`'s PATH, never one in the folder it runs in (see `programPath`); null when it is missing. */
export const gitProgram = (env: Record<string, string | undefined> = process.env): string | null => programPath('git', env);

/**
 * Runs git in `cwd`; resolves with stdout. Never goes through a shell. Pathspecs are literal: the paths
 * passed come from the file list, and `app/[id]/page.tsx` or `a*.txt` must not match other files.
 */
export function git(cwd: string, args: string[], options: GitOptions = {}): Promise<string> {
  return run(cwd, args, options, 'utf8');
}

/** `git` for output that isn't text (a blob of an image): stdout as bytes. */
export function gitBytes(cwd: string, args: string[], options: GitOptions = {}): Promise<Buffer> {
  return run(cwd, args, options, 'buffer');
}

/**
 * The path in `git rev-parse`'s answer to one question. rev-parse has no `-z` and a folder's name can hold a line break,
 * so ask for one path at a time. Throws when it can't be read as text: another path would stand in for it.
 */
export function onePath(answer: string): string {
  const path = answer.replace(/\n$/, '');
  if (!path || path.includes('\ufffd')) throw new Error('git gave a path that can’t be read');
  return path;
}

interface GitOptions {
  env?: Record<string, string>;
  allowExitCodes?: number[];
  timeout?: number;
  /** Bytes of output git may give; 32 MB without it. */
  maxBuffer?: number;
}

/**
 * What a failed git run says: git's own stderr, and why git ended when that isn't in it. Node's own message ("Command
 * failed: git …") says neither: a run stopped at its time limit prints nothing, so that is said instead.
 */
export function gitFailure(args: readonly string[], stderr: string, error: { killed?: boolean; signal?: NodeJS.Signals | null; code?: unknown; message: string }, timeout: number): string {
  const said = stderr.trim();
  const command = ['git', ...args.filter((a) => !a.startsWith('-')).slice(0, 2)].join(' ');
  const why = error.killed && error.signal
    ? `${command} took longer than ${Math.round(timeout / 1000)}s and was stopped.`
    : error.signal
      ? `${command} was stopped (${error.signal}).`
      : said
        ? null
        : typeof error.code === 'number'
          ? `${command} failed with exit code ${error.code} and printed nothing.`
          : error.message.trim();
  // A remote written with its login (`https://user:token@host/…`) must not carry the token into a reason or a log.
  return [said, why].filter(Boolean).join('\n').replace(/(\/\/)[^/\s@]+@/g, '$1');
}

function run(cwd: string, args: string[], options: GitOptions, encoding: 'utf8'): Promise<string>;
function run(cwd: string, args: string[], options: GitOptions, encoding: 'buffer'): Promise<Buffer>;
function run(cwd: string, args: string[], options: GitOptions, encoding: 'utf8' | 'buffer'): Promise<string | Buffer> {
  // Node reports a missing `cwd` as the command not being found ("spawn git ENOENT"), which reads as git not being
  // installed, and a file as `cwd` as "spawn ENOTDIR" (thrown, not passed on). Neither is an allowed exit code.
  const spawnFailed = (error: NodeJS.ErrnoException) => (error.code === 'ENOENT' || error.code === 'ENOTDIR' ? folderProblem(cwd) : null);
  return new Promise((resolvePromise, reject) => {
    const env = { ...process.env, ...options.env, GIT_OPTIONAL_LOCKS: '0', GIT_LITERAL_PATHSPECS: '1', LC_ALL: 'C' };
    const file = gitProgram(env);
    if (!file) return reject(new GitError(GIT_MISSING));
    try {
      execFile(
        file,
        [...GIT_SETTINGS, ...args],
        { cwd, env, encoding, windowsHide: true, maxBuffer: options.maxBuffer ?? 32 * 1024 * 1024, timeout: options.timeout ?? 20_000 },
        (error, stdout, stderr) => {
          const problem = error ? spawnFailed(error as NodeJS.ErrnoException) : null;
          if (problem) return reject(new GitError(problem));
          const code = typeof error?.code === 'number' ? error.code : error ? 1 : 0;
          if (error && !options.allowExitCodes?.includes(code)) reject(new GitError(gitFailure(args, String(stderr), error, options.timeout ?? 20_000)));
          else resolvePromise(stdout);
        },
      );
    } catch (error) {
      const problem = spawnFailed(error as NodeJS.ErrnoException);
      reject(problem ? new GitError(problem) : error);
    }
  });
}

/** Why `cwd` can't be worked in: it is gone, or it is a file (or under one). Null for a folder. */
function folderProblem(cwd: string): string | null {
  try {
    const stat = statSync(cwd, { throwIfNoEntry: false });
    if (!stat) return `Folder not found: ${cwd}`;
    return stat.isDirectory() ? null : `Not a folder: ${cwd}`;
  } catch {
    // ENOTDIR: a folder on the way became a file.
    return `Folder not found: ${cwd}`;
  }
}

/** The default branch a project sets for itself, by the folder asked about; the engine fills it in from the project's defaults. */
let projectDefaultBranch: (cwd: string) => string | null = () => null;

/** Lets the engine name a project's own default branch, which `baseBranch` prefers to the remote's. */
export function setProjectDefaultBranch(lookup: (cwd: string) => string | null): void {
  projectDefaultBranch = lookup;
}

/**
 * The branch a worktree or feature branch would merge into: the project's own default branch while it still exists
 * (here or on origin), else origin's default branch, else main/master.
 */
export async function baseBranch(cwd: string): Promise<string | null> {
  const chosen = projectDefaultBranch(cwd);
  if (chosen) {
    const exists = await git(cwd, ['rev-parse', '--verify', '--quiet', `refs/heads/${chosen}`], { allowExitCodes: [1, 128] }).catch(() => '');
    const onOrigin = exists.trim() ? exists : await git(cwd, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${chosen}`], { allowExitCodes: [1, 128] }).catch(() => '');
    if (onOrigin.trim()) return chosen;
  }
  const remoteHead = await git(cwd, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], { allowExitCodes: [1, 128] }).catch(() => '');
  if (remoteHead.trim()) return remoteHead.trim().replace(/^origin\//, '');
  for (const name of ['main', 'master', 'trunk', 'develop']) {
    const exists = await git(cwd, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`], { allowExitCodes: [1] }).catch(() => '');
    if (exists.trim()) return name;
  }
  return null;
}

/**
 * Local branches, most recently committed first, and the one checked out (null when HEAD is detached).
 * `checkedOutElsewhere` lists the branches checked out in another worktree (Claude Code's `.claude/worktrees/*`,
 * say): git refuses to switch to them here, so the branch menu shows them as not available.
 * `run` is git itself, swapped in tests.
 */
export async function listBranches(cwd: string, run: typeof git = git): Promise<{ current: string | null; branches: string[]; checkedOutElsewhere: string[] }> {
  const [refs, head] = await Promise.all([
    run(cwd, ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)%00%(worktreepath)', 'refs/heads']).catch((error: Error) => olderGitRefs(cwd, run, error)),
    run(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { allowExitCodes: [1, 128] }),
  ]);
  const current = head.trim() || null;
  const branches: string[] = [];
  const checkedOutElsewhere: string[] = [];
  for (const line of refs.split('\n')) {
    const [name, worktree] = line.split('\0');
    if (!name) continue;
    branches.push(name);
    // The branch checked out here has this worktree's path; any other with a path is checked out somewhere else.
    if (worktree && name !== current) checkedOutElsewhere.push(name);
  }
  return { current, branches, checkedOutElsewhere };
}

/** Remote branches, most recently committed first, as `origin/dev`; each remote's `HEAD` is left out. `run` is git itself, swapped in tests. */
export async function listRemoteBranches(cwd: string, run: typeof git = git): Promise<string[]> {
  const refs = await run(cwd, ['for-each-ref', '--sort=-committerdate', '--format=%(refname)', 'refs/remotes']).catch(() => '');
  return refs
    .split('\n')
    .filter((ref) => ref.startsWith('refs/remotes/') && !ref.endsWith('/HEAD'))
    .map((ref) => ref.slice('refs/remotes/'.length));
}

/**
 * The same lines as `listBranches` asks for, for a git older than 2.23, which has no `%(worktreepath)` and rejects
 * the whole format. The branches come without it, and their worktrees from `git worktree list` (git 2.7); without
 * that either, no branch is marked. Another failure (the folder is gone) is the first call's error.
 */
async function olderGitRefs(cwd: string, run: typeof git, error: Error): Promise<string> {
  const names = await run(cwd, ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads']).catch(() => {
    throw error;
  });
  const listed = await run(cwd, ['worktree', 'list', '--porcelain']).catch(() => '');
  // A worktree's block holds `worktree <path>` and, unless it is detached, `branch refs/heads/<name>`.
  const inWorktree = new Set(
    listed
      .split('\n')
      .filter((line) => line.startsWith('branch refs/heads/'))
      .map((line) => line.slice('branch refs/heads/'.length)),
  );
  return names
    .split('\n')
    .filter(Boolean)
    .map((name) => (inWorktree.has(name) ? `${name}\0worktree` : name))
    .join('\n');
}

/**
 * Checks out an existing local branch, or one only a remote has as a new tracking branch. Git keeps
 * uncommitted changes that don't conflict and refuses otherwise; nothing is ever discarded.
 */
export async function switchBranch(cwd: string, branch: string): Promise<void> {
  // Never let a branch name be read as an option.
  if (branch.startsWith('-')) throw new GitError(`Not a branch name: ${branch}`);
  const { current, branches } = await listBranches(cwd);
  if (current === branch) return;
  if (branches.includes(branch)) return void (await git(cwd, ['switch', branch]));
  // Only on a remote (a fresh clone has just the default branch here): a new local branch that tracks it.
  const onRemote = remoteOnlyBranches(branches, await listRemoteBranches(cwd)).find((b) => b.name === branch);
  if (!onRemote) throw new GitError(`No branch ${branch}`);
  await git(cwd, ['switch', '--track', onRemote.ref]);
}

/** The top folder of the checkout `cwd` is in (a worktree is its own checkout), or null outside git. */
export async function checkoutRoot(cwd: string): Promise<string | null> {
  const root = (await git(cwd, ['rev-parse', '--show-toplevel']).catch(() => '')).trim();
  return root ? resolve(root) : null;
}

/**
 * The top folder of the checkout, in this platform's form: git prints `C:/…` on Windows, where every other
 * path (and every comparison with one) uses `C:\…`. Throws outside git.
 */
export async function topLevel(cwd: string): Promise<string> {
  return resolve((await git(cwd, ['rev-parse', '--show-toplevel'])).trim());
}

/** The commit `base` mode compares against: where this branch left the base branch. */
export async function mergeBase(cwd: string, base: string): Promise<string | null> {
  for (const ref of [`origin/${base}`, base]) {
    const sha = await git(cwd, ['merge-base', 'HEAD', ref], { allowExitCodes: [1, 128] }).catch(() => '');
    if (sha.trim()) return sha.trim();
  }
  return null;
}

const STATUS: Record<string, ChangedFile['status']> = { A: 'added', M: 'modified', D: 'deleted', R: 'renamed', C: 'added', T: 'modified', U: 'conflicted' };

/** `--numstat -z` output: additions, deletions and path (renames carry two paths). */
function parseNumstat(output: string): Map<string, { additions: number; deletions: number }> {
  const stats = new Map<string, { additions: number; deletions: number }>();
  const parts = output.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i]!;
    if (!line) continue;
    const match = /^(-|\d+)\t(-|\d+)\t(.*)$/.exec(line);
    if (!match) continue;
    let path = match[3]!;
    // A rename: the path field is empty and the old and new paths follow.
    if (path === '') {
      i += 2;
      path = parts[i] ?? '';
    }
    stats.set(path, { additions: match[1] === '-' ? 0 : Number(match[1]), deletions: match[2] === '-' ? 0 : Number(match[2]) });
  }
  return stats;
}

interface StatusEntry {
  x: string;
  y: string;
  path: string;
  /** The path a rename or copy came from. */
  from: string | null;
}

/** `status --porcelain=v1 -z`: "XY path", and for a rename or copy (in the index or, with intent-to-add, the worktree) the old path as the next entry. */
function parsePorcelain(output: string): StatusEntry[] {
  const entries: StatusEntry[] = [];
  const parts = output.split('\0').filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i]!;
    const x = entry[0]!;
    const y = entry[1]!;
    const moved = x === 'R' || x === 'C' || y === 'R' || y === 'C';
    entries.push({ x, y, path: entry.slice(3), from: moved ? (parts[++i] ?? null) : null });
  }
  return entries;
}

/** Renamed files in the index or worktree: new path → the path it had in HEAD. */
async function renames(root: string): Promise<Map<string, string>> {
  const entries = parsePorcelain(await git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=no']));
  return new Map(entries.flatMap((e) => (e.from && (e.x === 'R' || e.y === 'R') ? [[e.path, e.from] as const] : [])));
}

/** Whether HEAD has the file (false on a branch without commits). */
const inHead = (root: string, rel: string) => git(root, ['cat-file', '-e', `HEAD:${rel}`]).then(() => true, () => false);
/** Whether the index has the file. */
const inIndex = async (root: string, rel: string) => (await git(root, ['ls-files', '--error-unmatch', '--', rel], { allowExitCodes: [1] })).trim() !== '';
export const hasHead = async (root: string) => (await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD'], { allowExitCodes: [1] })).trim() !== '';

/**
 * Lines in a new file, as `git diff --numstat` would count them: 0 for a binary file (a NUL byte in
 * its first 8000 bytes, git's own test), 1 for a symbolic link (its target). Read without blocking the engine.
 */
export async function countNewLines(path: string): Promise<{ lines: number; bytes: number }> {
  const stat = await lstat(path);
  if (stat.isSymbolicLink()) return { lines: 1, bytes: 0 };
  if (!stat.isFile() || stat.size >= MAX_DIFF_BYTES) return { lines: 0, bytes: 0 };
  const data = await readFile(path);
  if (data.subarray(0, 8000).includes(0)) return { lines: 0, bytes: data.length };
  let lines = 0;
  for (let at = data.indexOf(10); at !== -1; at = data.indexOf(10, at + 1)) lines++;
  if (data.length > 0 && data[data.length - 1] !== 10) lines++;
  return { lines, bytes: data.length };
}

/**
 * What a checkout's status needs that changes only with HEAD or its settings: the status source (`gitStatusHub.ts`)
 * keeps it per checkout, so a check is two git runs instead of six.
 */
export interface CheckoutFacts {
  root: string;
  branch: string | null;
  baseBranch: string | null;
  hasHead: boolean;
}

/** Reads `CheckoutFacts` for the checkout `cwd` is in. Throws outside git. */
export async function checkoutFacts(cwd: string, root?: string): Promise<CheckoutFacts> {
  const top = root ?? (await topLevel(cwd));
  const [branch, baseName, head] = await Promise.all([git(top, ['branch', '--show-current']), baseBranch(top), hasHead(top)]);
  return { root: top, branch: branch.trim() || null, baseBranch: baseName, hasHead: head };
}

/**
 * What changed in a checkout. `uncommitted`: the working tree and index against HEAD,
 * plus untracked files. `branch`: everything since the branch left its base (commits and
 * uncommitted work together), which is what a merge or PR would contain. `known`: the checkout's facts, when the
 * caller keeps them.
 */
export async function listChanges(cwd: string, base: ChangesBase, known?: CheckoutFacts): Promise<GitChanges> {
  const { root, branch, baseBranch: baseName, hasHead: headExists } = known ?? (await checkoutFacts(cwd));
  const files = new Map<string, ChangedFile>();

  if (base === 'branch') {
    const from = baseName ? await mergeBase(root, baseName) : null;
    if (!from) return { root, branch, baseBranch: baseName, base, files: [], error: baseName ? `No common history with ${baseName}` : 'No base branch found' };
    const names = await git(root, [...DIFF, '--name-status', '-z', '-M', from]);
    const parts = names.split('\0').filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      const code = parts[i]!;
      const path = code.startsWith('R') || code.startsWith('C') ? parts[(i += 2)]! : parts[++i]!;
      files.set(path, { path, status: STATUS[code[0]!] ?? 'modified', additions: 0, deletions: 0, staged: false });
    }
    for (const [path, stat] of parseNumstat(await git(root, [...DIFF, '--numstat', '-z', '-M', from]))) {
      const file = files.get(path);
      if (file) Object.assign(file, stat);
    }
  } else {
    for (const { x, y, path } of parsePorcelain(await git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']))) {
      const kind = x === '?' ? 'untracked' : x === 'U' || y === 'U' ? 'conflicted' : (STATUS[x !== ' ' ? x : y] ?? 'modified');
      files.set(path, { path, status: kind, additions: 0, deletions: 0, staged: x !== ' ' && x !== '?' && y === ' ' });
    }
    if (headExists) {
      for (const [path, stat] of parseNumstat(await git(root, [...DIFF, 'HEAD', '--numstat', '-z', '-M']))) {
        const file = files.get(path);
        if (file) Object.assign(file, stat);
      }
    }
    // Untracked files count as all-new lines (only text files of a sensible size). Counted here rather than
    // with one git process per file, which with thousands of new files ran past the request's timeout.
    let budget = MAX_UNTRACKED_COUNT_BYTES;
    for (const file of files.values()) {
      if (file.status !== 'untracked' || budget <= 0) continue;
      try {
        const { lines, bytes } = await countNewLines(join(root, file.path));
        file.additions = lines;
        budget -= bytes;
      } catch {
        // Unreadable; leave the count at 0.
      }
    }
  }
  return { root, branch, baseBranch: baseName, base, files: [...files.values()].sort((a, b) => a.path.localeCompare(b.path)), error: null };
}

/** Keeps a path inside the repository (no absolute paths, no `..` escapes). */
export function insideRepo(root: string, path: string): string {
  const full = resolve(root, path);
  const rel = relative(root, full);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new GitError(`Not a path inside the repository: ${path}`);
  return rel;
}

/** One file's unified diff, for the mode the list was made in. Large diffs are cut off. */
export async function fileDiff(cwd: string, base: ChangesBase, path: string): Promise<{ diff: string; truncated: boolean }> {
  const root = await topLevel(cwd);
  const rel = insideRepo(root, path);
  let diff: string;
  if (base === 'branch') {
    const name = await baseBranch(root);
    const from = name ? await mergeBase(root, name) : null;
    if (!from) return { diff: '', truncated: false };
    diff = await git(root, [...DIFF, '-M', from, '--', rel]);
  } else if (await inHead(root, rel)) {
    // Also a file whose deletion is staged: it is no longer in the index, but HEAD still has it.
    diff = await git(root, [...DIFF, 'HEAD', '-M', '--', rel]);
  } else if ((await hasHead(root)) && (await inIndex(root, rel))) {
    // Added, or the new name of a rename: diff it with its old path so a rename shows as one.
    const from = (await renames(root)).get(rel);
    diff = await git(root, [...DIFF, 'HEAD', '-M', '--', ...(from ? [from] : []), rel]);
  } else {
    diff = await git(root, [...DIFF, '--no-index', '--', '/dev/null', rel], { allowExitCodes: [1] });
  }
  const truncated = diff.length > MAX_DIFF_BYTES;
  return { diff: truncated ? diff.slice(0, MAX_DIFF_BYTES) : diff, truncated };
}

export async function stage(cwd: string, paths: string[], staged: boolean): Promise<void> {
  const root = await topLevel(cwd);
  const rels = paths.map((p) => insideRepo(root, p));
  if (rels.length === 0) return;
  if (staged) await named(root, ['add'], rels);
  else if (await hasHead(root)) await named(root, ['restore', '--staged'], rels);
  // Without a first commit there is nothing to restore from: unstaging means taking the files out of the index.
  else await named(root, ['rm', '--cached', '--quiet'], rels);
}

/** Runs git for `paths` in parts, as thousands of paths don't fit in one command, and returns the files it names with `-z`. */
async function named(root: string, args: string[], paths: readonly string[]): Promise<string[]> {
  const files: string[] = [];
  for (let i = 0; i < paths.length; i += PATHS_AT_ONCE) files.push(...(await git(root, [...args, '--', ...paths.slice(i, i + PATHS_AT_ONCE)])).split('\0').filter(Boolean));
  return files;
}
const PATHS_AT_ONCE = 200;

/** The files in a folder and the folders in it, from the top of the checkout. Throws for one with a repository in it. */
async function filesUnder(root: string, folder: string): Promise<string[]> {
  const entries = await readdir(join(root, folder), { withFileTypes: true });
  if (entries.some((entry) => entry.name.toLowerCase() === '.git')) throw ownRepository(folder);
  return (await Promise.all(entries.map((entry) => (entry.isDirectory() ? filesUnder(root, `${folder}/${entry.name}`) : [`${folder}/${entry.name}`])))).flat();
}
const ownRepository = (path: string) => new GitError(`${path} is a repository of its own. Revert its changes there.`);

/**
 * Puts files HEAD has back as they are there (index and working tree), deleted ones included. Reverting the new name of
 * a rename also brings back the old one. What HEAD doesn't have goes to `trash` first, so nothing is deleted outright:
 * the new files among `paths`, and new files where git would write (a new file under a renamed one's old name, one git
 * no longer tracks, a folder in a file's place or a file in a folder's). The disk says what is there, not git: git
 * doesn't name a repository in a file's place, nor `README` for `readme` on a disk that ignores case. When `trash`
 * fails, or a repository is in the way, nothing is reverted.
 */
export async function revert(cwd: string, paths: string[], trash: (files: string[], root: string) => Promise<void>): Promise<void> {
  const root = await topLevel(cwd);
  const nested = paths.find((path) => path.endsWith('/'));
  if (nested) throw ownRepository(nested);
  const rels = paths.map((p) => insideRepo(root, p).split(sep).join('/'));
  const renamed = await renames(root);
  const wanted = [...new Set(rels.flatMap((rel) => [rel, ...(renamed.has(rel) ? [renamed.get(rel)!] : [])]))];
  // HEAD decides, not the index: a staged deletion is no longer in the index but must come back.
  const head = new Map<string, string>();
  for (const line of (await hasHead(root)) ? await named(root, ['ls-tree', '-r', '-z', 'HEAD'], wanted) : []) head.set(line.slice(line.indexOf('\t') + 1), line.split(' ')[1]!);
  const back = wanted.filter((path) => head.has(path));
  const tracked = new Set(await named(root, ['ls-files', '--cached', '-z'], wanted));

  const fresh = new Set(rels.filter((path) => !head.has(path)));
  /** What is at a path itself, never through a link above it: `parent` is a file or link in a folder's place. */
  const at = async (path: string): Promise<{ stat?: Stats; parent?: string }> => {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) {
      const parent = parts.slice(0, i).join('/');
      const stat = await lstat(join(root, parent)).catch(() => undefined);
      if (stat && !stat.isDirectory()) return { parent };
      if (stat && head.has(path) && (await lstat(join(root, parent, '.git')).catch(() => undefined))) throw ownRepository(parent);
    }
    return { stat: await lstat(join(root, path)).catch(() => undefined) };
  };
  for (const path of back) {
    const { stat, parent } = await at(path);
    if (parent) fresh.add(parent);
    // A submodule's folder stays as it is.
    else if (stat?.isDirectory() && head.get(path) !== 'commit') for (const file of await filesUnder(root, path)) fresh.add(file);
    else if (stat && !stat.isDirectory() && !tracked.has(path)) fresh.add(path);
  }

  // One file can have two names here, on a disk that ignores case: the first is the one that was asked for.
  const onDisk = new Map<string, string>();
  for (const path of fresh) {
    const { stat } = await at(path);
    const file = stat && !stat.isDirectory() ? `${stat.dev}:${stat.ino}:${path.normalize('NFC').toLowerCase()}` : null;
    if (file && !onDisk.has(file)) onDisk.set(file, join(root, path));
  }
  if (onDisk.size) await trash([...onDisk.values()], root);
  try {
    await named(root, ['rm', '--cached', '--force', '--quiet'], await named(root, ['ls-files', '--cached', '-z'], [...fresh]).then((files) => files.filter((path) => fresh.has(path))));
    await named(root, ['restore', '--source=HEAD', '--staged', '--worktree'], back);
  } catch (error) {
    throw onDisk.size ? new GitError(`${(error as Error).message}\nThe new files are in the Trash already.`) : error;
  }
}

/** Where a worktree stands before finishing it: what a merge, PR or removal would involve. */
export async function worktreeStatus(cwd: string): Promise<WorktreeStatus> {
  const path = await topLevel(cwd);
  const commonDir = resolve(path, (await git(path, ['rev-parse', '--git-common-dir'])).trim());
  const root = commonDir.endsWith(`${sep}.git`) ? commonDir.slice(0, -5) : commonDir;
  const isWorktree = root !== path;
  const branch = (await git(path, ['branch', '--show-current'])).trim() || null;
  const base = await baseBranch(path);
  const count = async (range: string) => Number((await git(path, ['rev-list', '--count', range], { allowExitCodes: [128] }).catch(() => '0')).trim() || 0);
  // Renames carry their old path as an extra entry; count only the entries that start with a status.
  const uncommitted = (await git(path, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])).split('\0').filter((e) => /^[ MADRCU?!]{2} /.test(e)).length;
  const upstream = (await git(path, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'], { allowExitCodes: [128] }).catch(() => '')).trim() || null;
  const remotes = (await git(path, ['remote'])).split('\n').filter(Boolean);
  const mainBranch = isWorktree ? (await git(root, ['branch', '--show-current']).catch(() => '')).trim() || null : null;
  const mainDirty = isWorktree ? (await git(root, ['status', '--porcelain=v1', '--untracked-files=no']).catch(() => '')).trim() !== '' : false;
  return {
    path,
    root,
    isWorktree,
    branch,
    baseBranch: base,
    ahead: base && branch ? await count(`${base}..${branch}`) : 0,
    behind: base && branch ? await count(`${branch}..${base}`) : 0,
    uncommitted,
    upstream,
    unpushed: upstream ? await count(`${upstream}..HEAD`) : null,
    behindUpstream: upstream ? await count(`HEAD..${upstream}`) : null,
    hasRemote: remotes.length > 0,
    pushRemote: remotes.includes('origin') ? 'origin' : (remotes[0] ?? null),
    mainCheckout: { branch: mainBranch, dirty: mainDirty },
  };
}

/**
 * The shell command for a fetch, pull or push on the checked-out branch, or why it can't run. A branch without an
 * upstream is pushed with `-u` to `pushRemote`. `quote` comes from the shell that runs it (`UserShell`).
 */
export function syncCommand(status: WorktreeStatus, action: GitSyncAction, quote: (value: string) => string): { command: string } | { code: string; message: string } {
  // Fetching needs a remote, not a branch: it works on a detached HEAD too.
  if (action === 'fetch') return status.hasRemote ? { command: 'git fetch' } : { code: 'NO_REMOTE', message: 'This repository has no remote.' };
  if (!status.branch) return { code: 'DETACHED', message: 'HEAD is detached; check out a branch first.' };
  if (!status.hasRemote || !status.pushRemote) return { code: 'NO_REMOTE', message: 'This repository has no remote.' };
  if (action === 'pull') {
    if (!status.upstream) return { code: 'NO_UPSTREAM', message: `${status.branch} has no upstream branch to pull from. Push it first.` };
    return { command: 'git pull' };
  }
  return { command: status.upstream ? 'git push' : `git push -u ${quote(status.pushRemote)} ${quote(status.branch)}` };
}

/** Refuses (CHANGED) what was asked for another checkout or branch than the session is on now: a window can show what it was. */
export function checkSeen(status: SeenCheckout, seen: SeenCheckout | undefined): void {
  if (!seen || (status.path === seen.path && status.branch === seen.branch)) return;
  const on = (branch: string | null) => branch ?? 'no branch';
  throw new RpcError('CHANGED', `This session is on ${on(status.branch)}${status.path === seen.path ? '' : ` in ${status.path}`} now, not on ${on(seen.branch)}. Nothing was done.`);
}

/** A pull that can't fast-forward: the branch and its upstream both have commits the other lacks. */
export class DivergedError extends GitError {}

/**
 * Fetches, or pulls the upstream into the checked-out branch, without a terminal (New session has none).
 * The pull only fast-forwards: merging or rebasing can stop on conflicts, which need a terminal to sort
 * out (`--no-rebase` so a `pull.rebase` setting can't override that). `env` is the login shell's, so ssh-agent and credential helpers work; nothing can ask for a
 * password, so a remote that wants one fails instead of waiting. Check `syncCommand` first.
 */
export async function updateCheckout(cwd: string, action: 'fetch' | 'pull', env: Record<string, string>): Promise<void> {
  const options = { env: { ...env, GIT_TERMINAL_PROMPT: '0' }, timeout: 120_000 };
  if (action === 'fetch') {
    await git(cwd, ['fetch', '--quiet'], options);
    return;
  }
  try {
    await git(cwd, ['pull', '--ff-only', '--no-rebase', '--quiet'], options);
  } catch (error) {
    if (/fast-forward/i.test((error as Error).message)) throw new DivergedError('This branch and its upstream have both moved on. Pull in a session to merge them.');
    throw error;
  }
}

/**
 * Gets a checkout ready for `git commit`: what is staged is committed, and with nothing staged every
 * change is staged first (like VS Code's smart commit), but never with `staged` true. Returns how many files the commit
 * takes.
 */
export async function stageForCommit(cwd: string, staged?: boolean): Promise<number> {
  const root = await topLevel(cwd);
  const already = await countStaged(root);
  if (already > 0 || staged) return already;
  await git(root, ['add', '-A']);
  return countStaged(root);
}

/** Why a commit took no files. */
export const nothingToCommit = (staged?: boolean): string => (staged ? 'Nothing is staged any more. Look at the changes again: an earlier commit may have gone through.' : 'There is nothing to commit.');

const countStaged = async (root: string): Promise<number> => (await git(root, ['diff', '--cached', '--name-only', '-z'])).split('\0').filter(Boolean).length;

/** The last lines of a failed commit's output that come back to the phone: enough to read a hook's complaint. */
const COMMIT_OUTPUT_LINES = 20;

/**
 * Commits every change in the checkout without a terminal (for the remote app, which can't see one): stages
 * everything, runs `git commit` with the user's environment so hooks find their tools, and returns the new commit's
 * hash, or the last lines of what git and its hooks printed when it failed. Never pushes. With `staged` true, only
 * what is staged is committed, never every change: whoever asks saw staged files, and when those are gone, a commit
 * before this one may have taken them. With false, `stageForCommit` decides.
 */
export async function commitAll(cwd: string, message: string, env: Record<string, string>, staged?: boolean): Promise<{ ok: true; sha: string; files: number } | { ok: false; output: string }> {
  const root = await topLevel(cwd);
  if (staged === undefined) await git(root, ['add', '-A']);
  const files = await stageForCommit(root, staged);
  if (files === 0) return { ok: false, output: nothingToCommit(staged) };
  const commitEnv = { ...process.env, ...env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' };
  const file = gitProgram(commitEnv);
  if (!file) return { ok: false, output: GIT_MISSING };
  const output = await new Promise<{ code: number; text: string }>((resolvePromise) => {
    execFile(
      file,
      [...GIT_SETTINGS, 'commit', '-m', message],
      { cwd: root, env: commitEnv, maxBuffer: 8 * 1024 * 1024, timeout: 300_000 },
      (error, stdout, stderr) => resolvePromise({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, text: `${stdout}${stderr}` }),
    );
  });
  if (output.code !== 0) {
    const lines = output.text.replace(/\u001b\[[0-9;]*m/g, '').trimEnd().split('\n');
    return { ok: false, output: lines.slice(-COMMIT_OUTPUT_LINES).join('\n') || 'git commit failed.' };
  }
  return { ok: true, sha: (await git(root, ['rev-parse', 'HEAD'])).trim(), files };
}

/** Removes a worktree (refuses with uncommitted changes) and optionally its branch. */
export async function removeWorktree(status: WorktreeStatus, deleteBranch: boolean): Promise<void> {
  if (!status.isWorktree) throw new GitError('This folder is not a worktree');
  // No time limit, as in `removeWorktreeEntry`: a removal stopped halfway leaves a broken worktree behind.
  await withRepoLock(status.root, () => git(status.root, ['worktree', 'remove', status.path], { timeout: 0 }));
  if (deleteBranch && status.branch) await git(status.root, ['branch', '-D', status.branch]);
}
