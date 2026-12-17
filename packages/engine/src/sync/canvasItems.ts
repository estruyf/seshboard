import { existsSync, lstatSync, readdirSync, rmSync, statSync, type Dirent } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { ItemFiles, SyncItem } from './itemFormat.ts';
import { MAX_BUNDLE_BYTES, MAX_FILE_BYTES, readTextFile, writeSynced, type ItemProfiles, type ItemSource, type LocalRead, type SyncTrash, type WatchedDir, type WriteOutcome } from './itemSources.ts';
import { holdIfSecret } from './heldItems.ts';
import { profileOfEntry, withProfile } from './profileMap.ts';

/*
 * Your canvases (docs/canvases.md, #384) as sync items: one item per canvas in your canvases folder, with its text
 * files (`canvas.mjs`, its own files, `settings.json`, `icon.svg`). Trust, On, Stop when idle, the activity bar and
 * `ctx.dataDir` stay on each computer; so do `node_modules` and anything that is not text or is too large.
 *
 * Paths never sync: a project in `settings.json` goes out as `seshboard-project:<project id>` (the id sync's project
 * linker knows it by), and comes in as this computer's folder for that project. A project that is not here stays
 * `seshboard-project:…` in the file, which the canvas host reads as "not on this computer".
 */

export const CANVAS_PREFIX = 'canvas/';
/** The folder name of one of your canvases, as the canvas host accepts it (`CANVAS_ID`). */
const CANVAS_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const ENTRY = 'canvas.mjs';
const SETTINGS = 'settings.json';
/** A project's folder in a synced settings.json: this, then the project id. */
export const PROJECT_REF = 'seshboard-project:';
/** Folders never synced inside a canvas: dependencies, caches, Git's own. Hidden files and folders stay too. */
const SKIP_DIRS = new Set(['node_modules', '__pycache__', '.venv', 'venv', 'dist', 'build', '.cache']);
const DEPTH = 6;

/** The item id of one of your canvases, by its folder's name. */
export const canvasItemId = (name: string) => `${CANVAS_PREFIX}${name}`;
/** The folder name an item id is for, or null for one that is not a canvas this build can write. */
export function canvasNameOf(id: string): string | null {
  if (!id.startsWith(CANVAS_PREFIX)) return null;
  const name = id.slice(CANVAS_PREFIX.length);
  return CANVAS_NAME.test(name) ? name : null;
}

/** Whether a path inside a canvas is one sync may read or write: no `..`, nothing hidden, no skipped folder. */
export function syncablePath(rel: string): boolean {
  const parts = rel.split('/');
  if (parts.length > DEPTH + 1) return false;
  return parts.every((part) => part !== '' && part !== '..' && !part.startsWith('.')) && !parts.slice(0, -1).some((part) => SKIP_DIRS.has(part));
}

const mtime = (path: string) => {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
};

/**
 * The files of a canvas that sync, by path inside it (with `/`): real text files, each at most `MAX_FILE_BYTES`, up to
 * `MAX_BUNDLE_BYTES` in all (`over`: some were left out for that). Links are never followed.
 */
export function canvasFiles(root: string): { files: Map<string, { path: string; text: string }>; modified: number; over: boolean } {
  const files = new Map<string, { path: string; text: string }>();
  let modified = 0;
  let bytes = 0;
  let over = false;
  const go = (folder: string, rel: string, level: number) => {
    let entries: Dirent[];
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.')) continue;
      const path = join(folder, entry.name);
      const inside = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (level < DEPTH && !SKIP_DIRS.has(entry.name)) go(path, inside, level + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      const text = readTextFile(path);
      if (text === null) continue;
      const size = Buffer.byteLength(text);
      if (size > MAX_FILE_BYTES) continue;
      if (bytes + size > MAX_BUNDLE_BYTES) {
        over = true;
        continue;
      }
      bytes += size;
      files.set(inside, { path, text });
      modified = Math.max(modified, mtime(path));
    }
  };
  go(root, '', 0);
  return { files, modified, over };
}

/** How sync names projects: a folder's project id (sync's linker), and the folder of a project id here. */
export interface CanvasProjectIds {
  idOf(folder: string): string | null;
  folderOf(projectId: string): string | null;
}

type Json = Record<string, unknown>;
const parse = (text: string): Json | null => {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null;
  } catch {
    return null;
  }
};
const projectList = (settings: Json): Json[] | null => (Array.isArray(settings.projects) ? (settings.projects.filter((p) => p && typeof p === 'object') as Json[]) : null);

/**
 * A canvas's settings.json as it syncs: each project's folder as `seshboard-project:<id>`, by sync's project id for the
 * folder, else its git remote. Text that is not a settings object syncs as it is. Pure.
 */
export function settingsOut(text: string, ids: CanvasProjectIds): string {
  const settings = parse(text);
  const projects = settings ? projectList(settings) : null;
  if (!settings || !projects) return text;
  settings.projects = projects.map((project) => {
    const folder = typeof project.folder === 'string' ? project.folder : '';
    const remote = typeof project.remote === 'string' ? project.remote : null;
    if (folder.startsWith(PROJECT_REF)) return { ...project, folder };
    const id = (isAbsolute(folder) ? ids.idOf(folder) : null) ?? (remote ? remote.toLowerCase() : null);
    return { ...project, folder: `${PROJECT_REF}${id ?? ''}` };
  });
  return `${JSON.stringify(settings, null, 2)}\n`;
}

/**
 * A synced settings.json as this computer writes it: each `seshboard-project:<id>` becomes this computer's folder for
 * that project; one that is not here keeps the folder this computer had for it (same id or remote), else stays as it
 * came, "not on this computer". Pure.
 */
export function settingsIn(text: string, current: string | null, ids: CanvasProjectIds): string {
  const settings = parse(text);
  const projects = settings ? projectList(settings) : null;
  if (!settings || !projects) return text;
  const mine = (current ? projectList(parse(current) ?? {}) : null) ?? [];
  settings.projects = projects.map((project, index) => {
    const folder = typeof project.folder === 'string' ? project.folder : '';
    if (!folder.startsWith(PROJECT_REF)) return project;
    const id = folder.slice(PROJECT_REF.length);
    const here = id ? ids.folderOf(id) : null;
    if (here) return { ...project, folder: here };
    const remote = typeof project.remote === 'string' ? project.remote : null;
    const placed = (p: Json | undefined): p is Json & { folder: string } => typeof p?.folder === 'string' && isAbsolute(p.folder);
    // A project with neither an id nor a remote (a folder sync doesn't know) is matched by its place in the list.
    const same = mine[index];
    const kept = id || remote ? mine.find((p) => placed(p) && ((id && ids.idOf(p.folder) === id) || (remote !== null && p.remote === remote))) : placed(same) && !same.remote ? same : undefined;
    return kept ? { ...project, folder: kept.folder } : project;
  });
  return `${JSON.stringify(settings, null, 2)}\n`;
}

export interface CanvasSourceOptions {
  /** Your canvases folder now, or null without one. */
  folder(): string | null;
  projects: CanvasProjectIds;
  trash: SyncTrash;
  /** The profile its message box starts sessions with, as the sync names it and back (`ProfileMatches`). */
  profiles?: ItemProfiles;
  /** A canvas came in or went: the canvas lists read the folder again. */
  changed(folder: string): void;
}

/** Your canvases folder as sync items, one per canvas. */
export class CanvasSource implements ItemSource {
  readonly prefix = CANVAS_PREFIX;

  constructor(private readonly o: CanvasSourceOptions) {}

  /** The folder, when it is there and not a Git repository you sync yourself (two syncs of one canvas clash). */
  private root(): string | null {
    const folder = this.o.folder();
    if (!folder || !existsSync(folder)) return null;
    return existsSync(join(folder, '.git')) ? null : folder;
  }

  /** Without the folder, nothing of it is read as deleted: its items are out of scope until it is back. */
  owns(id: string): boolean {
    return id.startsWith(CANVAS_PREFIX) && this.root() !== null;
  }

  async read(): Promise<LocalRead> {
    const out: LocalRead = { items: [], held: [], skipped: [] };
    const folder = this.o.folder();
    if (folder && existsSync(join(folder, '.git'))) {
      out.held.push({ id: CANVAS_PREFIX, label: 'Your canvases', reason: 'Your canvases folder is a Git repository you sync yourself. Two syncs of one canvas clash' });
      return out;
    }
    const root = this.root();
    if (!root) return out;
    let names: string[];
    try {
      names = readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && CANVAS_NAME.test(entry.name))
        .map((entry) => entry.name);
    } catch {
      return out;
    }
    for (const name of names) {
      const dir = join(root, name);
      if (!isRealFile(join(dir, ENTRY))) continue;
      const id = canvasItemId(name);
      const { files: found, modified } = canvasFiles(dir);
      const files: ItemFiles = {};
      for (const [rel, { text }] of found) files[rel] = rel === SETTINGS ? this.withProfileIn(settingsOut(text, this.o.projects), (p) => this.o.profiles?.out(p) ?? p) : text;
      const item = { id, label: `Canvas ${name}`, files, modified };
      const held = holdIfSecret(item, dir);
      if (held) out.held.push(held);
      else out.items.push(item);
    }
    return out;
  }

  async write(item: SyncItem): Promise<WriteOutcome> {
    if (!item.files) return this.remove(item.id);
    const name = canvasNameOf(item.id);
    const root = this.root();
    if (!name || !root) return { deferred: 'Your canvases folder is not here' };
    if (!(ENTRY in item.files)) return { deferred: 'It has no canvas.mjs' };
    const dir = join(root, name);
    // Files of it that sync would read and the item lacks go to the Trash; the rest of the folder stays as it is.
    if (existsSync(dir)) {
      const extra = [...canvasFiles(dir).files].filter(([rel]) => !(rel in item.files!)).map(([, file]) => file.path);
      if (extra.length) await this.o.trash(extra, { syncFolder: root, syncKind: 'canvas' });
    }
    const before = this.profileOf(dir);
    this.writeFiles(dir, item.files, item.updatedAt, item);
    this.o.profiles?.came(item, before, this.profileOf(dir));
    this.o.changed(root);
    return {};
  }

  async remove(id: string): Promise<WriteOutcome> {
    const name = canvasNameOf(id);
    const root = this.root();
    if (!name || !root) return {};
    const dir = join(root, name);
    if (existsSync(dir)) {
      await this.o.trash([dir], { syncFolder: root, syncKind: 'canvas' });
      this.o.changed(root);
    }
    return {};
  }

  /**
   * Keep both: another device's version of a canvas as a canvas of its own, `<name>-<device>`, which asks for trust
   * before it runs. Returns the new item id.
   */
  async writeCopy(item: SyncItem, from: string): Promise<string> {
    const name = canvasNameOf(item.id);
    const root = this.root();
    if (!name || !root || !item.files) throw new Error('That canvas cannot be copied here.');
    const copy = copyName(name, from, (candidate) => existsSync(join(root, candidate)));
    this.writeFiles(join(root, copy), item.files, item.updatedAt, item);
    this.o.changed(root);
    return canvasItemId(copy);
  }

  /** A version of a canvas in a folder of its own, outside your canvases folder (Ask the agent to merge reads it there). */
  writeAside(item: SyncItem, dir: string): void {
    if (!item.files) return;
    rmSync(dir, { recursive: true, force: true });
    this.writeFiles(dir, item.files, item.updatedAt, item);
  }

  private writeFiles(dir: string, files: ItemFiles, at: number, item: SyncItem): void {
    for (const [rel, text] of Object.entries(files)) {
      if (!syncablePath(rel)) continue;
      const path = join(dir, ...rel.split('/'));
      writeSynced(path, rel === SETTINGS ? this.withProfileIn(settingsIn(text, readTextFile(path), this.o.projects), (p) => this.o.profiles?.in(p, item) ?? p) : text, at);
    }
  }

  /** settings.json with another profile for its sessions; the text as it is when it names none, or nothing changes. */
  private withProfileIn(text: string, map: (profileId: string) => string): string {
    const settings = parse(text);
    if (!settings) return text;
    const next = withProfile('canvas', settings, map);
    return next === settings ? text : `${JSON.stringify(next, null, 2)}\n`;
  }

  private profileOf(dir: string): string | null {
    return profileOfEntry('canvas', parse(readTextFile(join(dir, SETTINGS)) ?? ''));
  }

  /** The canvases whose settings name a profile, for `ProfileMatches`: each with a way to give it this device's own id. */
  profileEntries(): Array<{ itemId: string; label: string; profileId: string; set(next: string): void }> {
    const root = this.root();
    if (!root) return [];
    let names: string[];
    try {
      names = readdirSync(root, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() && CANVAS_NAME.test(entry.name) ? [entry.name] : []));
    } catch {
      return [];
    }
    return names.flatMap((name) => {
      const path = join(root, name, SETTINGS);
      const profileId = this.profileOf(join(root, name));
      if (!profileId || !isRealFile(path)) return [];
      const set = (next: string) => {
        const text = readTextFile(path);
        // With the time it had: the sync's version says the same, so this is no change of yours.
        if (text !== null) writeSynced(path, this.withProfileIn(text, () => next), statSync(path).mtimeMs);
      };
      return [{ itemId: canvasItemId(name), label: `Canvas ${name}`, profileId, set }];
    });
  }

  /** The folder (a canvas added or taken away) and each canvas's own folder and the folders in it, one level each. */
  watchDirs(): WatchedDir[] {
    const root = this.root();
    if (!root) return [];
    const dirs: WatchedDir[] = [{ dir: root }];
    try {
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory() || !CANVAS_NAME.test(entry.name)) continue;
        const dir = join(root, entry.name);
        dirs.push({ dir });
        for (const inner of readdirSync(dir, { withFileTypes: true })) {
          if (inner.isDirectory() && !inner.name.startsWith('.') && !SKIP_DIRS.has(inner.name)) dirs.push({ dir: join(dir, inner.name) });
        }
      }
    } catch {
      // A folder that went while it was read: the next sync looks again.
    }
    return dirs;
  }
}

const isRealFile = (path: string) => {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
};

/** Whether an item is one of your canvases. */
export const isCanvasItem = (id: string) => id.startsWith(CANVAS_PREFIX);

/**
 * Whether two versions of a canvas differ in more than `settings.json`: in code, which waits for you to choose. A
 * clash in `settings.json` alone merges field by field, as it is data. Pure.
 */
export function canvasCodeDiffers(a: ItemFiles, b: ItemFiles): boolean {
  for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (name !== SETTINGS && a[name] !== b[name]) return true;
  }
  return false;
}

/** A free folder name for a copy of a canvas: `<name>-<from>`, then `-2`, `-3`, within the 40 characters a name has. Pure. */
export function copyName(name: string, from: string, taken: (candidate: string) => boolean): string {
  const slug = from.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'other';
  const base = `${name}-${slug}`.slice(0, 36).replace(/-+$/, '');
  if (!taken(base)) return base;
  for (let n = 2; ; n++) if (!taken(`${base}-${n}`)) return `${base}-${n}`;
}
