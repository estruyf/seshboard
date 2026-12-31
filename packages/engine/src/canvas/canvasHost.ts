import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, type Dirent } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve as resolvePath, sep } from 'node:path';
import { CanvasCallError, type CanvasCalls } from './canvasCalls.ts';
import type { CanvasActor } from './canvasSend.ts';
import { readCanvasInfo, readFromCanvas, type CanvasActionInfo, type CanvasChip, type CanvasCompose, type CanvasContext, type CanvasHostContext, type CanvasInfo, type ToCanvas } from '@seshboard/canvas/wire';
import { CANVAS_ICON_FILE, checkCanvasIcon, isCanvasIconName, type CanvasIconInfo, canvasFolderName, canvasPartition, CanvasSettings, type CanvasSettingsInput, type ContextItem, CompanionContextItem, isMyCanvas, localPreviewUrl, MY_CANVAS, type CanvasListed, type CanvasLogLine, type CanvasState, type CompanionContextItem as ContextChip, type MyCanvas } from '@seshboard/protocol';
import { PROJECT_REF } from '../sync/canvasItems.ts';

/*
 * Canvases (docs/canvases.md): web apps that Seshboard shows in a session's rail panel or across the main area. A
 * project's live in `.seshboard/canvases/<id>/canvas.mjs` in its checkout; yours live in your canvases folder
 * (`~/.seshboard/canvases`, #384) and have `~` before their id. This lists them without running anything, asks before
 * the first run of each (and again when its file changed), and runs one process per canvas and folder, which everyone
 * using that canvas in that folder shares.
 */

/** How Seshboard starts a canvas: the app's own binary as Node, with the runner and the SDK. The canvas's file goes last. */
export interface CanvasRunner {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface CanvasHostDeps {
  /** Null until main said how to start one. */
  runner(): CanvasRunner | null;
  /** The project a folder belongs to (worktrees fold into it): what a canvas is trusted for. */
  projectRoot(folder: string): string;
  isTrusted(projectRoot: string, hash: string): boolean;
  trust(projectRoot: string, hash: string): void;
  /** A canvas of this folder started, stopped, failed or was trusted. */
  changed(folder: string): void;
  /**
   * A canvas asked for text and chips in a message box (`host.compose`): the one beside it, or a new session's for
   * `target` (a project's folder, or a repository not among your projects, by `repo`).
   */
  compose?(folder: string, id: string, message: { text: string; items: ContextItem[]; target: ComposeTarget | null }): void;
  /** A canvas asked to open a web page in Seshboard's browser (`host.openUrl`), beside the session that shows it. */
  openUrl?(folder: string, id: string, url: string): void;
  /** Answers a canvas's calls (`host.sessions`, `host.usage`, …); without it, each call fails. */
  calls?: CanvasCalls;
  /** Your project whose origin is this GitHub repository (`owner/name`), or null. */
  projectByRepo?(repo: string): string | null;
  /** Your companion on this computer with this id, or this name (any case), or null: where `host.compose` can go. */
  companionNamed?(nameOrId: string): { id: string; name: string } | null;
  /** The companions a project's canvas has, by id: the ones you picked for it, else those that work in its project. */
  projectCompanions?(projectRoot: string, id: string): string[];
  /** A pull request's or issue's title, link and kind, for its chip; null when gh can't say. */
  githubItem?(repo: string, number: number, type: 'pr' | 'issue' | null): Promise<{ type: 'pr' | 'issue'; title: string; url: string } | null>;
  /** The folder's git branch, for `host.context()`. */
  branch?(folder: string): string | null;
  /** A canvas's log has new lines (told at most a few times a second). */
  logged?(folder: string, id: string): void;
  /** The checkout a session's folder is in (its worktree, else its project's root): where one of your canvases runs for it. */
  checkout?(cwd: string): string;
  /** A project's git remote (`github.com/owner/name`), or null: how one of your canvases knows its projects. */
  remote?(root: string): string | null;
  /** The folder Sync linked a project id to on this computer, while it is still there (`ProjectLinker.pathOf`). */
  linkedFolder?(projectId: string): string | null;
  /** One of your projects here whose git remote is this one (`github.com/owner/name`), or null. */
  projectByRemote?(remote: string): string | null;
  /** Your canvases folder now. Without it, there are only projects' canvases. */
  myFolder?(): string;
  /** One of your canvases' choices: off, or how long it runs with nobody using it (null: it never stops for that). */
  myPref?(id: string): { on: boolean; idleMs: number | null };
  /** How long a project's canvas runs with nobody using it (Settings › Canvases). */
  idleMs?(): number;
  /** The project's canvases a project turned off (its settings). */
  projectOff?(projectRoot: string): readonly string[];
  /** Where canvases keep their data (`ctx.dataDir`) and what Seshboard remembers of each. */
  dataRoot?: string;
  /** How long a canvas has to register and to answer a call, and how long it runs with no window showing it. */
  timeouts?: { ready: number; call: number; idle?: number };
  home?: string;
}

/** The folders of a project's canvases, from the checkout's top. */
export const CANVASES_DIR = join('.seshboard', 'canvases');
/**
 * Your canvases folder unless you picked another one (Settings › Canvases): `canvases` in Seshboard's own folder, so
 * `~/.seshboard/canvases`, and `~/.seshboard-dev/canvases` for a development build.
 */
export const defaultMyFolder = (seshboardHome: string): string => join(seshboardHome, 'canvases');
/** Where #59 keeps its sync items: never your canvases folder, nor a folder above or inside it. */
export const syncFolder = (seshboardHome: string): string => join(seshboardHome, 'sync');
/** What your canvases are trusted under, in place of a project. */
export const MY_TRUST = '~mine';
const ENTRY = 'canvas.mjs';
const CANVAS_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const LOG_LINES = 200;
/** A canvas no session has open stops after this long: opening it again within it is instant. */
export const CANVAS_IDLE_MS = 5 * 60_000;
/**
 * Why a canvas's process ended. A signal Seshboard didn't send came from outside: another process stopped it (such as
 * an agent's `pkill` for its own test copy), not the canvas.
 */
export function canvasExitText(stopped: boolean, code: number | null, signal: NodeJS.Signals | null): string {
  if (stopped) return 'The canvas stopped.';
  if (code === null && signal) return `Something outside Seshboard stopped the canvas (${signal}). Another process may have ended it; Try again starts it.`;
  return `The canvas stopped by itself${code !== null ? ` (exit code ${code})` : ''}.`;
}

const DEFAULT_TIMEOUTS = { ready: 15_000, call: 30_000, idle: CANVAS_IDLE_MS };
const LOG_TOLD_MS = 250;
/** A canvas stopped from outside while its panel is on screen starts again, at most once in this time. */
export const CANVAS_RESTART_GAP_MS = 60_000;

const sha = (text: string | Buffer) => createHash('sha256').update(text).digest('hex');

/** What approving a canvas covers: this canvas of the project, with this exact `canvas.mjs`. */
export const canvasTrustKey = (id: string, entryHash: string): string => sha(`canvas\0${id}\0${entryHash}`);

/**
 * The folder whose `.seshboard/canvases` a session in `cwd` uses: the nearest one up from it, so a worktree has its
 * own and the canvas follows the branch. Null with none. It never looks in the home folder or above it.
 */
export function canvasFolder(cwd: string, home = homedir()): string | null {
  for (let dir = cwd, depth = 0; depth < 32; dir = dirname(dir), depth++) {
    if (dir === home && cwd !== home) return null;
    try {
      if (statSync(join(dir, CANVASES_DIR)).isDirectory()) return dir;
    } catch {
      // Not here: look one up.
    }
    if (dirname(dir) === dir) return null;
  }
  return null;
}

/** A canvas folder found on disk: its folder name, where it is, its file and that file's hash. */
export interface FoundCanvas {
  id: string;
  dir: string;
  entry: string;
  hash: string;
}

/** The canvases in a project's folder (its `.seshboard/canvases`), by name, with each one's file hash. Nothing is run. */
export const findCanvases = (folder: string): FoundCanvas[] => findCanvasesIn(join(folder, CANVASES_DIR));

/** Whether `inner` is `outer` or inside it, by path. */
const within = (inner: string, outer: string) => inner === outer || inner.startsWith(outer.endsWith(sep) ? outer : outer + sep);

/** What is wrong with a folder for your canvases (Settings › Canvases), or null when it is fine. */
export function myFolderProblem(folder: string, seshboardHome: string, home = homedir()): string | null {
  if (!isAbsolute(folder)) return 'Pick a folder by its full path.';
  if (folder === home) return 'Pick a folder inside your home folder, not the home folder itself.';
  const sync = syncFolder(seshboardHome);
  if (within(folder, sync) || within(sync, folder)) return 'Your canvases cannot live in the sync folder, nor hold it.';
  return null;
}

/** A canvas's code as it is on disk now, all its scripts (a project's canvas is trusted by its `canvas.mjs` alone), or null when it can't be read. */
function codeNow(canvas: { dir: string; entry: string }): string | null {
  try {
    return canvasCodeHash(canvas.dir, readFileSync(canvas.entry));
  } catch {
    return null;
  }
}

/** Files Node may run: what the trust hash of one of your canvases covers besides `canvas.mjs`. */
const SCRIPT = /\.(?:m?js|cjs|m?ts|cts)$/;
/** Folders the hash of one of your canvases leaves out: the page's (it runs in the browser's sandbox), dependencies. */
const NOT_HASHED = new Set(['node_modules', 'web']);

/**
 * The trust hash of one of your canvases: `canvas.mjs` and every script beside it outside `web/` and `node_modules`,
 * so a change from another computer to its Node code asks again (#384). With `canvas.mjs` alone it is that file's
 * hash, as for a project's canvas.
 */
export function canvasCodeHash(dir: string, entry: Buffer): string {
  const scripts: string[] = [];
  const walk = (folder: string, rel: string, level: number) => {
    let entries: Dirent[];
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of entries) {
      if (item.name.startsWith('.')) continue;
      const inside = rel ? `${rel}/${item.name}` : item.name;
      if (item.isDirectory()) {
        if (level < 6 && item.name !== 'node_modules' && !(level === 0 && NOT_HASHED.has(item.name))) walk(join(folder, item.name), inside, level + 1);
      } else if (item.isFile() && SCRIPT.test(item.name) && inside !== ENTRY) scripts.push(inside);
    }
  };
  walk(dir, '', 0);
  if (scripts.length === 0) return sha(entry);
  const hash = createHash('sha256').update(ENTRY).update('\0').update(entry);
  for (const rel of scripts.sort()) {
    try {
      hash.update('\0').update(rel).update('\0').update(readFileSync(join(dir, ...rel.split('/'))));
    } catch {
      // A file that went while it was read: the next look hashes it again.
    }
  }
  return hash.digest('hex');
}

/**
 * The canvases straight inside `root`, by name, with each one's file hash. Nothing is run. `deep`: your canvases, whose
 * hash covers their other scripts too (`canvasCodeHash`).
 */
export function findCanvasesIn(root: string, deep = false): FoundCanvas[] {
  let names: string[];
  try {
    names = readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && CANVAS_ID.test(e.name)).map((e) => e.name);
  } catch {
    return [];
  }
  const found: FoundCanvas[] = [];
  for (const id of names.sort().slice(0, 20)) {
    const entry = join(root, id, ENTRY);
    try {
      const bytes = readFileSync(entry);
      found.push({ id, dir: join(root, id), entry, hash: deep ? canvasCodeHash(join(root, id), bytes) : sha(bytes) });
    } catch {
      // A folder without a canvas.mjs is not a canvas.
    }
  }
  return found;
}

/** "post-workbench" as "Post workbench": a canvas's name until its process says its own. */
export const canvasNameFromId = (id: string): string => {
  const words = id.replace(/-+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * A canvas's chips as the message box takes them: a file by reference (with lines), or text under a title. Paths count
 * from the canvas's folder. A chip that isn't one of the two is left out, and at most 10 are kept.
 */
export function composeItems(folder: string, chips: readonly CanvasChip[] | undefined): ContextChip[] {
  const items: ContextChip[] = [];
  for (const raw of chips ?? []) {
    const chip = (raw ?? {}) as { file?: unknown; lines?: unknown; title?: unknown; text?: unknown; language?: unknown };
    const path = typeof chip.file === 'string' && chip.file ? (isAbsolute(chip.file) ? chip.file : resolvePath(folder, chip.file)) : undefined;
    const lines = Array.isArray(chip.lines) && chip.lines.length === 2 ? { start: chip.lines[0] as number, end: chip.lines[1] as number } : undefined;
    const item =
      typeof chip.text === 'string'
        ? { kind: 'text', source: 'selection', label: typeof chip.title === 'string' && chip.title.trim() ? chip.title : 'From a canvas', text: chip.text, ...(path ? { path } : {}), ...(lines ? { range: lines } : {}), ...(typeof chip.language === 'string' ? { language: chip.language } : {}) }
        : path
          ? { kind: 'file', path, ...(lines ? { range: lines } : {}) }
          : null;
    const parsed = item ? CompanionContextItem.safeParse(item) : null;
    if (parsed?.success && items.length < 10) items.push(parsed.data);
  }
  return items;
}

/** Whether a companion is among the names (or ids) a canvas's settings.json attaches, ignoring case. */
export const attachedTo = (attached: readonly string[], companion: { id: string; name: string }): boolean =>
  attached.some((a) => a === companion.id || a.localeCompare(companion.name, undefined, { sensitivity: 'accent' }) === 0);

/** Where a canvas's composed message goes, when not to the box beside it: a project's folder, or a repository to clone. */
export interface ComposeTarget {
  folder: string | null;
  /** The repository asked for (`owner/name`), kept when none of your projects is it. */
  repo: string | null;
  /** One of your companions: the message goes to its chat's box. */
  companion: { id: string; name: string } | null;
}

/** The GitHub chips of a canvas's compose: repository and number (and the kind when the canvas says). At most 10. */
export function githubChips(chips: readonly CanvasChip[] | undefined): Array<{ repo: string; number: number; type: 'pr' | 'issue' | null }> {
  const found: Array<{ repo: string; number: number; type: 'pr' | 'issue' | null }> = [];
  for (const raw of chips ?? []) {
    const github = (raw as { github?: { repo?: unknown; number?: unknown; type?: unknown } } | null)?.github;
    if (!github || typeof github.repo !== 'string' || !/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(github.repo)) continue;
    if (typeof github.number !== 'number' || !Number.isInteger(github.number) || github.number < 1) continue;
    if (found.length < 10) found.push({ repo: github.repo, number: github.number, type: github.type === 'pr' || github.type === 'issue' ? github.type : null });
  }
  return found;
}

/**
 * A canvas's icon: its `icon.svg` when that passes the check (`checkCanvasIcon`), else the lucide name its settings or
 * definition give, else null (its letter). `problem` says why an `icon.svg` was left out.
 */
export function canvasIcon(dir: string, names: ReadonlyArray<unknown>): { icon: CanvasIconInfo | null; problem: string | null } {
  let problem: string | null = null;
  const file = join(dir, CANVAS_ICON_FILE);
  if (existsSync(file)) {
    try {
      const checked = checkCanvasIcon(readFileSync(file, 'utf8'));
      if ('svg' in checked) return { icon: { kind: 'svg', svg: checked.svg }, problem: null };
      problem = checked.problem;
    } catch (error) {
      problem = `icon.svg can't be read: ${error instanceof Error ? error.message : String(error)}`;
    }
  }
  const name = names.find(isCanvasIconName);
  return { icon: name ? { kind: 'lucide', name } : null, problem };
}

/** The longest text a canvas puts in the message box. */
const COMPOSE_TEXT = 20_000;
/** At most this many `host.openUrl` pages in `OPEN_URL_WINDOW_MS`: a canvas in a loop can't fill the browser with tabs. */
const OPEN_URL_BURST = 5;
const OPEN_URL_WINDOW_MS = 10_000;
/** How long sessions changing waits before the canvases that watch them hear it, so a burst is one message. */
const SESSIONS_TOLD_MS = 1_000;

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

/** A canvas resolved for where it is used: what it is, what it is trusted under, and where it runs. */
interface Target {
  /** Its id as the app passes it (`~` before one of yours). */
  id: string;
  source: 'project' | 'user';
  canvas: FoundCanvas;
  trustRoot: string;
  /** Where it runs, or null when a project must be picked first. */
  folder: string | null;
  /** The projects it works on (one of yours with a list): their folders. */
  projects: string[];
  settings: CanvasSettings;
}

/** One of your canvases' settings, next to its `canvas.mjs`. */
export const SETTINGS_FILE = 'settings.json';

interface Running {
  /** Its id as the app passes it. */
  id: string;
  /** The folder it runs in (`ctx.folder`). */
  folder: string;
  /** What it was opened as: its projects and own settings (`ctx.projects`, `ctx.settings`). */
  target: Target;
  /** `ctx.dataDir`. */
  dataDir: string;
  child: ChildProcess;
  /** The file's hash it was started from: a changed file is another canvas, and asks again. */
  hash: string;
  /** The hash of all its scripts when it started, for what `host.send` may do without asking. */
  code: string | null;
  /** Your last tap, click or key in its page, and where you were. */
  touched: { at: number; actor: CanvasActor } | null;
  info: CanvasInfo | null;
  ready: Promise<CanvasInfo>;
  /** Fails `ready`: the canvas stopped before it called serve(), and an open waiting on it must not wait for ever. */
  refuse(error: Error): void;
  opened: { url: string; title: string | null } | null;
  opening: Promise<{ url: string; title: string | null }> | null;
  pending: Map<number, Pending>;
  nextId: number;
  log: CanvasLogLine[];
  /** Writes a line to the log. */
  note(text: string, level?: CanvasLogLine['level'], from?: CanvasLogLine['from']): void;
  stopped: boolean;
  /** Stops it once no window has had it open for a while. */
  idle: ReturnType<typeof setTimeout> | null;
  /** Where it shows, as the window that shows it said last. */
  context: CanvasHostContext | null;
  /** When its last `host.openUrl` pages went out, for `OPEN_URL_BURST`. */
  openedUrls: number[];
  /** What it put on its icon (`host.badge`), or null. */
  badge: string | null;
  /** It asked to hear when sessions change (`host.onSessions`). */
  watchesSessions: boolean;
}

/** A badge as the icon shows it: a count up to 99 (then 99+), or a short word; null for none. */
export function badgeText(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value <= 0 ? null : value > 99 ? '99+' : String(Math.floor(value));
  if (typeof value === 'string') return value.trim().slice(0, 12) || null;
  return null;
}

export class CanvasError extends Error {
  constructor(
    readonly code: 'NOT_FOUND' | 'UNTRUSTED' | 'CHANGED' | 'UNAVAILABLE' | 'FAILED' | 'NEEDS_PROJECT' | 'INVALID',
    message: string,
  ) {
    super(message);
  }
}

export class CanvasHost {
  private readonly running = new Map<string, Running>();
  /** Why a canvas's last run ended, until it runs again. */
  private readonly failed = new Map<string, { error: string; log: CanvasLogLine[] }>();
  /** What a stopped canvas wrote, until it runs again. */
  private readonly lastLog = new Map<string, CanvasLogLine[]>();
  /** The canvases you stopped: no panel starts one by itself. */
  private readonly held = new Set<string>();
  /** When each canvas last started again after something outside Seshboard stopped it. */
  private readonly restarted = new Map<string, number>();
  /** Who has each canvas open: a window's connection, by the engine's own key for it. */
  private readonly viewers = new Map<string, Set<unknown>>();
  private readonly timeouts: { ready: number; call: number; idle: number };

  constructor(private readonly deps: CanvasHostDeps) {
    this.timeouts = { ...DEFAULT_TIMEOUTS, ...deps.timeouts };
  }

  private key = (folder: string, id: string) => `${folder}\0${id}`;

  /** Your canvases folder now, or null without one. */
  private myRoot = (): string | null => this.deps.myFolder?.() ?? null;

  /**
   * One of your canvases' settings.json, or the defaults (and why it can't be read). One without the file gets it, with
   * the defaults, so there is always a file to read and edit.
   */
  readSettings(dir: string): { settings: CanvasSettings; error: string | null } {
    const file = join(dir, SETTINGS_FILE);
    if (!existsSync(file)) {
      const settings = CanvasSettings.parse({});
      try {
        writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`, { flag: 'wx' });
      } catch {
        // A folder it can't write to (or another window wrote it first): the defaults still apply.
      }
      return { settings, error: null };
    }
    try {
      const parsed = CanvasSettings.safeParse(JSON.parse(readFileSync(file, 'utf8')));
      if (parsed.success) return { settings: parsed.data, error: null };
      return { settings: CanvasSettings.parse({}), error: `settings.json: ${parsed.error.issues[0]?.message ?? 'not valid'}` };
    } catch (error) {
      return { settings: CanvasSettings.parse({}), error: `settings.json: ${error instanceof Error ? error.message : String(error)}` };
    }
  }

  /** Whether a session's folder is one of the projects a canvas of yours lists. */
  private inProjects(cwd: string, projects: CanvasSettings['projects']): string | null {
    if (!Array.isArray(projects)) return null;
    const root = this.deps.projectRoot(cwd);
    const remote = this.deps.remote?.(root) ?? null;
    const hit = projects.find((p) => p.folder === root || (remote !== null && p.remote === remote) || this.projectFolder(p) === root);
    return hit ? root : null;
  }

  /**
   * Where a project in one of your canvases' lists is on this computer: a folder stays as it is, Sync's
   * `seshboard-project:<id>` is the folder linked to that id, else one of your projects with the same git remote. Null
   * when it is not on this computer. The file keeps what it says: this only reads it.
   */
  projectFolder(project: { folder: string; remote?: string | null }): string | null {
    if (isAbsolute(project.folder)) return project.folder;
    if (project.folder.startsWith(PROJECT_REF)) {
      const id = project.folder.slice(PROJECT_REF.length);
      const linked = id ? (this.deps.linkedFolder?.(id) ?? null) : null;
      if (linked) return linked;
    }
    return project.remote ? (this.deps.projectByRemote?.(project.remote) ?? null) : null;
  }

  /** The folders here of a canvas's list, in its order, each once. */
  private projectFolders(projects: CanvasSettings['projects']): string[] {
    if (!Array.isArray(projects)) return [];
    return [...new Set(projects.flatMap((p) => this.projectFolder(p) ?? []))];
  }

  /**
   * What `id` is for a session in `cwd` (null: no session, the activity bar): the canvas, what it is trusted under,
   * and the folder it runs in, or null when a project must be picked first. Throws NOT_FOUND for a canvas that is not
   * there, is off, or does not work on this project.
   */
  private target(cwd: string | null, id: string): Target {
    if (!isMyCanvas(id)) {
      const folder = cwd ? canvasFolder(cwd, this.deps.home) : null;
      const canvas = folder ? findCanvases(folder).find((c) => c.id === id) : undefined;
      if (!folder || !canvas) throw new CanvasError('NOT_FOUND', 'No such canvas in this folder.');
      const projectRoot = this.deps.projectRoot(folder);
      if (this.deps.projectOff?.(projectRoot).includes(id)) throw new CanvasError('NOT_FOUND', "This canvas is off in the project's settings.");
      return { id, source: 'project', canvas, trustRoot: projectRoot, folder, projects: [], settings: { ...CanvasSettings.parse({}), companions: this.deps.projectCompanions?.(projectRoot, id) ?? [] } };
    }
    const root = this.myRoot();
    const canvas = root ? findCanvasesIn(root, true).find((c) => c.id === canvasFolderName(id)) : undefined;
    if (!canvas) throw new CanvasError('NOT_FOUND', 'No such canvas in your canvases folder.');
    if (this.deps.myPref?.(id).on === false) throw new CanvasError('NOT_FOUND', 'This canvas is off in Settings › Canvases.');
    const { settings } = this.readSettings(canvas.dir);
    const scope = settings.projects;
    // A project that is not on this computer (synced as `seshboard-project:<id>`) is left out until it is linked here.
    const projects = this.projectFolders(scope);
    let folder: string | null;
    if (scope === 'none') folder = canvas.dir;
    else if (Array.isArray(scope)) {
      if (cwd) {
        if (!this.inProjects(cwd, scope)) throw new CanvasError('NOT_FOUND', 'This canvas does not work on this project.');
        folder = this.checkout(cwd);
      } else folder = scope.length === 1 ? this.projectFolder(scope[0]!) : null;
    } else folder = cwd ? this.checkout(cwd) : null;
    return { id, source: 'user', canvas, trustRoot: MY_TRUST, folder, projects, settings };
  }

  private checkout = (cwd: string): string => this.deps.checkout?.(cwd) ?? this.deps.projectRoot(cwd);

  /** The target's folder, or NEEDS_PROJECT. */
  private runFolder(target: Target): string {
    if (target.folder === null) throw new CanvasError('NEEDS_PROJECT', 'Pick a project for this canvas first.');
    return target.folder;
  }

  /** A target's process, or nothing for one that needs a project or does not resolve. */
  private runOf(cwd: string | null, id: string): { target: Target; folder: string; key: string; run: Running | undefined } | null {
    let target: Target;
    try {
      target = this.target(cwd, id);
    } catch {
      return null;
    }
    if (target.folder === null) return null;
    const key = this.key(target.folder, id);
    return { target, folder: target.folder, key, run: this.running.get(key) };
  }

  private partition = (trustRoot: string, id: string) => canvasPartition(sha(`${trustRoot}\0${id}`).slice(0, 32));
  /** What Seshboard keeps for a canvas on this computer: its `ctx.dataDir` and what it said about itself last. */
  private dataFolder = (trustRoot: string, id: string) => join(this.deps.dataRoot ?? join(this.deps.home ?? homedir(), '.seshboard-data'), sha(`${trustRoot}\0${id}`).slice(0, 16));

  /** What the canvas said about itself when it last ran (its name, description and settings schema), or null. */
  private lastInfo(trustRoot: string, id: string): CanvasInfo | null {
    try {
      return JSON.parse(readFileSync(join(this.dataFolder(trustRoot, id), 'info.json'), 'utf8')) as CanvasInfo;
    } catch {
      return null;
    }
  }

  private listed(target: Target): CanvasListed {
    const key = target.folder === null ? null : this.key(target.folder, target.id);
    const run = key ? this.running.get(key) : undefined;
    const failure = key ? this.failed.get(key) : undefined;
    const state: CanvasState = run ? (run.info && run.opened ? 'running' : 'starting') : failure ? 'failed' : 'stopped';
    const info = run?.info ?? this.lastInfo(target.trustRoot, target.id);
    return {
      id: target.id,
      source: target.source,
      folder: target.folder,
      name: info?.name ?? canvasNameFromId(target.canvas.id),
      description: info?.description ?? null,
      dir: target.canvas.dir,
      hash: target.canvas.hash,
      trusted: this.deps.isTrusted(target.trustRoot, canvasTrustKey(target.id, target.canvas.hash)),
      state,
      held: key ? this.held.has(key) : false,
      url: run?.opened?.url ?? null,
      title: run?.opened?.title ?? null,
      partition: this.partition(target.trustRoot, target.id),
      icon: canvasIcon(target.canvas.dir, [target.settings.icon, info?.icon]).icon,
      error: failure?.error ?? null,
      // It runs an older version than its files now (changed by the agent, or synced from another computer).
      newer: run !== undefined && run.hash !== target.canvas.hash,
      badge: run?.badge ?? null,
    };
  }

  /**
   * The canvases a session in `cwd` can open, with what each is doing now: the project's (minus the ones it turned off),
   * then yours that are on, work on this project and have no project canvas of the same name.
   */
  list(cwd: string): { folder: string | null; canvases: CanvasListed[] } {
    const folder = canvasFolder(cwd, this.deps.home);
    const own: CanvasListed[] = [];
    if (folder) {
      const off = this.deps.projectOff?.(this.deps.projectRoot(folder)) ?? [];
      for (const canvas of findCanvases(folder)) if (!off.includes(canvas.id)) own.push(this.listed(this.target(cwd, canvas.id)));
    }
    const root = this.myRoot();
    const mine: CanvasListed[] = [];
    for (const canvas of root ? findCanvasesIn(root, true) : []) {
      if (own.some((c) => c.id === canvas.id)) continue;
      try {
        mine.push(this.listed(this.target(cwd, `${MY_CANVAS}${canvas.id}`)));
      } catch {
        // Off, or not for this project.
      }
    }
    return { folder, canvases: [...own, ...mine] };
  }

  /** One canvas as it is for `cwd` (null: no session). Throws NOT_FOUND when it is not there, is off, or is not for that project. */
  get(cwd: string | null, id: string): CanvasListed {
    return this.listed(this.target(cwd, id));
  }

  /** Your canvases, the ones that are off too, for Settings › Canvases and the activity bar. */
  listMine(): { folder: string | null; canvases: MyCanvas[] } {
    const root = this.myRoot();
    if (!root) return { folder: null, canvases: [] };
    const canvases = findCanvasesIn(root, true).map((canvas): MyCanvas => {
      const id = `${MY_CANVAS}${canvas.id}`;
      const { settings, error } = this.readSettings(canvas.dir);
      const info = [...this.running.values()].find((run) => run.id === id)?.info ?? this.lastInfo(MY_TRUST, id);
      const scope = settings.projects;
      return {
        id,
        name: info?.name ?? canvasNameFromId(canvas.id),
        description: info?.description ?? null,
        dir: canvas.dir,
        hash: canvas.hash,
        trusted: this.deps.isTrusted(MY_TRUST, canvasTrustKey(id, canvas.hash)),
        running: [...this.running.values()].some((run) => run.id === id),
        badge: [...this.running.values()].find((run) => run.id === id && run.badge !== null)?.badge ?? null,
        settings,
        settingsError: error,
        schema: info?.settings ?? null,
        folder: scope === 'none' ? canvas.dir : Array.isArray(scope) && scope.length === 1 ? this.projectFolder(scope[0]!) : null,
        projectFolders: this.projectFolders(scope),
        projectsNotHere: Array.isArray(scope) ? scope.filter((p) => this.projectFolder(p) === null).map((p) => p.remote ?? p.folder.slice(p.folder.startsWith(PROJECT_REF) ? PROJECT_REF.length : 0)) : [],
        partition: this.partition(MY_TRUST, id),
        icon: canvasIcon(canvas.dir, [settings.icon, info?.icon]).icon,
      };
    });
    return { folder: root, canvases };
  }

  /**
   * Saves one of your canvases' settings.json (Settings › Canvases, or the agent's `save_canvas` after you allowed it).
   * Each project gets its git remote when it has one, so another computer finds it. A change of projects stops the
   * canvas where it runs (it starts again where it now belongs); its own settings reach it at once (`host.onContext`).
   */
  async saveSettings(id: string, input: CanvasSettingsInput): Promise<CanvasSettings> {
    if (!isMyCanvas(id)) throw new CanvasError('INVALID', "Only your canvases have settings: a project's canvas follows its repository.");
    const root = this.myRoot();
    const canvas = root ? findCanvasesIn(root, true).find((c) => c.id === canvasFolderName(id)) : undefined;
    if (!canvas) throw new CanvasError('NOT_FOUND', 'No such canvas in your canvases folder.');
    const parsed = CanvasSettings.safeParse(input);
    if (!parsed.success) throw new CanvasError('INVALID', `Those settings are not valid: ${parsed.error.issues[0]?.message ?? 'unknown'}`);
    const settings = parsed.data;
    if (Array.isArray(settings.projects)) {
      settings.projects = settings.projects.map((p) => ({ folder: p.folder, remote: p.remote ?? (isAbsolute(p.folder) ? this.deps.remote?.(this.deps.projectRoot(p.folder)) : null) ?? null }));
    }
    const before = this.readSettings(canvas.dir).settings;
    writeFileSync(join(canvas.dir, SETTINGS_FILE), `${JSON.stringify(settings, null, 2)}\n`);
    const moved = JSON.stringify(before.projects) !== JSON.stringify(settings.projects);
    for (const [key, run] of [...this.running]) {
      if (run.id !== id) continue;
      if (moved) {
        run.note('Stopped: its projects changed', 'info', 'seshboard');
        await this.stopRun(key, run);
        continue;
      }
      run.target = { ...run.target, settings };
      if (run.context && run.info && run.child.connected) {
        run.context = { ...run.context, settings: settings.values };
        run.child.send({ type: 'context', context: run.context } satisfies ToCanvas);
      }
    }
    this.deps.changed(canvas.dir);
    return settings;
  }

  /** Creates your canvases folder (the first time a feature needs it) and returns it. */
  ensureMyFolder(): string | null {
    const root = this.myRoot();
    if (root) mkdirSync(root, { recursive: true });
    return root;
  }

  /**
   * Copies a project's canvas into your canvases folder (its right-click menu's Copy to my canvases), under its name or
   * the first free `name-2`. Without `node_modules`. Returns the new id; the copy asks for trust before it runs.
   */
  copyToMine(cwd: string, id: string): string {
    const target = this.target(cwd, id);
    if (target.source !== 'project') throw new CanvasError('INVALID', 'This canvas is yours already.');
    const root = this.ensureMyFolder();
    if (!root) throw new CanvasError('UNAVAILABLE', 'There is no canvases folder.');
    let name = target.canvas.id;
    for (let n = 2; existsSync(join(root, name)); n++) name = `${target.canvas.id.slice(0, 36)}-${n}`;
    cpSync(target.canvas.dir, join(root, name), { recursive: true, filter: (source) => basename(source) !== 'node_modules' });
    // Promoted, it still works on the project it came from: its settings.json says so (with the remote, for another computer).
    const project = this.deps.projectRoot(target.folder ?? cwd ?? target.canvas.dir);
    const settings = CanvasSettings.parse({ projects: [{ folder: project, remote: this.deps.remote?.(project) ?? null }] });
    writeFileSync(join(root, name, SETTINGS_FILE), `${JSON.stringify(settings, null, 2)}\n`);
    this.deps.changed(root);
    return `${MY_CANVAS}${name}`;
  }

  /** You read where the canvas comes from and said yes: `seen` is the file's hash the question showed. */
  trust(cwd: string | null, id: string, seen: string): void {
    const target = this.target(cwd, id);
    if (target.canvas.hash !== seen) throw new CanvasError('CHANGED', 'This canvas changed while you were looking at it. Check it again.');
    this.deps.trust(target.trustRoot, canvasTrustKey(id, target.canvas.hash));
    this.deps.changed(target.folder ?? target.canvas.dir);
  }

  /** Starts the canvas if it isn't running and asks it for its page. Everyone using it in that folder gets the same page. */
  async open(cwd: string | null, id: string, input?: unknown): Promise<{ url: string; title: string | null }> {
    const target = this.target(cwd, id);
    const folder = this.runFolder(target);
    const { canvas } = target;
    if (!this.deps.isTrusted(target.trustRoot, canvasTrustKey(id, canvas.hash))) throw new CanvasError('UNTRUSTED', 'Trust this canvas before it runs.');
    const key = this.key(folder, id);
    let run = this.running.get(key);
    // The file changed since it started (and was trusted again): the old process is the old canvas.
    if (run && run.hash !== canvas.hash) {
      await this.stopRun(key, run);
      run = undefined;
    }
    this.held.delete(key);
    if (!run) run = this.start(key, target, folder);
    this.touch(key, run);
    if (run.opened && input === undefined) return run.opened;
    if (run.opening && input === undefined) return run.opening;
    const current = run;
    const opening = (async () => {
      await current.ready;
      const answer = (await this.call(current, { type: 'open', ctx: this.context(current, input) })) as { url?: unknown; title?: unknown } | null;
      const url = typeof answer?.url === 'string' ? localPreviewUrl(answer.url) : null;
      if (!url) throw new CanvasError('FAILED', 'The canvas answered open() without a page on this computer (http://127.0.0.1 or localhost).');
      current.opened = { url, title: typeof answer?.title === 'string' && answer.title ? answer.title.slice(0, 80) : null };
      current.note(`Opened ${url}`, 'info', 'seshboard');
      // The wait for an unused canvas counts from its page, not from the start: a slow start doesn't eat into it.
      if (this.running.get(key) === current) this.touch(key, current);
      return current.opened;
    })();
    current.opening = opening;
    try {
      return await opening;
    } catch (error) {
      // A canvas that can't open is no use running: stop it, and keep why.
      const message = error instanceof Error ? error.message : String(error);
      if (this.running.get(key) === current) {
        current.note(message, 'error', 'seshboard');
        await this.stopRun(key, current, message);
      }
      throw error instanceof CanvasError ? error : new CanvasError('FAILED', message);
    } finally {
      if (current.opening === opening) current.opening = null;
      this.deps.changed(folder);
    }
  }

  /** Runs one of the canvas's actions, for the agent. The canvas must be open. */
  async action(cwd: string | null, id: string, name: string, input: unknown): Promise<unknown> {
    const target = this.target(cwd, id);
    const key = this.key(this.runFolder(target), id);
    const run = this.running.get(key);
    if (!run?.info || !run.opened) throw new CanvasError('UNAVAILABLE', 'Open the canvas first.');
    if (!run.info.actions.some((a) => a.name === name)) throw new CanvasError('NOT_FOUND', `This canvas has no action named ${name}.`);
    this.touch(key, run);
    const started = Date.now();
    try {
      const result = await this.call(run, { type: 'action', name, input, ctx: this.context(run) });
      run.note(`Action ${name} ran (${Date.now() - started} ms)`, 'info', 'seshboard');
      return result;
    } catch (error) {
      run.note(`Action ${name} failed: ${error instanceof Error ? error.message : String(error)}`, 'error', 'seshboard');
      throw error;
    } finally {
      // A long action is use too: the wait starts over when it ends.
      if (this.running.get(key) === run) this.touch(key, run);
    }
  }

  /**
   * A window has the canvas open (in a session's panel, or across the main area), or no longer (`viewer` is that
   * window's connection). A canvas nobody has open stops after its idle time, so canvases you left don't keep running.
   */
  view(cwd: string | null, id: string, viewer: unknown, viewing: boolean): void {
    const found = this.runOf(cwd, id);
    if (!found) return;
    const viewers = this.viewers.get(found.key) ?? new Set();
    if (viewing) viewers.add(viewer);
    else viewers.delete(viewer);
    if (viewers.size) this.viewers.set(found.key, viewers);
    else this.viewers.delete(found.key);
    if (found.run) this.touch(found.key, found.run);
  }

  /** A window went away: it has nothing open any more. */
  dropViewer(viewer: unknown): void {
    for (const [key, viewers] of this.viewers) {
      if (!viewers.delete(viewer)) continue;
      if (viewers.size === 0) this.viewers.delete(key);
      const run = this.running.get(key);
      if (run) this.touch(key, run);
    }
  }

  /** How long a running canvas may sit unused: its own choice, the default, or null for never. */
  private idleMs(run: Running): number | null {
    if (isMyCanvas(run.id) && this.deps.myPref) return this.deps.myPref(run.id).idleMs;
    return this.deps.idleMs?.() ?? this.timeouts.idle;
  }

  /** Starts the wait that stops an unused canvas over, or ends it while a window has the canvas open. */
  private touch(key: string, run: Running): void {
    if (run.idle) clearTimeout(run.idle);
    run.idle = null;
    const idle = this.idleMs(run);
    if (this.viewers.has(key) || idle === null) return;
    run.idle = setTimeout(() => {
      // While it opens it is in use: the open starts the wait again once its page is there (or stops it when it fails).
      if (this.running.get(key) !== run || this.viewers.has(key) || run.opening) return;
      run.note('Stopped: nobody has it open', 'info', 'seshboard');
      void this.stopRun(key, run).then(() => this.deps.changed(run.folder));
    }, idle);
    run.idle.unref?.();
  }

  /**
   * Your choices changed (Settings › Canvases): a canvas turned off stops, the idle waits start over with the new
   * times, and canvases set to never stop start where they need no project picked.
   */
  async prefsChanged(): Promise<void> {
    for (const [key, run] of [...this.running]) {
      if (isMyCanvas(run.id) && this.deps.myPref?.(run.id).on === false) {
        run.note('Stopped: turned off in Settings › Canvases', 'info', 'seshboard');
        await this.stopRun(key, run);
        this.deps.changed(run.folder);
      } else this.touch(key, run);
    }
    await this.startKept();
  }

  /** Starts your canvases set to never stop (Stop when idle: Never) that are on, trusted and need no project picked. */
  async startKept(): Promise<void> {
    if (!this.deps.runner() || !this.deps.myPref) return;
    for (const canvas of this.listMine().canvases) {
      const pref = this.deps.myPref(canvas.id);
      if (!pref.on || pref.idleMs !== null || !canvas.trusted || canvas.folder === null) continue;
      if (this.held.has(this.key(canvas.folder, canvas.id)) || this.running.has(this.key(canvas.folder, canvas.id))) continue;
      await this.open(null, canvas.id).catch(() => {});
    }
  }

  /** A running canvas's actions, for the agent; null while it isn't open. */
  actions(cwd: string | null, id: string): CanvasActionInfo[] | null {
    const run = this.runOf(cwd, id)?.run;
    return run?.info && run.opened ? run.info.actions : null;
  }

  /** A window shows the canvas (for this session, or none on the activity bar), in this look: the canvas hears it (`host.context()`). */
  shown(cwd: string | null, id: string, session: { id: string; title: string } | null, theme: 'light' | 'dark'): void {
    const found = this.runOf(cwd, id);
    if (!found?.run) return;
    const { run, folder } = found;
    const context: CanvasHostContext = { folder, branch: this.deps.branch?.(folder) ?? null, theme, session, settings: found.target.settings.values };
    if (JSON.stringify(context) === JSON.stringify(run.context)) return;
    run.context = context;
    if (run.info && run.child.connected) run.child.send({ type: 'context', context } satisfies ToCanvas);
  }

  /** Stops a canvas's process. Opening it again starts it fresh. `hold`: you stopped it, so nothing starts it by itself. */
  async stop(cwd: string | null, id: string, hold = false): Promise<void> {
    const found = this.runOf(cwd, id);
    if (!found) return;
    const { key, run, folder } = found;
    this.failed.delete(key);
    if (hold) this.held.add(key);
    if (run) {
      run.note(hold ? 'Stopped by you' : 'Stopped, to start again', 'info', 'seshboard');
      await this.stopRun(key, run);
    }
    this.deps.changed(folder);
  }

  /** The end of the canvas's log: its stdout, stderr and `host.log`, and what Seshboard did with it. */
  log(cwd: string | null, id: string): CanvasLogLine[] {
    const found = this.runOf(cwd, id);
    if (!found) return [];
    const { key } = found;
    return [...(this.running.get(key)?.log ?? this.failed.get(key)?.log ?? this.lastLog.get(key) ?? [])];
  }

  /**
   * The app is quitting: every canvas goes with it. The kill is sent at once; the promise settles once every process
   * exited, for whoever has to wait before deleting the folders they ran in (Windows refuses while a process has its
   * working folder there).
   */
  dispose(): Promise<void> {
    if (this.sessionsTold) clearTimeout(this.sessionsTold);
    this.sessionsTold = null;
    const exits: Array<Promise<void>> = [];
    for (const [key, run] of this.running) {
      run.stopped = true;
      if (run.idle) clearTimeout(run.idle);
      this.settle(run, new CanvasError('UNAVAILABLE', 'Seshboard is quitting.'));
      exits.push(this.exited(run.child));
      run.child.kill();
      this.running.delete(key);
    }
    return Promise.all(exits).then(() => {});
  }

  /** Settles once the process has exited, and kills it for good when SIGTERM didn't do it in a few seconds. */
  private exited(child: ChildProcess): Promise<void> {
    if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const force = setTimeout(() => child.kill('SIGKILL'), 5_000);
      force.unref?.();
      const done = () => {
        clearTimeout(force);
        resolve();
      };
      child.once('exit', done);
      // A process that never started has no exit to wait for.
      child.once('error', done);
    });
  }

  /** A canvas's call on Seshboard: its badge and session watching here, the rest through `deps.calls`. */
  private async called(run: Running, method: string, params: unknown): Promise<unknown> {
    if (method === 'badge') {
      const badge = badgeText((params as { value?: unknown } | null)?.value);
      if (badge !== run.badge) {
        run.badge = badge;
        this.deps.changed(run.folder);
      }
      return null;
    }
    if (method === 'watchSessions') {
      run.watchesSessions = true;
      return null;
    }
    if (!this.deps.calls) throw new Error(`host.${method} is not available here.`);
    const onScreen = this.viewers.has(this.key(run.folder, run.id));
    const { target } = run;
    return this.deps.calls.run(
      {
        id: run.id,
        folder: run.folder,
        name: run.info?.name ?? canvasNameFromId(run.id),
        onScreen,
        session: target.settings.session,
        companions: this.companionsOf(run),
        trustRoot: target.trustRoot,
        projects: target.source === 'project' ? [target.trustRoot] : target.settings.projects === 'none' ? [] : target.projects.length ? target.projects : [this.deps.projectRoot(run.folder)],
        // Files changed while it runs may already be loaded, or not: nothing you allowed counts for either.
        code: () => (run.code !== null && codeNow(target.canvas) === run.code ? run.code : null),
        touched: run.touched,
      },
      method,
      params,
    );
  }

  /** The companions it has now: a project's can change while it runs. */
  private companionsOf(run: Running): readonly string[] {
    return run.target.source === 'project' ? (this.deps.projectCompanions?.(run.target.trustRoot, run.id) ?? []) : run.target.settings.companions;
  }

  /**
   * You tapped, clicked or typed in the page at this address (its origin), in a window here or on a paired phone
   * (`actor`): `host.send` works for a moment, and asks there. False when no canvas shows that page.
   */
  touched(origin: string, actor: CanvasActor): boolean {
    for (const run of this.running.values()) {
      if (!run.opened || new URL(run.opened.url).origin !== origin) continue;
      run.touched = { at: Date.now(), actor };
      return true;
    }
    return false;
  }

  /** What a canvas is trusted under and its code now, for its settings (`canvas_send_allows`). */
  sendScope(cwd: string | null, id: string): { trustRoot: string; code: string | null } {
    if (isMyCanvas(id)) {
      // One that is off, or needs a project picked, has settings too.
      const root = this.myRoot();
      const mine = root ? findCanvasesIn(root, true).find((c) => c.id === canvasFolderName(id)) : undefined;
      return { trustRoot: MY_TRUST, code: mine?.hash ?? null };
    }
    const { trustRoot, canvas } = this.target(cwd, id);
    return { trustRoot, code: codeNow(canvas) };
  }

  private sessionsTold: ReturnType<typeof setTimeout> | null = null;
  /**
   * Sessions changed (one started, works, needs you, finished): the canvases that watch them hear it, at most once a
   * second, and read them again with `host.sessions()`.
   */
  sessionsChanged(): void {
    if (this.sessionsTold) return;
    this.sessionsTold = setTimeout(() => {
      this.sessionsTold = null;
      for (const run of this.running.values()) if (run.watchesSessions && run.child.connected) run.child.send({ type: 'sessions' } satisfies ToCanvas);
    }, SESSIONS_TOLD_MS);
    this.sessionsTold.unref?.();
  }

  /** A canvas's `host.compose`, with its GitHub chips looked up and its target found among your projects. */
  private async composed(folder: string, id: string, compose: CanvasCompose): Promise<void> {
    const text = (compose.text ?? '').slice(0, COMPOSE_TEXT);
    const items: ContextItem[] = composeItems(folder, compose.chips);
    for (const chip of githubChips(compose.chips)) {
      const found = (await this.deps.githubItem?.(chip.repo, chip.number, chip.type).catch(() => null)) ?? null;
      const type = found?.type ?? chip.type ?? 'pr';
      items.push({ kind: 'github', type, repo: chip.repo, number: chip.number, title: found?.title ?? `${chip.repo}#${chip.number}`, url: found?.url ?? `https://github.com/${chip.repo}/${type === 'pr' ? 'pull' : 'issues'}/${chip.number}` });
    }
    let target: ComposeTarget | null = null;
    if (compose.target?.companion) {
      // A companion by name: one of yours here, or the canvas hears why not (in its log), and nothing is composed.
      const companion = this.deps.companionNamed?.(compose.target.companion) ?? null;
      if (!companion) throw new Error(`no companion called "${compose.target.companion}" on this computer. host.companions() lists them.`);
      // Only the companions it has: you chose who it hands work to.
      const run = this.running.get(this.key(folder, id));
      const attached = run ? this.companionsOf(run) : [];
      if (!attachedTo(attached, companion)) throw new Error(`${companion.name} is not one of this canvas's companions. Add it in the canvas's settings (Configure in its header).`);
      target = { folder: null, repo: null, companion };
    } else if (compose.target?.folder && isAbsolute(compose.target.folder)) target = { folder: this.deps.projectRoot(compose.target.folder), repo: compose.target.repo ?? null, companion: null };
    else if (compose.target?.repo) target = { folder: this.deps.projectByRepo?.(compose.target.repo) ?? null, repo: compose.target.repo, companion: null };
    if (text.trim() || items.length) this.deps.compose?.(folder, id, { text, items: items.slice(0, 10), target });
  }

  private context = (run: Running, input?: unknown): CanvasContext => ({
    instance: `${canvasFolderName(run.id)}:${sha(run.folder).slice(0, 12)}`,
    folder: run.folder,
    dataDir: run.dataDir,
    projects: run.target.projects,
    settings: run.target.settings.values,
    ...(input !== undefined ? { input } : {}),
  });

  private start(key: string, target: Target, folder: string): Running {
    const runner = this.deps.runner();
    if (!runner) throw new CanvasError('UNAVAILABLE', 'Seshboard is still starting. Try again in a moment.');
    const { canvas, id } = target;
    this.failed.delete(key);
    this.lastLog.delete(key);
    const kept = this.dataFolder(target.trustRoot, id);
    const dataDir = join(kept, 'data');
    mkdirSync(dataDir, { recursive: true });
    const child = spawn(runner.command, [...runner.args, canvas.entry], { cwd: folder, env: { ...process.env, ...runner.env }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
    let registered!: (info: CanvasInfo) => void;
    let refused!: (error: Error) => void;
    const ready = new Promise<CanvasInfo>((resolve, reject) => {
      registered = resolve;
      refused = reject;
    });
    // Nobody may be waiting yet (a second open waits on `opening`): a refusal is still handled.
    ready.catch(() => {});
    let told: ReturnType<typeof setTimeout> | null = null;
    const note: Running['note'] = (text, level = 'info', from = 'canvas') => {
      for (const part of text.split(/\r?\n/)) if (part.trim()) run.log.push({ at: Date.now(), level, from, text: part.slice(0, 2000) });
      if (run.log.length > LOG_LINES) run.log.splice(0, run.log.length - LOG_LINES);
      told ??= setTimeout(() => {
        told = null;
        this.deps.logged?.(folder, id);
      }, LOG_TOLD_MS);
      told.unref?.();
    };
    const run: Running = { id, folder, target, dataDir, child, hash: canvas.hash, code: codeNow(canvas), touched: null, info: null, ready, refuse: refused, opened: null, opening: null, pending: new Map(), nextId: 1, log: [], note, stopped: false, idle: null, context: null, openedUrls: [], badge: null, watchesSessions: false };
    this.running.set(key, run);
    note(`Started ${canvas.id}`, 'info', 'seshboard');
    const late = setTimeout(() => refused(new CanvasError('FAILED', 'The canvas did not call serve() in time.')), this.timeouts.ready);
    child.stdout?.setEncoding('utf8').on('data', (text: string) => note(text, 'info'));
    child.stderr?.setEncoding('utf8').on('data', (text: string) => note(text, 'warn'));
    child.on('message', (raw) => {
      const message = readFromCanvas(raw);
      if (!message) return;
      if (message.type === 'log') return note(message.message, message.level);
      if (message.type === 'openUrl') {
        const now = Date.now();
        run.openedUrls = run.openedUrls.filter((at) => now - at < OPEN_URL_WINDOW_MS);
        if (run.openedUrls.length >= OPEN_URL_BURST) return note(`host.openUrl: ${OPEN_URL_BURST} pages in ${OPEN_URL_WINDOW_MS / 1000} seconds is the most. ${message.url} did not open.`, 'warn', 'seshboard');
        run.openedUrls.push(now);
        note(`Opened ${message.url} in the browser`, 'info', 'seshboard');
        return this.deps.openUrl?.(folder, id, message.url);
      }
      if (message.type === 'call') {
        void this.called(run, message.method, message.params).then(
          (value) => child.connected && child.send({ type: 'answer', call: message.call, ok: true, value: value ?? null } satisfies ToCanvas),
          (error: Error) => {
            // A refusal the canvas can fix goes to its log too; an engine failure only to the canvas.
            if (error instanceof CanvasCallError) note(error.message, 'warn', 'seshboard');
            if (child.connected) child.send({ type: 'answer', call: message.call, ok: false, error: error.message.slice(0, 2000), ...(error instanceof CanvasCallError && error.code ? { code: error.code } : {}) } satisfies ToCanvas);
          },
        );
        return;
      }
      if (message.type === 'compose') {
        void this.composed(folder, id, message.compose).catch((error: Error) => note(`host.compose failed: ${error.message}`, 'error', 'seshboard'));
        return;
      }
      if (message.type === 'ready') {
        const info = readCanvasInfo(message.canvas);
        clearTimeout(late);
        if (typeof info === 'string') return refused(new CanvasError('FAILED', info));
        run.info = info;
        // An icon.svg Seshboard can't draw: the canvas shows its letter, and its log says why.
        const { problem } = canvasIcon(canvas.dir, []);
        if (problem) note(`${problem} The canvas shows its letter instead.`, 'warn', 'seshboard');
        try {
          writeFileSync(join(kept, 'info.json'), JSON.stringify(info));
        } catch {
          // Only the name and the settings form before its next run go without it.
        }
        if (run.context && child.connected) child.send({ type: 'context', context: run.context } satisfies ToCanvas);
        return registered(info);
      }
      const waiting = run.pending.get(message.id);
      if (!waiting) return;
      run.pending.delete(message.id);
      clearTimeout(waiting.timer);
      if (message.ok) waiting.resolve(message.value);
      else waiting.reject(new CanvasError('FAILED', message.error));
    });
    // `again`: its panel starts it again (it ends as stopped, not failed).
    const ended = (why: string, again = false) => {
      clearTimeout(late);
      if (run.idle) clearTimeout(run.idle);
      if (this.running.get(key) !== run) return;
      note(why, run.stopped ? 'info' : again ? 'warn' : 'error', 'seshboard');
      this.running.delete(key);
      const error = new CanvasError('FAILED', why);
      refused(error);
      this.settle(run, error);
      if (!run.stopped && !again) this.failed.set(key, { error: why, log: [...run.log] });
      else this.lastLog.set(key, [...run.log]);
      this.deps.changed(folder);
    };
    child.on('error', (error) => ended(`The canvas could not start: ${error.message}`));
    child.on('exit', (code, signal) => {
      // Stopped from outside while its panel is on screen: the panel starts it again, once a minute at most.
      const again = !run.stopped && code === null && signal !== null && this.viewers.has(key) && Date.now() - (this.restarted.get(key) ?? -Infinity) >= CANVAS_RESTART_GAP_MS;
      if (again) this.restarted.set(key, Date.now());
      ended(again ? `Something outside Seshboard stopped the canvas (${signal}). Its panel is open, so it starts again.` : canvasExitText(run.stopped, code, signal), again);
    });
    this.deps.changed(folder);
    return run;
  }

  private call(run: Running, message: { type: 'open' | 'close'; ctx: CanvasContext } | { type: 'action'; name: string; input: unknown; ctx: CanvasContext }): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const id = run.nextId++;
      const timer = setTimeout(() => {
        run.pending.delete(id);
        reject(new CanvasError('FAILED', 'The canvas did not answer in time.'));
      }, this.timeouts.call);
      run.pending.set(id, { resolve, reject, timer });
      try {
        run.child.send({ ...message, id } as ToCanvas);
      } catch (error) {
        run.pending.delete(id);
        clearTimeout(timer);
        reject(new CanvasError('FAILED', error instanceof Error ? error.message : String(error)));
      }
    });
  }

  private settle(run: Running, error: Error): void {
    run.refuse(error);
    for (const waiting of run.pending.values()) {
      clearTimeout(waiting.timer);
      waiting.reject(error);
    }
    run.pending.clear();
  }

  /** close() with a moment to tidy up, then the process: SIGTERM, and SIGKILL when it stays. */
  private async stopRun(key: string, run: Running, failure?: string): Promise<void> {
    run.stopped = true;
    if (run.info && run.opened && run.child.connected) {
      await Promise.race([this.call(run, { type: 'close', ctx: this.context(run) }).catch(() => {}), new Promise((resolve) => setTimeout(resolve, 2_000))]);
    }
    this.running.delete(key);
    if (run.idle) clearTimeout(run.idle);
    this.settle(run, new CanvasError('UNAVAILABLE', 'The canvas stopped.'));
    if (failure) this.failed.set(key, { error: failure, log: [...run.log] });
    else this.lastLog.set(key, [...run.log]);
    if (run.child.exitCode !== null || run.child.signalCode !== null) return;
    const exited = this.exited(run.child);
    run.child.kill();
    await exited;
  }
}
