import { execFile } from 'node:child_process';
import { readdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { isLocalAbsolutePath, isSameOrInside, RpcError, type NearPlaces } from '@seshboard/protocol';
import { GIT_SETTINGS, gitProgram } from '../git/gitChanges.ts';

/** The most files a folder's listing holds. */
export const MAX_FILES = 50_000;
const CACHE_MS = 30_000;
/** The most folders outside the session's own that one path is looked for in: the conversation's first, then its subagents'. */
const MAX_FOLDERS = 100;
/** How long a folder outside git may be walked for one listing. */
const WALK_BUDGET_MS = 1_500;
/** Dependencies, build output and caches, left out of a listing outside git. */
export const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'out', 'build', '.next', '.turbo', '.cache', 'coverage', '.venv', '__pycache__']);
/** Never in the Files panel: git's own folder, and what Finder and Explorer leave behind. */
export const NEVER_SHOWN = new Set(['.git', '.DS_Store', 'Thumbs.db']);
/** Whether any part of `path` (with `/`) is never shown. */
export const neverShown = (path: string): boolean => path.split('/').some((name) => NEVER_SHOWN.has(name));
/** Folders in the home folder that are huge, or that macOS guards with a privacy prompt. */
export const HOME_SKIP_DIRS = new Set(['Library', 'Desktop', 'Documents', 'Downloads', 'Pictures', 'Movies', 'Music']);

function gitFiles(cwd: string): Promise<string[] | null> {
  const file = gitProgram();
  if (!file) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile(
      file,
      [...GIT_SETTINGS, 'ls-files', '--cached', '--others', '--exclude-standard', '-z'],
      { cwd, maxBuffer: 64 * 1024 * 1024, timeout: 5000 },
      (error, stdout) => resolve(error ? null : stdout.split('\0').filter(Boolean).slice(0, MAX_FILES)),
    );
  });
}

/**
 * Lists files under a folder that isn't a git checkout, shallow folders first, so a big folder (the home
 * folder, Documents) gives its nearest files within the time budget instead of blocking the engine.
 * In the home folder, Library and the folders macOS guards with a privacy prompt are skipped: they are
 * huge or would ask for access, and are never what an @-mention there is after.
 */
export async function walk(root: string, options: { budgetMs?: number; home?: string } = {}): Promise<string[]> {
  const deadline = Date.now() + (options.budgetMs ?? WALK_BUDGET_MS);
  const home = options.home ?? homedir();
  const out: string[] = [];
  let level = [root];
  for (let depth = 0; depth <= 8 && level.length && out.length < MAX_FILES; depth++) {
    const next: string[] = [];
    for (const dir of level) {
      if (out.length >= MAX_FILES || Date.now() > deadline) return out;
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (entry.name.startsWith('.') && entry.name !== '.github') continue;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!SKIP_DIRS.has(entry.name) && !(dir === home && HOME_SKIP_DIRS.has(entry.name))) next.push(full);
        } else if (entry.isFile() && out.length < MAX_FILES) {
          // With `/` on Windows too, as git lists them and the UI expects.
          out.push(sep === '/' ? relative(root, full) : relative(root, full).split(sep).join('/'));
        }
      }
    }
    level = next;
  }
  return out;
}

/**
 * Scores `path` against `query` as a subsequence match. Higher is better;
 * null means no match. Basename hits, consecutive runs and segment starts win.
 */
export function fuzzyScore(path: string, query: string): number | null {
  if (!query) return 0;
  const p = path.toLowerCase();
  const q = query.toLowerCase();
  const base = p.slice(p.lastIndexOf('/') + 1);
  if (base === q) return 1000;
  if (base.startsWith(q)) return 800 - base.length;
  if (p.includes(q)) return 600 - p.length;
  let score = 0;
  let pi = 0;
  let run = 0;
  for (const ch of q) {
    const found = p.indexOf(ch, pi);
    if (found === -1) return null;
    run = found === pi ? run + 1 : 0;
    score += 1 + run * 2 + (found === 0 || p[found - 1] === '/' || p[found - 1] === '-' || p[found - 1] === '_' ? 3 : 0);
    pi = found + 1;
  }
  return score - p.length * 0.01;
}

/** The `limit` files that match `query` best, best first. */
export function bestMatches(files: readonly string[], query: string, limit: number): string[] {
  const scored: Array<{ path: string; score: number }> = [];
  for (const path of files) {
    const score = fuzzyScore(path, query.trim());
    if (score !== null) scored.push({ path, score });
  }
  scored.sort((a, b) => b.score - a.score || a.path.length - b.path.length);
  return scored.slice(0, limit).map((s) => s.path);
}

/** A listing as a tree shows it: a file in a merge conflict once, and no repository inside this one, which git names as `folder/`. */
function shownFiles(files: readonly string[]): { files: string[]; truncated: boolean } {
  return { files: [...new Set(files)].filter((path) => !path.endsWith('/') && !neverShown(path)).sort(), truncated: files.length >= MAX_FILES };
}

/** File lists per folder for @-mentions; git-aware, cached briefly so typing stays instant. */
export class FileIndex {
  private readonly cache = new Map<string, { at: number; read: Promise<{ files: string[]; walked: boolean }> }>();

  /**
   * Every file of the folder, relative to `cwd`, sorted, for the Files panel's tree without ignored files. `truncated` when the listing
   * stopped at `MAX_FILES`.
   */
  async listAll(cwd: string): Promise<{ files: string[]; truncated: boolean }> {
    return shownFiles((await this.read(cwd)).files);
  }

  /**
   * The same for another computer. `checkout`: the folder is in a git checkout, where only git knows what it ignores: when
   * git can't list it, neither can this. `fresh` reads it again, for a list asked for because files changed.
   */
  async listShared(cwd: string, options: { checkout: boolean; fresh: boolean }): Promise<{ files: string[]; truncated: boolean }> {
    if (options.fresh) this.cache.delete(cwd);
    const { files, walked } = await this.read(cwd);
    if (walked && options.checkout) {
      // Not kept: the next one asks git again.
      this.cache.delete(cwd);
      throw new RpcError('UNAVAILABLE', 'Git could not list the files of this folder. Try again in a moment.');
    }
    return shownFiles(files);
  }

  /** The folder's files, relative to `cwd`, cached for a while. */
  async list(cwd: string): Promise<string[]> {
    return (await this.read(cwd)).files;
  }

  /** `walked`: git gave no list, so ignored files are in it. */
  private read(cwd: string): Promise<{ files: string[]; walked: boolean }> {
    const hit = this.cache.get(cwd);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.read;
    const read = gitFiles(cwd).then(async (git) => ({ files: git ?? (await walk(cwd)), walked: git === null }));
    this.cache.set(cwd, { at: Date.now(), read });
    return read;
  }

  /** Something changed in `path`: the lists it is in, or that are in it, are read again. */
  forget(path: string): void {
    for (const cwd of this.cache.keys()) if (isSameOrInside(path, cwd) || isSameOrInside(cwd, path)) this.cache.delete(cwd);
  }

  async search(cwd: string, query: string, limit: number): Promise<string[]> {
    return bestMatches(await this.list(cwd), query, limit);
  }

  /**
   * The files or folders that `paths` name, as absolute paths, or null where none exists. A path is
   * absolute, `~/…` or relative to `cwd`. Claude often names a file from deeper in the project
   * (`suggestions.ts`, `search/suggestions.ts`): a relative path that isn't under `cwd` is looked up
   * in the folder's file list, and used when exactly one file ends with it. One that isn't there either may be of
   * another repository the session worked in: `near` says where that was. Only when that has none either, `nearAgents` (asked
   * once) says where its subagents worked: a second copy one of them saw takes no link away. A folder in another checkout of the
   * session's own repository (`otherCheckout`) doesn't count: it has a copy of nearly every path, also of one deleted here.
   */
  async resolve(
    cwd: string | null,
    paths: string[],
    { near, nearAgents, otherCheckout = () => false, home = homedir() }: { near?: NearPlaces; nearAgents?: () => Promise<NearPlaces[]>; otherCheckout?: (folder: string) => boolean; home?: string } = {},
  ): Promise<Array<string | null>> {
    // Only a local path is looked at: on Windows, looking at `\\server\share\…` (which Claude may print, or a
    // transcript may hold) connects to that server and sends it the user's Windows login.
    const fullPath = (written: string): string | null => {
      // Git Bash on Windows writes `C:\Users` as `/c/Users`.
      const path = sep === '\\' ? written.replace(/^\/([a-z])(?:\/|$)/i, '$1:/') : written;
      const homeRelative = path.startsWith('~/') || (sep === '\\' && path.startsWith('~\\'));
      const full = path === '~' ? home : homeRelative ? join(home, path.slice(2)) : isAbsolute(path) ? normalize(path) : cwd ? resolve(cwd, path) : null;
      return full && isLocalAbsolutePath(full, process.platform) ? full : null;
    };
    const fullPaths = (list: readonly string[]) => [...new Set(list.map(fullPath).filter((path) => path !== null))];
    const places = (all: readonly NearPlaces[]): NearPlaces => ({ files: fullPaths(all.flatMap((place) => place.files)), folders: fullPaths(all.flatMap((place) => place.folders)).slice(0, MAX_FOLDERS) });
    const own = places(near ? [near] : []);
    let asked: Promise<NearPlaces> | null = null;
    const agents = () => (asked ??= Promise.resolve(nearAgents?.() ?? []).then(places));
    /** The one file that fits `wanted` in those places, null when several do and undefined when none does. */
    const findIn = async ({ files, folders }: NearPlaces, wanted: string): Promise<string | null | undefined> => {
      const opened = files.filter((file) => withSlashes(file).endsWith(`/${wanted}`));
      const candidates = [...opened, ...folders.map((folder) => join(folder, wanted))];
      const real = await Promise.all(
        candidates.map(async (file, i) => {
          const found = await realpath(file).catch(() => null);
          // Asked only for a folder that is there: the answer for one a command is still to make would be remembered.
          return found && i >= opened.length && otherCheckout(folders[i - opened.length]!) ? null : found;
        }),
      );
      // Two files that fit: no guess. One file written in two ways (a symlink, `Repo` and `repo` on a Mac) is one.
      const there = new Set(real.filter((file) => file !== null));
      if (there.size !== 1) return there.size ? null : undefined;
      return candidates[real.findIndex((file) => file !== null)]!;
    };
    return Promise.all(
      paths.map(async (path) => {
        const direct = fullPath(path);
        if (direct && (await exists(direct))) return direct;
        if (path.startsWith('~') || isAbsolute(path)) return null;
        // The file list uses `/`; Claude may name a file with `\` on Windows.
        const wanted = withSlashes(path);
        // `./a.ts` and `../a.ts` say which folder they mean.
        if (wanted.split('/').some((part) => part === '.' || part === '..')) return null;
        if (cwd) {
          const matches = (await this.list(cwd)).filter((file) => file === wanted || file.endsWith(`/${wanted}`));
          if (matches.length) return matches.length === 1 ? join(cwd, matches[0]!) : null;
        }
        const found = await findIn(own, wanted);
        return found !== undefined ? found : ((await findIn(await agents(), wanted)) ?? null);
      }),
    );
  }
}

/** A path of this platform with `/`, as the file list has them. */
const withSlashes = (path: string): string => (sep === '/' ? path : path.split(sep).join('/'));

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);
