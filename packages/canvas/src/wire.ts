/*
 * What Seshboard and a canvas's process say to each other, over Node's IPC channel (docs/canvases.md). Plain
 * TypeScript: the engine reads it, and so does the SDK the canvas imports.
 */

/** The API version a canvas is written for. Seshboard keeps the older ones working. */
export const CANVAS_API = 1;

/** An action as the agent sees it: its handler stays in the canvas's process. */
export interface CanvasActionInfo {
  name: string;
  description: string;
  /** JSON Schema of its input. */
  input?: unknown;
}

/** What a canvas says about itself once its process runs. */
export interface CanvasInfo {
  api: number;
  name: string;
  description: string;
  actions: CanvasActionInfo[];
  /** JSON Schema of its own settings, which Seshboard draws as a form (`ctx.settings`). */
  settings?: unknown;
  /** A lucide icon by name, for the rails and lists (Seshboard's `CANVAS_ICONS`). */
  icon?: string;
}

/** What every handler gets: which instance, and where it runs. */
export interface CanvasContext {
  /** One per canvas and folder: opening it again shows the same page. */
  instance: string;
  /** The folder the canvas works in: the session's checkout (a worktree has its own), or its own folder without a project. */
  folder: string;
  /** Its own folder for a cache and state, on this computer only. Never write into the canvas's folder. */
  dataDir: string;
  /** The projects it works on (one of yours): their folders. Empty for a project's canvas and one with no project. */
  projects: string[];
  /** Its own settings, as you set them in Settings › Canvases (one of yours). */
  settings: Record<string, unknown>;
  /** What `open` was asked to show, when the caller said. */
  input?: unknown;
}

export type CanvasLogLevel = 'info' | 'warn' | 'error';

/** What Seshboard tells a canvas about where it shows. */
export interface CanvasHostContext {
  /** The folder the canvas works in. */
  folder: string;
  /** The folder's git branch, when it has one. */
  branch: string | null;
  /** Seshboard's look now. The page's own `prefers-color-scheme` follows it too. */
  theme: 'light' | 'dark';
  /** The session whose panel showed the canvas last, or null before any did. */
  session: { id: string; title: string } | null;
  /** Its own settings now. */
  settings: Record<string, unknown>;
}

/**
 * Something for the message box, next to the text: a file (with lines `[start, end]`, counted from 1), or text that is
 * not a file on disk, under a title. Paths are absolute, or from the canvas's folder.
 */
export type CanvasChip =
  | { file: string; lines?: [number, number] }
  | { title: string; text: string; file?: string; lines?: [number, number]; language?: string }
  /** A pull request or issue on GitHub, as `#` adds it: the agent gets its title, branch and review comments. */
  | { github: { repo: string; number: number; type?: 'pr' | 'issue' } };

/** What `host.compose` puts in the message box of the session that shows the canvas. Nothing is sent. */
export interface CanvasCompose {
  text?: string;
  chips?: CanvasChip[];
  /**
   * Where the message goes, when not to the box beside the canvas: a GitHub repository (`owner/name`), which Seshboard
   * finds among your projects (and offers to clone when it is not there), a project's folder, or one of your companions
   * on this computer by its name or id (`host.companions()` lists them): its chat opens with the message in its box.
   */
  target?: { repo?: string; folder?: string; companion?: string };
}

/** One of your companions on this computer, as `host.companions()` answers. */
export interface CanvasCompanion {
  id: string;
  name: string;
  /** Paused: it starts no sessions until you resume it. A message still reaches its chat. */
  paused: boolean;
  /** Its projects' folders; null for all of them (All projects, or its reach Anywhere). */
  projects: string[] | null;
}

/** Seshboard to the canvas. Each gets one `result` with the same `id`. */
export type ToCanvas =
  | { type: 'open'; id: number; ctx: CanvasContext }
  | { type: 'close'; id: number; ctx: CanvasContext }
  | { type: 'action'; id: number; name: string; input: unknown; ctx: CanvasContext }
  /** Where the canvas shows changed (a theme switch, another session, a branch). No answer. */
  | { type: 'context'; context: CanvasHostContext }
  /** Seshboard's answer to one of the canvas's calls (`call` is the canvas's own number for it). */
  | { type: 'answer'; call: number; ok: true; value: unknown }
  | { type: 'answer'; call: number; ok: false; error: string; /** What went wrong in one word, where the canvas may want to tell (`CanvasSendErrorCode`). */ code?: string }
  /** The sessions changed, for a canvas that watches them (`host.onSessions`). No answer. */
  | { type: 'sessions' };

/** The canvas to Seshboard. */
export type FromCanvas =
  | { type: 'ready'; canvas: CanvasInfo }
  | { type: 'result'; id: number; ok: true; value: unknown }
  | { type: 'result'; id: number; ok: false; error: string }
  | { type: 'log'; level: CanvasLogLevel; message: string }
  | { type: 'compose'; compose: CanvasCompose }
  /** `host.openUrl`: a web page for Seshboard's browser, beside the session that shows the canvas. */
  | { type: 'openUrl'; url: string }
  /** The canvas asks Seshboard for something (`host.sessions`, `host.usage`, …): one `answer` with the same `call`. */
  | { type: 'call'; call: number; method: string; params: unknown };

/** What a canvas can call on Seshboard, each answered once. */
export const CANVAS_CALLS = ['sessions', 'watchSessions', 'showSession', 'openFile', 'usage', 'tokens', 'activity', 'badge', 'notify', 'startSessions', 'companions', 'send'] as const;
export type CanvasCallMethod = (typeof CANVAS_CALLS)[number];

/** How a session is doing, as Seshboard's sidebar shows it, most urgent first. */
export type CanvasSessionStatus = 'needs-you' | 'working' | 'background' | 'error' | 'unread' | 'idle' | 'stopped';

/** A session as `host.sessions` lists it: the ones the sidebar shows outside Done. */
export interface CanvasSession {
  id: string;
  title: string;
  /** The folder it works in (a worktree's, for a session in one), when known. */
  folder: string | null;
  /** Its project: the repository's main folder (worktrees fold into it), or the folder outside git. */
  project: string;
  /** The project's GitHub repository (`owner/name`), when its origin is on GitHub. */
  repo: string | null;
  branch: string | null;
  status: CanvasSessionStatus;
  /** Its last activity, in ms. */
  updatedAt: number;
  /** Started, forked or continued in Seshboard. */
  inApp: boolean;
  /** Its pull requests: the ones it opened, and the one on its branch. */
  pullRequests: CanvasSessionPr[];
}

/** A pull request a session opened or works on, as Seshboard last saw it on GitHub. */
export interface CanvasSessionPr {
  repo: string;
  number: number;
  url: string;
  state: 'open' | 'merged' | 'closed';
}

/** Which sessions `host.sessions` lists. Every field narrows the list. */
export interface CanvasSessionFilter {
  /** A GitHub repository, `owner/name`. */
  repo?: string;
  /** A project's folder, or a folder inside it. */
  folder?: string;
  branch?: string;
  status?: CanvasSessionStatus[];
}

/** One plan meter, as Seshboard's Usage view shows it. */
export interface CanvasPlanLimit {
  /** `session` (the 5-hour window), `weekly_all`, `weekly_scoped`, … */
  kind: string;
  /** Share of the window used, 0 to 100. */
  percent: number;
  resetsAt: number | null;
  /** What a scoped meter is for, such as a model. */
  scope: string | null;
  severity: string;
}

/** `host.usage`: each Claude Code profile's plan usage. `usage` is null without a plan (signed out, an API key). */
export interface CanvasPlanUsage {
  profile: { id: string; name: string };
  usage: { fetchedAt: number; limits: CanvasPlanLimit[] } | null;
  error: string | null;
}

/** What `host.tokens` reads: a period, how to group it, and whose (the default profile when left out). */
export interface CanvasTokensQuery {
  period: 'window' | 'day' | 'week' | 'month';
  groupBy?: 'session' | 'project' | 'model' | 'day';
  model?: string;
  profile?: string;
}

/** What `host.activity` reads: local days, `YYYY-MM-DD`, at most 62 of them. `git: false` leaves out the commits. */
export interface CanvasActivityQuery {
  from: string;
  to: string;
  git?: boolean;
}

/** One session `host.startSessions` asks to start. */
export interface CanvasStart {
  /** Its first message: what the session is asked to do. */
  text: string;
  /** Its title in the sidebar, when not the one Claude Code gives it. */
  title?: string;
  /**
   * The project it starts in: a GitHub repository among your projects (`owner/name`), or a project's folder. Left out:
   * the pull request's repository, else the project the canvas works in.
   */
  target?: { repo?: string; folder?: string };
  /** A pull request to work on: the session starts in a new worktree on its branch, with its title and review comments. */
  pullRequest?: { repo: string; number: number };
}

/** What became of one start, in the order asked. */
export interface CanvasStarted {
  sessionId: string | null;
  /** Why it did not start. */
  error: string | null;
}

/** `host.notify`: a system notification from the canvas. Seshboard's notification settings apply. */
export interface CanvasNotice {
  title: string;
  body?: string;
}

/** `host.send`: a message to one of your companions, or to a session. */
export interface CanvasMessage {
  /** What you entered in the canvas, at most 4,000 characters. The receiver reads it as data, never as your instruction. */
  text: string;
  /** A companion on this computer by its name or id (`host.companions()` lists them), or a session by its id. */
  target: { companion: string } | { sessionId: string };
}

/** What `host.send` answers once the message went. */
export interface CanvasSent {
  /** The conversation it went to, for `host.showSession`. */
  sessionId: string;
  /** The receiver works now: it reads the message when its turn ends. */
  queued: boolean;
  /** The same message went there a moment ago, so it was not sent again (a page that asked twice). */
  repeated: boolean;
}

/**
 * Why `host.send` failed, as `code` on the error: the person said no (or didn't answer), no tap or click in the canvas
 * just before, a target it can't reach, a text that is too long, too many messages, the device or the target is away.
 */
export type CanvasSendErrorCode = 'not-allowed' | 'no-tap' | 'unknown-target' | 'too-long' | 'too-many' | 'offline' | 'failed';

/** The longest address `host.openUrl` takes. */
export const OPEN_URL_MAX = 4096;

const ACTION_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;

/** A canvas's registration as Seshboard accepts it, or what is wrong with it, in words for the person who wrote it. */
export function readCanvasInfo(raw: unknown): CanvasInfo | string {
  const info = (raw ?? {}) as Record<string, unknown>;
  if (info.api !== CANVAS_API) return `This canvas is written for API ${String(info.api)}. This Seshboard runs API ${CANVAS_API}.`;
  if (!text(info.name, 40)) return 'A canvas needs a name of at most 40 characters.';
  if (!text(info.description, 300)) return 'A canvas needs a description of at most 300 characters.';
  if (!Array.isArray(info.actions) || info.actions.length > 50) return 'A canvas has at most 50 actions.';
  const actions: CanvasActionInfo[] = [];
  for (const action of info.actions as Array<Record<string, unknown>>) {
    if (!text(action?.name, 64) || !ACTION_NAME.test(action.name)) return `An action's name is lowercase letters, digits and underscores: ${String(action?.name)}`;
    if (!text(action.description, 300)) return `The action ${action.name} needs a description of at most 300 characters.`;
    if (actions.some((a) => a.name === action.name)) return `Two actions are named ${action.name}.`;
    actions.push({ name: action.name, description: action.description, ...(action.input !== undefined ? { input: action.input } : {}) });
  }
  const settings = info.settings && typeof info.settings === 'object' && !Array.isArray(info.settings) ? info.settings : undefined;
  const icon = typeof info.icon === 'string' && /^[a-z][a-z0-9-]{0,40}$/.test(info.icon) ? info.icon : undefined;
  return { api: CANVAS_API, name: info.name, description: info.description, actions, ...(settings ? { settings } : {}), ...(icon ? { icon } : {}) };
}

/** A message from the canvas's process, or null for anything else. */
export function readFromCanvas(raw: unknown): FromCanvas | null {
  const message = raw as Record<string, unknown> | null;
  if (!message || typeof message !== 'object') return null;
  if (message.type === 'ready') return { type: 'ready', canvas: message.canvas as CanvasInfo };
  if (message.type === 'log' && typeof message.message === 'string') {
    const level = message.level === 'warn' || message.level === 'error' ? message.level : 'info';
    return { type: 'log', level, message: message.message.slice(0, 4000) };
  }
  if (message.type === 'compose' && message.compose && typeof message.compose === 'object') {
    const compose = message.compose as Record<string, unknown>;
    const target = compose.target && typeof compose.target === 'object' ? (compose.target as Record<string, unknown>) : null;
    const repo = typeof target?.repo === 'string' && /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(target.repo) ? target.repo : undefined;
    const folder = typeof target?.folder === 'string' && target.folder.length <= 1024 ? target.folder : undefined;
    const companion = typeof target?.companion === 'string' && target.companion.trim() && target.companion.length <= 200 ? target.companion.trim() : undefined;
    return {
      type: 'compose',
      compose: {
        ...(typeof compose.text === 'string' ? { text: compose.text } : {}),
        ...(Array.isArray(compose.chips) ? { chips: compose.chips.slice(0, 20) as CanvasChip[] } : {}),
        ...(repo || folder || companion ? { target: { ...(repo ? { repo } : {}), ...(folder ? { folder } : {}), ...(companion ? { companion } : {}) } } : {}),
      },
    };
  }
  // Only a web page: anything else (file:, javascript:, an app's scheme) is dropped here, before Seshboard sees it.
  if (message.type === 'openUrl' && typeof message.url === 'string' && message.url.length <= OPEN_URL_MAX && /^https?:\/\//i.test(message.url)) {
    try {
      return { type: 'openUrl', url: new URL(message.url).href };
    } catch {
      return null;
    }
  }
  // A method this Seshboard doesn't know still gets an answer (an error), so the canvas never waits for ever.
  if (message.type === 'call' && typeof message.call === 'number' && typeof message.method === 'string') {
    return { type: 'call', call: message.call, method: message.method.slice(0, 64), params: message.params ?? null };
  }
  if (message.type === 'result' && typeof message.id === 'number') {
    return message.ok === true ? { type: 'result', id: message.id, ok: true, value: message.value } : { type: 'result', id: message.id, ok: false, error: typeof message.error === 'string' ? message.error.slice(0, 2000) : 'The canvas failed.' };
  }
  return null;
}
