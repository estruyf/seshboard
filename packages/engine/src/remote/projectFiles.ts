import { lstat, open, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { expandHome, isSameOrInside } from '@seshboard/protocol';
import { gitList } from '../git/gitList.ts';
import { mapLimit } from '../git/worktrees.ts';
import type { GrepResult } from '../system/grep.ts';
import { holdsPrivateKey, usuallySecret } from '../system/secretFiles.ts';

/**
 * Which files of a session's project another device may preview (`files.read`, `files.image` and `files.resolve` in the
 * remote contract). The path comes from the device, so it is never trusted. A file passes only when all of this holds:
 *
 * - it is inside the session's own folder (its worktree, when it has one), as written and once every link is followed;
 * - git doesn't ignore it, in the repository it is in and in those around it up to the session's folder. When git can't
 *   say, it is refused;
 * - it isn't in `.git` or a folder of keys, and neither its name nor its start says it holds a secret (`secretFiles.ts`),
 *   also when git tracks it or there is no repository.
 *
 * A session in the home folder (or above it) has no project to share: everything of the user's is in there.
 */

/** How much of a file is looked at for a private key. */
const START_BYTES = 8 * 1024;
/** How many files are open at once: a search can name 2,000, and one that can't be opened would count as refused. */
const OPEN_AT_ONCE = 50;

/** The folder with its links resolved, or null when the session has none that can be shared. */
export async function sharedRoot(folder: string | null, home = homedir()): Promise<string | null> {
  if (!folder) return null;
  try {
    const [real, realHome] = await Promise.all([realpath(folder), realpath(home).catch(() => home)]);
    if (isSameOrInside(realHome, real) || usuallySecret(join(real, 'x'))) return null;
    return (await stat(real)).isDirectory() ? real : null;
  } catch {
    return null;
  }
}

/** The path as the device wrote it, made absolute; null when it isn't inside the folder. Nothing on the disk is touched. */
function askedPath(path: string, folder: string, root: string, home: string): string | null {
  if (path.includes('\0')) return null;
  // On Windows `a.txt:other` is another stream of the file, and `C:a.txt` depends on the drive's current folder.
  if (process.platform === 'win32' && path.replace(/^[A-Za-z]:[\\/]/, '').includes(':')) return null;
  const asked = resolve(folder, expandHome(path, home));
  const base = [folder, root].find((dir) => isSameOrInside(asked, dir) && !isSameOrInside(dir, asked));
  return base && !usuallySecret(relative(base, asked)) ? asked : null;
}

/** The file `asked` leads to, with every link followed, when that is a regular file inside `root` that may be shown. */
async function realFile(asked: string, root: string): Promise<string | null> {
  try {
    const real = await realpath(asked);
    if (!isSameOrInside(real, root) || usuallySecret(relative(root, real)) || !(await stat(real)).isFile()) return null;
    const handle = await open(real, 'r');
    try {
      const { bytesRead, buffer } = await handle.read(Buffer.alloc(START_BYTES), 0, START_BYTES, 0);
      return holdsPrivateKey(buffer.toString('latin1', 0, bytesRead)) ? null : real;
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

/** Finds the folder of the repository a file is in: the nearest one above it with a `.git`. Null outside git. */
function repositories(): (path: string) => Promise<string | null> {
  const known = new Map<string, Promise<string | null>>();
  const above = (dir: string): Promise<string | null> => {
    let found = known.get(dir);
    if (!found) {
      const parent = dirname(dir);
      found = lstat(join(dir, '.git')).then(
        () => dir,
        () => (parent === dir ? null : above(parent)),
      );
      known.set(dir, found);
    }
    return found;
  };
  return (path) => above(dirname(path));
}

/** Whether git has a say in what a folder lists: a `.git` in it or above it, also one git can't read. */
export const inCheckout = async (folder: string): Promise<boolean> => (await repositories()(join(await realpath(folder), 'file'))) !== null;

/** The ones of `files` (real paths inside `root`) that git ignores, or can't tell about. */
async function ignored(files: readonly string[], root: string): Promise<Set<string>> {
  const repositoryOf = repositories();
  /** What to ask each repository: a path in it, and the files that fall with it. */
  const asks = new Map<string, Map<string, string[]>>();
  for (const file of files) {
    let path = file;
    for (let repo = await repositoryOf(path); repo; repo = await repositoryOf(path)) {
      const paths = asks.get(repo) ?? new Map<string, string[]>();
      asks.set(repo, paths);
      const inRepo = `./${relative(repo, path).split(sep).join('/')}`;
      paths.set(inRepo, [...(paths.get(inRepo) ?? []), file]);
      // The session's own repository is the last one asked. One around it (a worktree's main checkout, dotfiles in the
      // home folder) may ignore the whole folder, which says nothing about the files in it.
      if (isSameOrInside(root, repo)) break;
      path = repo;
    }
  }
  const out = new Set<string>();
  await Promise.all(
    [...asks].map(async ([repo, paths]) => {
      // Exit code 1: none is ignored. A tracked file never is, whatever the patterns say.
      const hits = await gitList(repo, ['check-ignore', '-z', '--stdin'], { input: [...paths.keys()], okCodes: [0, 1] });
      for (const path of hits ?? paths.keys()) for (const file of paths.get(path) ?? []) out.add(file);
    }),
  );
  return out;
}

/**
 * For each of `paths` (absolute, `~/…` or from `folder`, the session's), the file to read, with its links resolved, or
 * null when the device may not have it (see above) or it isn't there: the two are never told apart.
 */
export async function projectFiles(paths: readonly string[], folder: string | null, home = homedir()): Promise<Array<string | null>> {
  const root = await sharedRoot(folder, home);
  if (!folder || !root) return paths.map(() => null);
  const files = await mapLimit(paths, OPEN_AT_ONCE, async (path) => {
    const asked = askedPath(path, folder, root, home);
    return asked ? realFile(asked, root) : null;
  });
  const out = await ignored([...new Set(files.filter((file): file is string => file !== null))], root);
  return files.map((file) => (file && !out.has(file) ? file : null));
}

/**
 * The most JSON a list or a search sends (2 million characters). The answer to a ping waits behind it, so on a slow link
 * a bigger one ends the connection.
 * shortcut: about 40,000 paths, sent whole each time. Send only what changed when a big repository makes Files slow.
 */
const ANSWER_CHARS = 2_000_000;

/** As many of `items` as fit in one answer. */
export function fitAnswer<T>(items: readonly T[], room = ANSWER_CHARS): { items: T[]; cut: boolean } {
  let used = 0;
  const end = items.findIndex((item) => (used += JSON.stringify(item).length + 1) > room);
  return end < 0 ? { items: [...items], cut: false } : { items: items.slice(0, end), cut: true };
}

/** What a search found, in the files another device may have (`projectFiles`): it never shows text of one it can't open. */
export async function sharedMatches(found: GrepResult, folder: string, home = homedir()): Promise<GrepResult> {
  const paths = [...new Set(found.matches.map((m) => m.path))];
  // `./`, so a folder called `~` in the project is not the home folder.
  const files = await projectFiles(paths.map((path) => `./${path}`), folder, home);
  const open = new Set(paths.filter((_, i) => files[i] !== null));
  const { items, cut } = fitAnswer(found.matches.filter((m) => open.has(m.path)));
  return { matches: items, files: new Set(items.map((m) => m.path)).size, truncated: found.truncated || cut };
}
