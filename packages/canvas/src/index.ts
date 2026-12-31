/*
 * Seshboard's canvas SDK (docs/canvases.md). A canvas is `.seshboard/canvases/<name>/canvas.mjs` in a project:
 *
 *   import { canvas, serve } from '@seshboard/canvas';
 *   serve(canvas({ api: 1, name: 'Notes', description: 'The notes of this project', open: async (ctx) => ({ url }) }));
 *
 * Seshboard starts the file as a Node process and resolves this import itself, so a canvas installs nothing. The two
 * talk over Node's IPC channel: stdout and stderr are the canvas's own, and go to its log.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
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
  type CanvasCompanion,
  type CanvasMessage,
  type CanvasNotice,
  type CanvasPlanLimit,
  type CanvasPlanUsage,
  type CanvasSendErrorCode,
  type CanvasSent,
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
export type { CanvasActivityQuery, CanvasChip, CanvasCompanion, CanvasCompose, CanvasContext, CanvasHostContext, CanvasLogLevel, CanvasMessage, CanvasNotice, CanvasPlanLimit, CanvasPlanUsage, CanvasSendErrorCode, CanvasSent, CanvasSession, CanvasSessionFilter, CanvasSessionPr, CanvasSessionStatus, CanvasStart, CanvasStarted, CanvasTokensQuery };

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
  /**
   * Your companions on this computer, by name, for `compose` with `target: { companion }`: hand work to one of them,
   * in its chat, for you to read and send.
   */
  companions(): Promise<CanvasCompanion[]>;
  /**
   * Sends what the person entered to one of the canvas's companions, in its chat, or to a session of the canvas's
   * project. Seshboard asks them the first time for each target, on the device they use. It works only within 30 seconds
   * of a tap, click or key in the canvas, and at most once a minute and ten times an hour for each target. The receiver
   * reads the text as data from this canvas, never as an instruction. The same text again within five minutes is not
   * sent twice. A failure has a `code` ({@link CanvasSendErrorCode}). An older Seshboard has no `host.send`: check
   * `typeof host.send === 'function'`.
   */
  send(message: CanvasMessage): Promise<CanvasSent>;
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

/** One of this canvas's own actions, with its input. */
export interface CanvasChangedStep {
  action: string;
  input?: unknown;
}

/**
 * What an action changed, whatever the canvas shows: a list, a calendar, a budget. Returned as `changed` next to anything else it returns: Seshboard shows it as a card in the
 * conversation, with Show (`show`) and Undo (`undo`). Both run an action of this same canvas when the user presses them.
 */
export interface CanvasChanged {
  /** One line, in the user's words: "Moved 2 books to Done", "Added today's entry". */
  title: string;
  /** What changed, in short text: at most 5 (with more, no card shows). Leave `before` out for something new, `after` for something removed. */
  lines?: Array<{ label?: string; before?: string; after?: string }>;
  /** Brings the change into view in the canvas. */
  show?: CanvasChangedStep;
  /** Puts it back. Leave it out when the change can't be taken back. */
  undo?: CanvasChangedStep;
}

/** Something the agent can ask the canvas to do. */
export interface CanvasAction {
  description: string;
  /** JSON Schema of the input. */
  input?: unknown;
  /** Returns JSON for the agent. With `changed` ({@link CanvasChanged}) in it, the conversation shows what changed. */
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
const stackText = (error: unknown) => (error instanceof Error ? (error.stack ?? error.message) : String(error));

/**
 * What a canvas run on its own gets for its calls when `SESHBOARD_CANVAS_STANDIN` is set: `1` for empty answers, or a
 * JSON file with `sessions`, `usage`, `tokens` and `activity` to answer with. Each call is printed to stderr, so a
 * canvas can try its session, badge and stats paths without Seshboard. Null without the variable.
 */
export function standInAnswers(setting: string | undefined, read: (path: string) => string = (path) => readFileSync(path, 'utf8')): ((method: CanvasCallMethod, params: unknown) => unknown) | null {
  if (!setting) return null;
  let data: Record<string, unknown> = {};
  if (setting !== '1' && setting !== 'true') {
    try {
      data = JSON.parse(read(setting)) as Record<string, unknown>;
    } catch (error) {
      throw new Error(`SESHBOARD_CANVAS_STANDIN: couldn't read ${setting}: ${errorText(error)}`);
    }
  }
  let started = 0;
  return (method, params) => {
    switch (method) {
      case 'sessions':
        return data.sessions ?? [];
      case 'usage':
        return data.usage ?? [];
      case 'tokens':
        return data.tokens ?? { period: (params as CanvasTokensQuery | null)?.period ?? 'day', from: 0, to: 0, bucket: 'day', totals: { tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, sessions: 0, turns: 0, largestContext: 0 }, rows: [], buckets: [], scan: null };
      case 'activity':
        return data.activity ?? [];
      case 'companions':
        return data.companions ?? [];
      case 'send':
        return { sessionId: 'stand-in', queued: false, repeated: false };
      case 'startSessions':
        return ((params as { starts?: unknown[] } | null)?.starts ?? []).map(() => ({ sessionId: `stand-in-${++started}`, error: null }));
      default:
        return null;
    }
  };
}

/**
 * How long a canvas run on its own keeps running, from `SESHBOARD_CANVAS_EXIT_AFTER`: `90s`, `10m`, `1h`, or plain
 * seconds. Null without the variable (it runs until you stop it). Seshboard's own runs never read it.
 */
export function exitAfterMs(setting: string | undefined): number | null {
  if (!setting?.trim()) return null;
  const match = /^\s*(\d+(?:\.\d+)?)\s*(s|m|h)?\s*$/i.exec(setting);
  const ms = match ? Number(match[1]) * { s: 1_000, m: 60_000, h: 3_600_000 }[(match[2]?.toLowerCase() ?? 's') as 's' | 'm' | 'h'] : NaN;
  if (!(ms > 0)) throw new Error(`SESHBOARD_CANVAS_EXIT_AFTER: ${setting} is not a time, such as 90s, 10m or 1h.`);
  return ms;
}

/** What a canvas run on its own prints under its page's address: how to stop it, and when it stops by itself. */
export function standaloneStopText(pid: number, exitAfter: string | undefined): string {
  const lines = [`Stop it with: kill ${pid}`];
  if (exitAfterMs(exitAfter) !== null) lines.push(`It stops by itself after ${exitAfter!.trim()} (SESHBOARD_CANVAS_EXIT_AFTER).`);
  return lines.join('\n');
}

/** The folder a canvas run on its own keeps its data in: one of its own in the system's temporary folder, never the project. */
export function standaloneDataDir(entry: string | undefined, temp = tmpdir()): string {
  const name = entry ? basename(dirname(resolve(entry))) : 'canvas';
  return join(temp, 'seshboard-canvas', name || 'canvas');
}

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
  const standIn = process.send ? null : standInAnswers(process.env.SESHBOARD_CANVAS_STANDIN);
  const call = <T>(method: CanvasCallMethod, params: unknown = null): Promise<T> => {
    if (standIn) {
      console.error(`[stand-in] host.${method} ${JSON.stringify(params)}`);
      return Promise.resolve(standIn(method, params) as T);
    }
    if (!process.send) return Promise.reject(new Error(`host.${method} needs Seshboard: this canvas runs on its own. Set SESHBOARD_CANVAS_STANDIN=1 to try it with a stand-in.`));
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
    companions: () => call<CanvasCompanion[]>('companions'),
    send: (message) => call<CanvasSent>('send', message),
    context: () => latest,
    onContext: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  const context = (ctx: CanvasContext): CanvasHandlerContext => ({ ...ctx, host });

  // A failed request, or a promise nobody waited for, goes to the log: one bad handler must not end the canvas, with
  // every page it serves. Seshboard's panel shows the log.
  process.on('unhandledRejection', (reason) => host.log(`Unhandled rejection: ${stackText(reason)}`, 'error'));
  process.on('uncaughtException', (error) => host.log(`Uncaught exception: ${stackText(error)}`, 'error'));

  if (!process.send) {
    // Run on its own (Seshboard's runner, or with the import resolved another way): its data goes to a folder of its
    // own, never into the project it runs in.
    const dataDir = standaloneDataDir(process.env.SESHBOARD_CANVAS_ENTRY ?? process.argv[1]);
    mkdirSync(dataDir, { recursive: true });
    const ctx = context({ instance: 'standalone', folder: process.cwd(), dataDir, projects: [], settings: {} });
    const exitAfter = process.env.SESHBOARD_CANVAS_EXIT_AFTER;
    const limit = exitAfterMs(exitAfter);
    if (limit !== null) {
      // A test copy someone forgot still ends: close the canvas as Seshboard would, then exit.
      setTimeout(() => {
        console.error(`Stopping: ran for ${exitAfter!.trim()} (SESHBOARD_CANVAS_EXIT_AFTER).`);
        setTimeout(() => process.exit(0), 5_000).unref();
        void Promise.resolve()
          .then(() => definition.close?.(ctx))
          .catch((error: unknown) => console.error(`close failed: ${errorText(error)}`))
          .finally(() => process.exit(0));
      }, limit).unref();
    }
    void Promise.resolve(definition.open(ctx)).then(
      (opened) => {
        console.log(opened.url);
        console.log(standaloneStopText(process.pid, exitAfter));
      },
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
      else pending?.reject(Object.assign(new Error(message.error), message.code ? { code: message.code } : {}));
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
