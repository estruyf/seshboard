import { spawn } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { isSameOrInside, RpcError, type FilesFolder, type FilesTree } from '@seshboard/protocol';
import { GIT_SETTINGS, gitProgram } from '../git/gitChanges.ts';
import { HOME_SKIP_DIRS, MAX_FILES, NEVER_SHOWN, neverShown, SKIP_DIRS } from './files.ts';

// What the Files panel's tree shows with "Show ignored files" on: the files git ignores, and the folders nobody wants
// listed up front (`node_modules`) as closed folders, read one level at a time when the user opens them. Only the panel
// uses it. Mentions, Quick open, Search and everything an agent gets keep to `FileIndex.list`, which leaves them out.

type ClosedKind = FilesTree['closed'][number]['kind'];

/** Dependencies, build output and caches: closed until opened, ignored by git or not. */
const HEAVY_DIRS = new Set([
  ...[...SKIP_DIRS].filter((name) => !NEVER_SHOWN.has(name)),
  // Skipped outside git before, as every dot folder was.
  ...['.gradle', '.hg', '.mypy_cache', '.nuxt', '.output', '.parcel-cache', '.pnpm-store', '.pytest_cache', '.svelte-kit', '.svn', '.terraform', '.tox', '.yarn'],
]);

/** The most entries of one opened folder. */
export const MAX_FOLDER_ENTRIES = 5_000;
const GIT_TIMEOUT_MS = 5_000;
const WALK_BUDGET_MS = 1_500;
const WALK_DEPTH = 8;

/** Runs git for a NUL-separated list, with `input` on its stdin. Null when it can't run, fails or takes too long. */
function gitList(cwd: string, args: string[], options: { input?: string[]; okCodes?: number[] } = {}): Promise<string[] | null> {
  const file = gitProgram();
  if (!file) return Promise.resolve(null);
  return new Promise((resolve) => {
    const child = spawn(file, [...GIT_SETTINGS, ...args], { cwd, timeout: GIT_TIMEOUT_MS, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.on('error', () => resolve(null));
    child.on('close', (code) => resolve(code !== null && (options.okCodes ?? [0]).includes(code) ? Buffer.concat(chunks).toString('utf8').split('\0').filter(Boolean) : null));
    // git may be gone before it read everything: its exit code says so.
    child.stdin.on('error', () => undefined);
    child.stdin.end((options.input ?? []).join('\0'));
  });
}

/** The ones of `paths` (relative to `cwd`, with `/`) git ignores. A tracked file is not ignored, whatever the patterns say. None outside git. */
export async function ignoredAmong(cwd: string, paths: readonly string[]): Promise<Set<string>> {
  if (paths.length === 0) return new Set();
  // `./` in front, so a name such as `:a` is never read as pathspec magic. Exit code 1: none is ignored.
  const out = await gitList(cwd, ['check-ignore', '-z', '--stdin'], { input: paths.map((path) => `./${path}`), okCodes: [0, 1] });
  return new Set((out ?? []).map((path) => path.slice(2)));
}

/** The tree of a git checkout; null when `cwd` isn't in one. Nothing in an ignored or heavy folder is read. */
async function gitTree(cwd: string, home: string): Promise<FilesTree | null> {
  // Left out of both listings of untracked files, so git doesn't go into them either when nothing ignores them.
  const closedNames = [...HEAVY_DIRS].map((name) => `${name}/`).concat(cwd === home ? [...HOME_SKIP_DIRS].map((name) => `/${name}/`) : []);
  const leaveOut = closedNames.flatMap((pattern) => ['-x', pattern]);
  const [tracked, untracked, left] = await Promise.all([
    gitList(cwd, ['ls-files', '--cached', '-z']),
    gitList(cwd, ['ls-files', '--others', '--exclude-standard', ...leaveOut, '-z']),
    // `--directory` names an ignored folder without going into it. Not `--no-empty-directory`, which has to look inside.
    gitList(cwd, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', ...leaveOut, '-z']),
  ]);
  if (!tracked || !untracked) return null;
  // The folder itself is ignored (`dist` opened as a project): its first level.
  if (left?.includes('./')) {
    const { entries, truncated } = await readFolder(cwd, '');
    const files = entries.filter((e) => !e.dir).map((e) => e.name);
    return { files: tracked, ignored: files.filter((name) => !tracked.includes(name)), closed: entries.filter((e) => e.dir).map((e) => ({ path: e.name, kind: 'ignored' })), truncated };
  }

  const files = new Set<string>();
  const ignored: string[] = [];
  const closed: FilesTree['closed'] = [];
  for (const path of [...tracked, ...untracked]) {
    if (neverShown(path)) continue;
    // A repository inside this one comes as a folder: git doesn't look into it.
    if (path.endsWith('/')) closed.push({ path: path.slice(0, -1), kind: 'plain' });
    else files.add(path);
  }

  const shown = (left ?? []).filter((path) => !neverShown(path.replace(/\/$/, '')));
  // A folder with only ignored files in it comes with those files: it is an ordinary folder, its files are ignored.
  const parents = new Set<string>();
  for (const path of shown) for (let at = path.lastIndexOf('/', path.length - 2); at > 0; at = path.lastIndexOf('/', at - 1)) parents.add(path.slice(0, at + 1));
  const entries = shown.filter((path) => !parents.has(path));
  // What only the names above left out isn't ignored by git: git says which, in one go.
  const isHome = (path: string) => cwd === home && HOME_SKIP_DIRS.has(path.split('/')[0]!);
  const asked = entries.filter((path) => isHome(path) || path.split('/').some((name) => HEAVY_DIRS.has(name)));
  const really = await ignoredAmong(cwd, asked);
  const notIgnored = new Set(asked.filter((path) => !really.has(path)));
  for (const entry of entries) {
    const path = entry.replace(/\/$/, '');
    const name = path.slice(path.lastIndexOf('/') + 1);
    // A link to a folder (`node_modules` of another worktree) comes as a file: only one named like a folder is looked at.
    const dir = entry.endsWith('/') || (HEAVY_DIRS.has(name) && (await isDirectory(join(cwd, path))));
    const kind: ClosedKind = !notIgnored.has(entry) ? 'ignored' : isHome(path) ? 'plain' : 'heavy';
    if (dir) closed.push({ path, kind });
    else if (kind === 'ignored') ignored.push(path);
    else files.add(path);
  }
  return capped([...files], ignored, closed, false);
}

/** Sorted, and no more than `MAX_FILES` in all, the files first. */
function capped(files: string[], ignored: string[], closed: FilesTree['closed'], truncated: boolean): FilesTree {
  let room = MAX_FILES;
  const take = <T>(list: T[]): T[] => {
    const kept = list.slice(0, room);
    room -= kept.length;
    return kept;
  };
  const over = files.length + ignored.length + closed.length > MAX_FILES;
  return { files: take(files).sort(), closed: take(closed), ignored: take(ignored).sort(), truncated: truncated || over };
}

/**
 * The tree of a folder outside git, shallow folders first, within a time budget. Dotfiles are in it. Heavy folders are
 * closed, and so are the home folder's dot folders and the ones macOS guards with a privacy prompt. A folder the walk
 * has no time left for is closed too, rather than missing.
 */
export async function walkTree(root: string, options: { budgetMs?: number; home?: string } = {}): Promise<FilesTree> {
  const deadline = Date.now() + (options.budgetMs ?? WALK_BUDGET_MS);
  const home = options.home ?? homedir();
  const rel = (full: string) => (sep === '/' ? relative(root, full) : relative(root, full).split(sep).join('/'));
  const files: string[] = [];
  const closed: FilesTree['closed'] = [];
  let level = [root];
  for (let depth = 0; level.length; depth++) {
    const next: string[] = [];
    for (const dir of level) {
      // The folder asked for is always read, or there would be nothing to open.
      if (dir !== root && (depth > WALK_DEPTH || files.length >= MAX_FILES || Date.now() > deadline)) {
        closed.push({ path: rel(dir), kind: 'plain' });
        continue;
      }
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (NEVER_SHOWN.has(entry.name)) continue;
        const full = join(dir, entry.name);
        if (entry.isFile()) files.push(rel(full));
        else if (!entry.isDirectory()) continue;
        else if (HEAVY_DIRS.has(entry.name)) closed.push({ path: rel(full), kind: 'heavy' });
        else if (dir === home && (HOME_SKIP_DIRS.has(entry.name) || entry.name.startsWith('.'))) closed.push({ path: rel(full), kind: 'plain' });
        else next.push(full);
      }
    }
    level = next;
  }
  return capped(files, [], closed, false);
}

const isDirectory = (path: string): Promise<boolean> => stat(path).then((info) => info.isDirectory(), () => false);

/** A folder's tree for the Files panel: what `FileIndex.list` has, the ignored files, and the folders left closed. */
export async function listTree(cwd: string, home = homedir()): Promise<FilesTree> {
  return (await gitTree(cwd, home)) ?? (await walkTree(cwd, { home }));
}

/**
 * One level of a folder the tree left closed: `path` is relative to `cwd`, with `/`. Nothing deeper is read. NOT_FOUND
 * for a path that leads out of `cwd`, into `.git`, or to no folder.
 */
export async function readFolder(cwd: string, path: string): Promise<FilesFolder> {
  const parts = path === '' ? [] : path.split('/');
  const dir = join(cwd, ...parts);
  if (parts.some((part) => part === '' || part === '.' || part === '..' || NEVER_SHOWN.has(part)) || !isSameOrInside(dir, cwd)) throw new RpcError('NOT_FOUND', `Not a folder of this project: ${path}`);
  let found;
  try {
    found = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') throw new RpcError('NOT_FOUND', `Not a folder any more: ${path}`);
    throw new RpcError('INTERNAL', code === 'EPERM' || code === 'EACCES' ? `Seshboard may not read ${path}` : `Couldn't read ${path}: ${(error as Error).message}`);
  }
  const listed = found.filter((entry) => !NEVER_SHOWN.has(entry.name) && (entry.isDirectory() || entry.isFile() || entry.isSymbolicLink()));
  const kept = listed.slice(0, MAX_FOLDER_ENTRIES);
  // pnpm's node_modules is links to folders: what a link leads to says how it shows.
  const entries = await Promise.all(kept.map(async (entry) => ({ name: entry.name, dir: entry.isSymbolicLink() ? await isDirectory(join(dir, entry.name)) : entry.isDirectory() })));
  const ignored = await ignoredAmong(dir, entries.map((entry) => entry.name));
  return {
    entries: entries.map((entry) => ({ ...entry, kind: ignored.has(entry.name) ? 'ignored' : entry.dir && HEAVY_DIRS.has(entry.name) ? 'heavy' : 'plain' })),
    truncated: listed.length > kept.length,
  };
}

/**
 * The trees, kept for a moment so two windows coming back at once ask git once. A listing that took long (the home
 * folder) is kept longer, up to 30 seconds, as `FileIndex` keeps its list.
 */
export class TreeListings {
  private readonly cache = new Map<string, { until: number; tree: Promise<FilesTree> }>();
  private readonly read: (cwd: string) => Promise<FilesTree>;

  constructor(read: (cwd: string) => Promise<FilesTree> = listTree) {
    this.read = read;
  }

  tree(cwd: string): Promise<FilesTree> {
    const hit = this.cache.get(cwd);
    if (hit && Date.now() < hit.until) return hit.tree;
    const started = Date.now();
    const entry = { until: Infinity, tree: this.read(cwd) };
    this.cache.set(cwd, entry);
    entry.tree.then(
      () => (entry.until = Date.now() + Math.min(30_000, (Date.now() - started) * 20)),
      () => this.cache.delete(cwd),
    );
    return entry.tree;
  }
}
