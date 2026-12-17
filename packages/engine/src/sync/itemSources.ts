import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync, type Dirent } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { blockBody, blockLine, withBlock, withoutBlock } from '../memory/personal.ts';
import { CODEX_MARKERS } from '../memory/sharedMemory.ts';
import type { ItemFiles, SyncItem } from './itemFormat.ts';
import type { LocalItem } from './reconcile.ts';
import { fillJson, fillToml, serverOf, stripJson, stripToml } from './syncSecrets.ts';
import { sameJsonText } from './jsonMerge.ts';
import type { SecretVault } from './secretVault.ts';
import { holdIfSecret, type HeldItem } from './heldItems.ts';

/**
 * Where items come from and go to on this device. Each source answers for the ids under its `prefix` (a tool's
 * profile, the personal memory folder, Seshboard's own settings): it lists what is here, writes what another device
 * synced, and takes an item off this device.
 */

/** A session that must restart to see a change (docs/device-sync.md: new settings reach sessions after a restart). */
export interface RestartScope {
  provider: 'claude' | 'codex' | 'copilot';
  /** The profile whose sessions read the change; null: every profile (Seshboard's own settings). */
  profileId: string | null;
  /** Only sessions in this project; null: every project. */
  projectRoot: string | null;
}

export interface LocalRead {
  items: LocalItem[];
  /** Items here that can't be synced as they are (a token in the text), with why: they stay here until fixed or included. */
  held: HeldItem[];
  /** Items here that this source can't sync now (a project not linked here): left out, never read as deleted. */
  skipped: string[];
  /** The start of ids this source can't read now (a folder that is a broken link): left out like `skipped`. */
  skippedUnder?: string[];
  /** Settings files whose tokens were taken out before they sync, with the MCP servers (or settings) they belong to. */
  tokens?: Array<{ id: string; label: string; servers: string[] }>;
}

/** A folder to watch, and (when given) the only files in it whose changes count. */
export interface WatchedDir {
  dir: string;
  files?: readonly string[];
}

export interface WriteOutcome {
  /** The item couldn't be written now (a Codex session runs on the profile; its project isn't here): tried again later. */
  deferred?: string;
  /** Tokens this device has no value for: the setting is written with the placeholder, and it is a thing to fix here. */
  missingSecrets?: string[];
  /** Sessions that need a restart to use it; none for memory. */
  restart?: RestartScope;
}

export interface ItemSource {
  /** The ids it answers for start with this. */
  readonly prefix: string;
  /** A tool's profile: its config folder, and the profile it is. */
  readonly folder?: { path: string; profileId: string };
  /** Whether it answers for an id now, when the prefix alone doesn't say (a project linked here or not). */
  owns?(id: string): boolean;
  read(): Promise<LocalRead>;
  write(item: SyncItem): Promise<WriteOutcome>;
  /** Takes the item off this device (moved aside, never deleted). */
  remove(id: string): Promise<WriteOutcome>;
  /** Folders whose changes mean a sync soon (watched, not recursively), and the only file names that count there. */
  watchDirs?(): WatchedDir[];
}

/** Turns the profile in a synced entry into this device's own and back (`ProfileMatches`), so a profile's id never syncs. */
export interface ItemProfiles {
  out(profileId: string): string;
  in(profileId: string, item: SyncItem): string;
  /** An item came in: the profile it had here before and has now, so it is known who chose it. */
  came(item: SyncItem, before: string | null, after: string | null): void;
}

/** One file is skipped past this size, and a skill past this in total: sync is for settings and text, not data. */
export const MAX_FILE_BYTES = 256 * 1024;
export const MAX_BUNDLE_BYTES = 2 * 1024 * 1024;

/** Text, or null for a file that isn't (a NUL byte, or bytes that aren't UTF-8). */
export function readTextFile(path: string): string | null {
  let buffer: Buffer;
  try {
    buffer = readFileSync(path);
  } catch {
    return null;
  }
  if (buffer.includes(0)) return null;
  const text = buffer.toString('utf8');
  return Buffer.from(text, 'utf8').equals(buffer) ? text : null;
}

const mtime = (path: string) => {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
};

/** Folders never synced inside a skill: dependencies, caches, Git's own. */
const SKIP_DIRS = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', 'dist', 'build', '.cache']);

/**
 * How sync takes a file or a skill's folder off this device: to the Trash, through main (`trashGuard.ts`'s sync scope
 * checks it is a file sync owns in that folder). Never deleted outright; the sync's history keeps the version too.
 * `folder` is the tool's config folder, the memory folder or your canvases folder the path is in, `kind` says which.
 */
export type SyncTrash = (paths: string[], scope: { syncFolder: string; syncKind: 'claude' | 'codex' | 'copilot' | 'memory' | 'canvas' }) => Promise<void>;

/** Writes a file and gives it the change's time, so the next read sees the time it was made, not when it came in. */
export function writeSynced(path: string, text: string, at: number): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  try {
    const when = new Date(at);
    utimesSync(path, when, when);
  } catch {
    // The time is a nicety.
  }
}

/** What one entry of a tool's folder syncs. */
export type ToolEntry =
  /** One file. `json` and `toml` have their tokens taken out; `claude-md` leaves Seshboard's memory block here. */
  | { type: 'file'; path: string; format: 'text' | 'json' | 'toml' | 'claude-md' | 'codex-md'; restart: boolean }
  /** Each matching file in a folder (a few levels down) is an item: rules, agents, commands, memories. */
  | { type: 'tree'; dir: string; ext: readonly string[]; depth: number; restart: boolean; deferWhenBusy?: boolean; exclude?: readonly string[] }
  /** Each folder in a folder is one item with all its text files: skills. `exclude` names folders another app syncs. */
  | { type: 'bundles'; dir: string; restart: boolean; exclude?: readonly string[] };

export interface ToolFilesOptions {
  /** `claude/<sync as>/`. */
  prefix: string;
  provider: RestartScope['provider'];
  profileId: string;
  /** The profile's config folder. */
  home: string;
  entries: readonly ToolEntry[];
  vault: SecretVault;
  trash: SyncTrash;
  /** Whether writing `deferWhenBusy` entries must wait (a Codex session runs on the profile). */
  busy?: () => Promise<boolean>;
  /** Claude Code's plugin marketplaces (`plugins/known_marketplaces.json`) as an item of their own. */
  marketplaces?: boolean;
  /** The profile's name, on what is held back, so two profiles' `skills/x` can be told apart. */
  profileName?: string;
}

/** The text files of a folder, a few levels down, as `rel/path` (with `/`) → absolute path. Links are left out (`onLink` hears of them). */
function walk(dir: string, depth: number, accept: (name: string) => boolean, onLink?: (rel: string) => void): Map<string, string> {
  const out = new Map<string, string>();
  const go = (folder: string, level: number) => {
    let entries: Dirent[];
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.')) continue;
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        if (level < depth && !SKIP_DIRS.has(entry.name)) go(path, level + 1);
      } else if (entry.isFile() && accept(entry.name)) out.set(relative(dir, path).split(sep).join('/'), path);
      else if (entry.isSymbolicLink()) onLink?.(relative(dir, path).split(sep).join('/'));
    }
  };
  go(dir, 0);
  return out;
}

const MARKETPLACES = 'plugins/marketplaces';

/**
 * A tool's own folder (Claude Code's, Codex's or Copilot's config folder): the files its entries name, as items under
 * `prefix`. Logins, transcripts, databases and anything not named are never read.
 */
export class ToolFilesSource implements ItemSource {
  readonly prefix: string;
  readonly folder: { path: string; profileId: string };

  constructor(private readonly o: ToolFilesOptions) {
    this.prefix = o.prefix;
    this.folder = { path: o.home, profileId: o.profileId };
  }

  /** Everything under the prefix but the folders another app syncs (`skills/synced`), which this device neither reads nor writes. */
  owns(id: string): boolean {
    if (!id.startsWith(this.prefix)) return false;
    const rest = id.slice(this.prefix.length);
    return !this.o.entries.some((e) => e.type === 'bundles' && e.exclude?.some((name) => rest === `${e.dir}/${name}`));
  }

  watchDirs(): WatchedDir[] {
    // The config folder itself only for the files that sync: Claude Code writes its history and state there all the time.
    const files = this.o.entries.flatMap((e) => (e.type === 'file' ? [e.path] : []));
    return [{ dir: this.o.home, files: [...files, ...this.o.entries.flatMap((e) => (e.type === 'file' ? [] : [e.dir]))] }, ...this.o.entries.flatMap((e) => (e.type === 'file' ? [] : [{ dir: join(this.o.home, e.dir) }]))];
  }

  private trash(path: string): Promise<void> {
    return this.o.trash([path], { syncFolder: this.o.home, syncKind: this.o.provider });
  }

  /**
   * Whether this entry is the settings.json whose `extraKnownMarketplaces` stays on this device: the Plugin marketplaces
   * item syncs them (without this device's folders), and importing that item writes them here, so syncing them in
   * settings.json too would send each import back as a change of this device's.
   */
  private keepsMarketplaces(entry: ToolEntry): boolean {
    return !!this.o.marketplaces && entry.type === 'file' && entry.path === 'settings.json';
  }

  private restart(): RestartScope {
    return { provider: this.o.provider, profileId: this.o.profileId, projectRoot: null };
  }

  /** The entry an id is of, and its path inside the folder. */
  private locate(id: string): { entry: ToolEntry; rel: string } | null {
    const rest = id.slice(this.prefix.length);
    for (const entry of this.o.entries) {
      if (entry.type === 'file' && rest === entry.path) return { entry, rel: rest };
      if (entry.type !== 'file' && rest.startsWith(`${entry.dir}/`) && rest.length > entry.dir.length + 1) {
        const rel = rest.slice(entry.dir.length + 1);
        if (rel.split('/').some((part) => part === '..' || part === '' || part.startsWith('.'))) return null;
        if (entry.type === 'bundles' && (rel.includes('/') || entry.exclude?.includes(rel))) return null;
        return { entry, rel };
      }
    }
    return null;
  }

  async read(): Promise<LocalRead> {
    const out: LocalRead = { items: [], held: [], skipped: [] };
    // `root`: the folder the file names are in, so a hit can be opened.
    const add = (id: string, label: string, files: ItemFiles, modified: number, root: string) => {
      const item = { id, label, files, modified };
      const held = holdIfSecret(item, root);
      if (held) out.held.push(this.o.profileName ? { ...held, label: `${label} (${this.o.profileName})` } : held);
      else out.items.push(item);
    };
    for (const entry of this.o.entries) {
      if (entry.type === 'file') {
        const path = join(this.o.home, entry.path);
        const id = this.prefix + entry.path;
        const kind = fileKind(path);
        if (kind === 'none') continue;
        // A link to something that isn't a file (broken, a folder): left out, never read as deleted, so no tombstone
        // takes the file off the other devices.
        if (kind === 'other') {
          out.skipped.push(id);
          continue;
        }
        const text = readTextFile(path);
        if (text === null || Buffer.byteLength(text) > MAX_FILE_BYTES) continue;
        const name = basename(entry.path);
        if (entry.format === 'json' || entry.format === 'toml') {
          const stripped = entry.format === 'json' ? stripJson(text) : stripToml(text);
          if (!stripped) {
            // Not JSON (being written, or hand-broken): it waits here until it reads.
            out.skipped.push(id);
            continue;
          }
          this.o.vault.keep(id, stripped.secrets);
          if (stripped.secrets.length) (out.tokens ??= []).push({ id, label: entry.path, servers: [...new Set(stripped.secrets.map((s) => serverOf(s.pointer) ?? s.pointer.split(/[/.]/).filter(Boolean).pop() ?? s.pointer))] });
          const synced = this.keepsMarketplaces(entry) ? withoutKey(stripped.text, MARKETPLACES_KEY) : stripped.text;
          // A settings.json with only this device's marketplaces in it (the one a marketplace import made): nothing to sync.
          if (synced !== stripped.text && Object.keys(parseObject(synced) ?? {}).length === 0) continue;
          out.items.push({ id, label: entry.path, files: { [name]: synced }, modified: mtime(path) });
        } else add(id, entry.path, { [name]: entry.format === 'claude-md' ? withoutBlock(text) : entry.format === 'codex-md' ? withoutBlock(text, CODEX_MARKERS) : text }, mtime(path), dirname(path));
      } else if (brokenFolder(join(this.o.home, entry.dir))) {
        // A link whose folder isn't there now (a drive that is off): nothing in it was deleted.
        (out.skippedUnder ??= []).push(`${this.prefix}${entry.dir}/`);
      } else if (entry.type === 'tree') {
        // A file or folder that became a link: left out, and never read as deleted.
        const linked = (rel: string) => {
          out.skipped.push(`${this.prefix}${entry.dir}/${rel}`);
          (out.skippedUnder ??= []).push(`${this.prefix}${entry.dir}/${rel}/`);
        };
        for (const [rel, path] of walk(join(this.o.home, entry.dir), entry.depth, (n) => entry.ext.some((ext) => n.endsWith(ext)) && !entry.exclude?.includes(n), linked)) {
          const text = readTextFile(path);
          if (text === null || Buffer.byteLength(text) > MAX_FILE_BYTES) continue;
          add(`${this.prefix}${entry.dir}/${rel}`, `${entry.dir}/${rel}`, { [basename(rel)]: text }, mtime(path), dirname(path));
        }
      } else {
        let folders: Dirent[];
        try {
          const all = readdirSync(join(this.o.home, entry.dir), { withFileTypes: true });
          folders = all.filter((d) => d.isDirectory() && !d.name.startsWith('.') && !entry.exclude?.includes(d.name));
          // A skill that is a link (into another app's folder, a repository) stays this device's own: never read as deleted.
          for (const link of all) if (link.isSymbolicLink()) out.skipped.push(`${this.prefix}${entry.dir}/${link.name}`);
        } catch {
          folders = [];
        }
        for (const folder of folders) {
          const root = join(this.o.home, entry.dir, folder.name);
          const files: ItemFiles = {};
          let bytes = 0;
          let modified = 0;
          for (const [rel, path] of walk(root, 4, () => true)) {
            const text = readTextFile(path);
            if (text === null) continue;
            const size = Buffer.byteLength(text);
            if (size > MAX_FILE_BYTES || bytes + size > MAX_BUNDLE_BYTES) continue;
            bytes += size;
            files[rel] = text;
            modified = Math.max(modified, mtime(path));
          }
          if (Object.keys(files).length) add(`${this.prefix}${entry.dir}/${folder.name}`, `${entry.dir}/${folder.name}`, files, modified, root);
        }
      }
    }
    if (this.o.marketplaces) {
      const known = readMarketplaces(this.o.home);
      if (known) out.items.push({ id: this.prefix + MARKETPLACES, label: 'Plugin marketplaces', files: { 'marketplaces.json': known.text }, modified: known.modified });
    }
    return out;
  }

  async write(item: SyncItem): Promise<WriteOutcome> {
    if (!item.files) return this.remove(item.id);
    if (this.o.marketplaces && item.id === this.prefix + MARKETPLACES) return this.writeMarketplaces(item);
    const where = this.locate(item.id);
    if (!where) return { deferred: 'Not a file this device syncs' };
    const { entry, rel } = where;
    const restart = entry.restart ? { restart: this.restart() } : {};
    if (entry.type === 'tree' && entry.deferWhenBusy && (await this.o.busy?.())) return { deferred: 'A session uses these files now' };
    if (entry.type === 'file') {
      const path = join(this.o.home, entry.path);
      const incoming = Object.values(item.files)[0] ?? '';
      const kind = fileKind(path);
      // A link to something that isn't a file: never written through or over.
      if (kind === 'other') return { deferred: `${entry.path} is a link to something that isn’t a file` };
      const current = kind === 'file' ? readTextFile(path) : null;
      if (entry.format === 'json' || entry.format === 'toml') {
        const filled = (entry.format === 'json' ? fillJson : fillToml)(incoming, current, this.o.vault.values(item.id));
        // This device's own marketplaces stay as they are (the Plugin marketplaces item carries them between devices).
        if (this.keepsMarketplaces(entry)) filled.text = withKeyOf(filled.text, current, MARKETPLACES_KEY);
        const missing = filled.missing.length ? { missingSecrets: filled.missing.map((p) => serverOf(p) ?? p) } : {};
        // The same settings already (Claude Code wrote them in its own order, or this device's own version came back):
        // nothing is written, and no session is asked to restart.
        if (current !== null && (entry.format === 'json' ? sameJsonText(current, filled.text) : current === filled.text)) return missing;
        writeSynced(path, filled.text, item.updatedAt);
        return { ...restart, ...missing };
      }
      const line = entry.format === 'claude-md' && current !== null ? blockLine(current) : null;
      // Codex's AGENTS.md keeps this device's own personal memory block (its own paths), as CLAUDE.md keeps its line.
      const codexBlock = entry.format === 'codex-md' && current !== null ? blockBody(current, CODEX_MARKERS) : null;
      const text = line ? withBlock(incoming, line) : codexBlock !== null ? withBlock(incoming, codexBlock, CODEX_MARKERS) : incoming;
      if (current === text) return {};
      writeSynced(path, text, item.updatedAt);
      return restart;
    }
    if (entry.type === 'tree') {
      writeSynced(join(this.o.home, entry.dir, ...rel.split('/')), Object.values(item.files)[0] ?? '', item.updatedAt);
      return restart;
    }
    // A skill: its files as synced; files of it that sync would read and the item lacks are moved aside.
    const root = join(this.o.home, entry.dir, rel);
    for (const [path] of walk(root, 4, () => true)) {
      const full = join(root, ...path.split('/'));
      if (!(path in item.files) && readTextFile(full) !== null) await this.trash(full);
    }
    for (const [path, text] of Object.entries(item.files)) {
      if (path.split('/').some((part) => part === '..' || part === '' || part.startsWith('.'))) continue;
      writeSynced(join(root, ...path.split('/')), text, item.updatedAt);
    }
    return restart;
  }

  async remove(id: string): Promise<WriteOutcome> {
    if (this.o.marketplaces && id === this.prefix + MARKETPLACES) return {};
    const where = this.locate(id);
    if (!where) return {};
    const { entry, rel } = where;
    if (entry.type === 'tree' && entry.deferWhenBusy && (await this.o.busy?.())) return { deferred: 'A session uses these files now' };
    const path = entry.type === 'file' ? join(this.o.home, entry.path) : join(this.o.home, entry.dir, ...rel.split('/'));
    if (existsSync(path)) await this.trash(path);
    return entry.restart ? { restart: this.restart() } : {};
  }

  /**
   * Claude Code's marketplaces come in through `extraKnownMarketplaces` in the profile's settings.json, which Claude
   * Code installs from: the plugin code itself never syncs.
   */
  private async writeMarketplaces(item: SyncItem): Promise<WriteOutcome> {
    let wanted: Record<string, unknown>;
    try {
      wanted = JSON.parse(Object.values(item.files ?? {})[0] ?? '{}') as Record<string, unknown>;
    } catch {
      return {};
    }
    const have = new Set(Object.keys(JSON.parse(readMarketplaces(this.o.home)?.text ?? '{}') as Record<string, unknown>));
    // Only what comes from somewhere every device can reach: a folder on another device is that device's own.
    const path = join(this.o.home, 'settings.json');
    const current = existsSync(path) ? readTextFile(path) : '{}';
    let settings: Record<string, unknown>;
    try {
      settings = JSON.parse(current ?? '{}') as Record<string, unknown>;
    } catch {
      return { deferred: 'settings.json isn’t readable' };
    }
    const extra = { ...((settings.extraKnownMarketplaces as Record<string, unknown> | undefined) ?? {}) };
    let changed = false;
    for (const [name, source] of Object.entries(wanted)) {
      if (have.has(name) || name in extra || isLocalSource(source)) continue;
      extra[name] = { source };
      changed = true;
    }
    if (!changed) return {};
    writeSynced(path, `${JSON.stringify({ ...settings, extraKnownMarketplaces: extra }, null, 2)}\n`, Date.now());
    return { restart: this.restart() };
  }
}

/** A folder's path that holds something else: a link whose target isn't there, or a file. A folder that isn't there at all isn't. */
function brokenFolder(path: string): boolean {
  try {
    lstatSync(path);
  } catch {
    return false;
  }
  try {
    return !statSync(path).isDirectory();
  } catch {
    return true;
  }
}

/**
 * What is at a synced file's path: a file (or a link to one: settings.json is often a link into a dotfiles
 * repository, and is read and written through it), nothing, or something else (a broken link, a folder).
 */
export function fileKind(path: string): 'file' | 'none' | 'other' {
  try {
    lstatSync(path);
  } catch {
    return 'none';
  }
  try {
    return statSync(path).isFile() ? 'file' : 'other';
  } catch {
    return 'other';
  }
}

const MARKETPLACES_KEY = 'extraKnownMarketplaces';

const parseObject = (text: string | null): Record<string, unknown> | null => {
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** JSON text without one top-level key; the text as it is when it hasn't the key. */
export function withoutKey(text: string, key: string): string {
  const value = parseObject(text);
  if (!value || !(key in value)) return text;
  const { [key]: _dropped, ...rest } = value;
  return `${JSON.stringify(rest, null, 2)}\n`;
}

/** Synced JSON text with one top-level key as this device's file has it (or without it, when the file hasn't it). */
export function withKeyOf(text: string, current: string | null, key: string): string {
  const value = parseObject(text);
  if (!value) return text;
  const mine = parseObject(current);
  if (mine && key in mine) return `${JSON.stringify({ ...withoutKeyObject(value, key), [key]: mine[key] }, null, 2)}\n`;
  return key in value ? `${JSON.stringify(withoutKeyObject(value, key), null, 2)}\n` : text;
}

const withoutKeyObject = (value: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(value).filter(([k]) => k !== key));

/** A marketplace that comes from a folder or a file on this device (`directory`, `file`): its path means nothing elsewhere. */
export function isLocalSource(source: unknown): boolean {
  if (!source || typeof source !== 'object') return true;
  const s = source as { source?: unknown; path?: unknown };
  return s.source === 'directory' || s.source === 'file' || typeof s.path === 'string';
}

const readJsonObject = (path: string): Record<string, unknown> | null => parseObject(readTextFile(path));

/**
 * The marketplaces of a profile, by name, with only where each comes from (never this device's paths): the ones Claude
 * Code knows, and the ones settings.json asks for (`extraKnownMarketplaces`, where a synced one is written until Claude
 * Code installs it). Reading both is what makes an import settle: the list read back is the list that came in.
 */
function readMarketplaces(home: string): { text: string; modified: number } | null {
  const knownPath = join(home, 'plugins', 'known_marketplaces.json');
  const settingsPath = join(home, 'settings.json');
  const known = readJsonObject(knownPath) ?? {};
  const extra = readJsonObject(settingsPath)?.extraKnownMarketplaces;
  const sources: Record<string, unknown> = {};
  for (const [name, entry] of Object.entries(extra && typeof extra === 'object' && !Array.isArray(extra) ? (extra as Record<string, unknown>) : {})) {
    const source = (entry as { source?: unknown } | null)?.source;
    if (!isLocalSource(source)) sources[name] = source;
  }
  // What Claude Code installed wins over what settings.json asked for.
  for (const [name, entry] of Object.entries(known)) {
    const source = (entry as { source?: unknown } | null)?.source;
    if (!isLocalSource(source)) sources[name] = source;
  }
  const names = Object.keys(sources).sort();
  if (names.length === 0) return null;
  const sorted = Object.fromEntries(names.map((name) => [name, sources[name]]));
  return { text: `${JSON.stringify(sorted, null, 2)}\n`, modified: Math.max(mtime(knownPath), Object.keys(sources).some((n) => !(n in known)) ? mtime(settingsPath) : 0) };
}

/** What syncs of Claude Code's config folder (docs/device-sync.md, Per tool). */
export const CLAUDE_ENTRIES: readonly ToolEntry[] = [
  { type: 'file', path: 'settings.json', format: 'json', restart: true },
  { type: 'file', path: 'CLAUDE.md', format: 'claude-md', restart: true },
  { type: 'tree', dir: 'rules', ext: ['.md'], depth: 4, restart: true },
  // `skills/synced` is the Claude app's own copy of your account's skills: the app syncs it itself.
  { type: 'bundles', dir: 'skills', restart: true, exclude: ['synced'] },
  { type: 'tree', dir: 'agents', ext: ['.md'], depth: 2, restart: true },
  { type: 'tree', dir: 'commands', ext: ['.md'], depth: 4, restart: true },
];

/** Codex's `CODEX_HOME`. Its memories are its own generated state: written only while no Codex session runs. */
export const CODEX_ENTRIES: readonly ToolEntry[] = [
  { type: 'file', path: 'config.toml', format: 'toml', restart: true },
  { type: 'file', path: 'AGENTS.md', format: 'codex-md', restart: true },
  { type: 'tree', dir: 'rules', ext: ['.rules', '.md'], depth: 4, restart: true },
  { type: 'file', path: 'hooks.json', format: 'json', restart: true },
  { type: 'tree', dir: 'agents', ext: ['.toml'], depth: 2, restart: true },
  { type: 'bundles', dir: 'skills', restart: true },
  { type: 'tree', dir: 'memories', ext: ['.md', '.json', '.txt'], depth: 4, restart: false, deferWhenBusy: true },
];

/** Copilot CLI's `COPILOT_HOME` (never `config.json`, its login, or `permissions-config.json`). Instructions apply from the next prompt. */
export const COPILOT_ENTRIES: readonly ToolEntry[] = [
  { type: 'file', path: 'settings.json', format: 'json', restart: true },
  { type: 'file', path: 'mcp-config.json', format: 'json', restart: true },
  { type: 'file', path: 'copilot-instructions.md', format: 'text', restart: false },
  // Seshboard's own file for shared memory is written on each device with its own paths: it never syncs.
  { type: 'tree', dir: 'instructions', ext: ['.md'], depth: 4, restart: false, exclude: ['seshboard-memory.instructions.md'] },
  { type: 'tree', dir: 'agents', ext: ['.md'], depth: 2, restart: false },
  { type: 'bundles', dir: 'skills', restart: false },
  { type: 'tree', dir: 'hooks', ext: ['.json', '.sh', '.ps1', '.md'], depth: 2, restart: true },
];
