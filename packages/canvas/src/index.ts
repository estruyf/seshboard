/*
 * Seshboard's canvas SDK (docs/canvases.md). A canvas is `.seshboard/canvases/<name>/canvas.mjs` in a project:
 *
 *   import { canvas, serve } from '@seshboard/canvas';
 *   serve(canvas({ api: 1, name: 'Notes', description: 'The notes of this project', open: async (ctx) => ({ url }) }));
 *
 * Seshboard starts the file as a Node process and resolves this import itself, so a canvas installs nothing. The two
 * talk over Node's IPC channel: stdout and stderr are the canvas's own, and go to its log.
 */
import {
  CANVAS_API,
  type CanvasActivityQuery,
  type CanvasCallMethod,
  type CanvasChip,
  type CanvasCompose,
  type CanvasContext,
  type CanvasHostContext,
  type CanvasInfo,
  type CanvasLogLevel,
  type CanvasNotice,
  type CanvasPlanLimit,
  type CanvasPlanUsage,
  type CanvasSession,
  type CanvasSessionFilter,
  type CanvasSessionPr,
  type CanvasSessionStatus,
  type CanvasStart,
  type CanvasStarted,
  type CanvasTokensQuery,
  type FromCanvas,
  type ToCanvas,
} from './wire.ts';

export { CANVAS_API };
export type { CanvasActivityQuery, CanvasChip, CanvasCompose, CanvasContext, CanvasHostContext, CanvasLogLevel, CanvasNotice, CanvasPlanLimit, CanvasPlanUsage, CanvasSession, CanvasSessionFilter, CanvasSessionPr, CanvasSessionStatus, CanvasStart, CanvasStarted, CanvasTokensQuery };

/**
 * What `host.tokens` answers, as Seshboard's Usage view reads it: the period, its totals, one row per session, project,
 * model or day (`groupBy`), and the tokens per hour or day (`buckets`). `cost` is an estimate at API list prices, in
 * US dollars, never a charge. `scan` is set while Seshboard still reads transcripts for the first time.
 */
export interface CanvasTokens {
  period: CanvasTokensQuery['period'];
  from: number;
  to: number;
  bucket: 'hour' | 'day';
  totals: { tokens: CanvasTokenCounts; cost?: number; sessions: number; turns: number; largestContext: number };
  rows: Array<{ key: string; label: string; sessionId: string | null; projectRoot: string | null; model: string | null; sessions: number; turns: number; tokens: CanvasTokenCounts; cost?: number; share: number }>;
  buckets: Array<{ start: number; tokens: CanvasTokenCounts } & Record<string, unknown>>;
  scan: unknown;
}

/** Tokens by type. Thinking tokens are part of `output`. */
export interface CanvasTokenCounts {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** What one session did on one day, as Seshboard's Activity view shows it. A session over several days has a day each. */
export interface CanvasActivityDay {
  day: string;
  sessionId: string;
  title: string;
  projectRoot: string | null;
  projectName: string;
  firstAt: number;
  lastAt: number;
  /** The time Claude worked that day, without the pauses. */
  activeMs: number;
  /** Your prompts that day. */
  turns: number;
  /** At API list prices, in US dollars. Null when no model's price is known. */
  costUsd: number | null;
  tokens?: number;
  /** The working time per local hour, 24 values. */
  hours?: number[];
  [more: string]: unknown;
}

/** What a handler can ask of Seshboard. */
export interface CanvasHost {
  /** A line in the canvas's log. */
  log(message: string, level?: CanvasLogLevel): void;
  /**
   * Puts text and chips in the message box of the session that shows the canvas, for the person to read and send.
   * It never sends: a canvas can't spend the person's tokens.
   */
  compose(message: CanvasCompose): void;
  /**
   * Opens a web page (`http` or `https`) in Seshboard's browser: in the Browser panel of the session that shows the
   * canvas, or the Browser view when the canvas is open across the main area. With Seshboard's browser off, it opens
   * in the system browser. Nothing opens while the canvas is not on screen. At most five pages in ten seconds.
   */
  openUrl(url: string): void;
  /**
   * The sessions Seshboard's sidebar shows outside Done, newest first, with how each is doing. `filter` narrows them:
   * by GitHub repository (`owner/name`), project folder, branch or status.
   */
  sessions(filter?: CanvasSessionFilter): Promise<CanvasSession[]>;
  /**
   * Called when sessions change (one starts, works, needs you, finishes), at most once a second. Read them again with
   * `sessions()`. Returns a function that stops it.
   */
  onSessions(listener: () => void): () => void;
  /** Brings a session to the front in Seshboard, as a click on its row in the sidebar does. */
  showSession(sessionId: string): Promise<void>;
  /** Opens a file in the user's editor, at a line when given. A path is absolute, or from the canvas's folder. */
  openFile(path: string, line?: number): Promise<void>;
  /** Each Claude Code profile's plan usage (the 5-hour and weekly limits), as the Usage view shows it. */
  usage(): Promise<CanvasPlanUsage[]>;
  /** Where the tokens went in a period, by session, project, model or day, as the Usage view's Tokens tab reads it. */
  tokens(query: CanvasTokensQuery): Promise<CanvasTokens>;
  /** What every session did per day, as the Activity view reads it. */
  activity(query: CanvasActivityQuery): Promise<CanvasActivityDay[]>;
  /**
   * A count or a short word on the canvas's icon (on the session's rail, the activity bar and the Canvases list), such
   * as how many pull requests wait for you. 0, '' or null takes it away. A number over 99 shows as 99+.
   */
  badge(value: number | string | null): Promise<void>;
  /**
   * A system notification, with the canvas's name. Seshboard's notification settings apply. At most one a minute and
   * ten an hour: one over that throws.
   */
  notify(notice: CanvasNotice): Promise<void>;
  /**
   * Starts sessions, at most 10, after the user says yes in a dialog that lists them: a canvas never starts one by
   * itself. The canvas must be on screen. Sessions start with the canvas's session settings (Settings › Canvases), else
   * the project's. Answers one entry per start, in order; throws when the user says no.
   */
  startSessions(starts: CanvasStart[]): Promise<CanvasStarted[]>;
  /** Where the canvas shows now: the folder, its branch, light or dark, the session beside it. Null until Seshboard said. */
  context(): CanvasHostContext | null;
  /** Called when that changes. Returns a function that stops it. */
  onContext(listener: (context: CanvasHostContext) => void): () => void;
}

/** What a handler gets. */
export interface CanvasHandlerContext extends CanvasContext {
  host: CanvasHost;
}

/** What `open` answers: the page to show, on this computer. */
export interface CanvasOpened {
  /** A page on `127.0.0.1` or `localhost`. */
  url: string;
  /** The panel's title, when it isn't the canvas's name. */
  title?: string;
}

/** Something the agent can ask the canvas to do. */
export interface CanvasAction {
  description: string;
  /** JSON Schema of the input. */
  input?: unknown;
  run(input: unknown, ctx: CanvasHandlerContext): unknown | Promise<unknown>;
}

export interface CanvasDefinition {
  /** The API version this canvas is written for. */
  api: typeof CANVAS_API;
  /** Its name on the rail and the panel, at most 40 characters. */
  name: string;
  /** One sentence for the agent and the trust question. */
  description: string;
  /** Starts (or finds) the page for this instance. Called again for the same instance, it answers with the same page. */
  open(ctx: CanvasHandlerContext): CanvasOpened | Promise<CanvasOpened>;
  /** The instance is done: stop its server. */
  close?(ctx: CanvasHandlerContext): void | Promise<void>;
  /** By name: lowercase letters, digits and underscores. */
  actions?: Record<string, CanvasAction>;
  /**
   * JSON Schema (an object with `properties`) of the canvas's own settings: Seshboard draws it as a form in
   * Settings › Canvases and passes the values in `ctx.settings`. Strings, numbers, booleans and enums.
   */
  settings?: Record<string, unknown>;
  /**
   * Its icon on the rails and lists: a lucide icon by name (`newspaper`, `git-pull-request`; the list is in Seshboard's
   * canvas_guide). An `icon.svg` in the canvas's folder wins over it. Without either, the canvas shows its letter.
   */
  icon?: string;
}

/** Declares a canvas. It only checks what would fail later anyway, with a message that says where. */
export function canvas(definition: CanvasDefinition): CanvasDefinition {
  if (!definition || typeof definition.open !== 'function') throw new Error('A canvas needs an open() that returns { url }.');
  return definition;
}

const describe = (definition: CanvasDefinition): CanvasInfo => ({
  api: definition.api,
  name: definition.name,
  description: definition.description,
  actions: Object.entries(definition.actions ?? {}).map(([name, action]) => ({ name, description: action.description, ...(action.input !== undefined ? { input: action.input } : {}) })),
  ...(definition.settings ? { settings: definition.settings } : {}),
  ...(definition.icon ? { icon: definition.icon } : {}),
});

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Runs the canvas for Seshboard: registers it, then answers open, close and the agent's actions. Started by hand
 * (`node canvas.mjs`, with no Seshboard on the other end) it opens one instance in the current folder and prints the
 * page's address, to try a canvas in a browser.
 */
export function serve(definition: CanvasDefinition): CanvasHost {
  const send = (message: FromCanvas) => void process.send?.(message);
  let latest: CanvasHostContext | null = null;
  const listeners = new Set<(context: CanvasHostContext) => void>();
  const sessionListeners = new Set<() => void>();
  // The canvas's calls on Seshboard, by their number, until each is answered.
  const calls = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  let nextCall = 1;
  const call = <T>(method: CanvasCallMethod, params: unknown = null): Promise<T> => {
    if (!process.send) return Promise.reject(new Error(`host.${method} needs Seshboard: this canvas runs on its own.`));
    const id = nextCall++;
    return new Promise<T>((resolve, reject) => {
      calls.set(id, { resolve: resolve as (value: unknown) => void, reject });
      send({ type: 'call', call: id, method, params });
    });
  };
  const host: CanvasHost = {
    log: (message, level = 'info') => (process.send ? send({ type: 'log', level, message: String(message) }) : void console.error(`[${level}] ${message}`)),
    compose: (compose) => (process.send ? send({ type: 'compose', compose }) : void console.error(`[compose] ${JSON.stringify(compose)}`)),
    openUrl: (url) => (process.send ? send({ type: 'openUrl', url: String(url) }) : void console.error(`[openUrl] ${url}`)),
    sessions: (filter) => call<CanvasSession[]>('sessions', filter ?? {}),
    onSessions: (listener) => {
      // Seshboard tells only a canvas that asked: the first listener asks.
      if (sessionListeners.size === 0) void call('watchSessions').catch((error: Error) => host.log(`onSessions: ${error.message}`, 'error'));
      sessionListeners.add(listener);
      return () => void sessionListeners.delete(listener);
    },
    showSession: (sessionId) => call('showSession', { sessionId }),
    openFile: (path, line) => call('openFile', { path, ...(line !== undefined ? { line } : {}) }),
    usage: () => call<CanvasPlanUsage[]>('usage'),
    tokens: (query) => call<CanvasTokens>('tokens', query),
    activity: (query) => call<CanvasActivityDay[]>('activity', query),
    badge: (value) => call('badge', { value }),
    notify: (notice) => call('notify', notice),
    startSessions: (starts) => call<CanvasStarted[]>('startSessions', { starts }),
    context: () => latest,
    onContext: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  const context = (ctx: CanvasContext): CanvasHandlerContext => ({ ...ctx, host });

  if (!process.send) {
    void Promise.resolve(definition.open(context({ instance: 'standalone', folder: process.cwd(), dataDir: process.cwd(), projects: [], settings: {} }))).then(
      (opened) => console.log(opened.url),
      (error) => {
        console.error(errorText(error));
        process.exitCode = 1;
      },
    );
    return host;
  }

  const run = async (message: Extract<ToCanvas, { id: number }>): Promise<unknown> => {
    if (message.type === 'open') {
      const opened = await definition.open(context(message.ctx));
      return { url: opened?.url, title: opened?.title };
    }
    if (message.type === 'close') return void (await definition.close?.(context(message.ctx)));
    const action = definition.actions?.[message.name];
    if (!action) throw new Error(`This canvas has no action named ${message.name}.`);
    return (await action.run(message.input, context(message.ctx))) ?? null;
  };
  process.on('message', (raw) => {
    const message = raw as ToCanvas;
    if (message?.type === 'context') {
      latest = message.context;
      for (const listener of listeners) {
        try {
          listener(latest);
        } catch (error) {
          host.log(`onContext failed: ${errorText(error)}`, 'error');
        }
      }
      return;
    }
    if (message?.type === 'answer') {
      const pending = calls.get(message.call);
      calls.delete(message.call);
      if (message.ok) pending?.resolve(message.value);
      else pending?.reject(new Error(message.error));
      return;
    }
    if (message?.type === 'sessions') {
      for (const listener of sessionListeners) {
        try {
          listener();
        } catch (error) {
          host.log(`onSessions failed: ${errorText(error)}`, 'error');
        }
      }
      return;
    }
    if (!message || !('id' in message) || typeof message.id !== 'number') return;
    void run(message).then(
      (value) => send({ type: 'result', id: message.id, ok: true, value }),
      (error) => send({ type: 'result', id: message.id, ok: false, error: errorText(error) }),
    );
  });
  // Seshboard went away: so does the canvas, with whatever it started.
  process.on('disconnect', () => process.exit(0));
  send({ type: 'ready', canvas: describe(definition) });
  return host;
}
