import type { VibeAppServer, VibeNotification, VibeServerRequest } from './vibeAppServer.ts';
import type { Methods, VibeSessionItem } from './vibeProtocol.ts';

type Handlers = { [M in keyof Methods]?: (params: Methods[M]['params']) => Methods[M]['result'] | Promise<Methods[M]['result']> };

export type FakeVibeServer = VibeAppServer & {
  calls: Array<{ method: string; params: unknown; options?: unknown }>;
  disposed: number;
  /** A notification (a running session's events) sent to the listeners, as the real process would. */
  notify(notification: VibeNotification): void;
  /** A request from the process (a card to show) put to the handler, or refused when there is none. */
  ask(request: VibeServerRequest, signal?: AbortSignal): Promise<unknown>;
  /** Replaces one handler mid-test (a rewind that fails the second time). */
  setHandler<M extends keyof Handlers>(method: M, handler: NonNullable<Handlers[M]>): void;
  /** Ends the process: the exit listeners run, what still waits on a request fails. */
  exit(): void;
  holds(): number;
  /** The session attached to this connection (`oneSession`). */
  root(): string | null;
};

/** What Vibe sends to the connection's attached session only. */
const SESSION_SCOPED = new Set<string>(['turn/start', 'turn/steer', 'turn/interrupt', 'callback/result', 'config/model/write', 'session/approvalPolicy/update', 'session/rewind', 'session/rewind/read', 'mcp/read', 'session/stop', 'session/context/read', 'session/compact', 'mcp/toggle', 'mcp/refresh']);

/**
 * An in-memory `vibe-app-server` for tests (the client itself is tested on its own): answers with `handlers`, records
 * each request, and fails what it has no handler for.
 */
export function fakeVibeServer(handlers: Handlers, { oneSession = false }: { oneSession?: boolean } = {}): FakeVibeServer {
  const calls: Array<{ method: string; params: unknown; options?: unknown }> = [];
  const notifications = new Set<(notification: VibeNotification) => void>();
  const exits = new Set<() => void>();
  let handler: ((request: VibeServerRequest, signal: AbortSignal) => Promise<unknown>) | null = null;
  let holdCount = 0;
  let root: string | null = null;
  const server = {
    calls,
    disposed: 0,
    async request(method: keyof Methods, params: never, options?: { timeoutMs?: number }) {
      calls.push({ method, params, ...(options ? { options } : {}) });
      const handle = handlers[method] as ((params: unknown) => unknown) | undefined;
      if (!handle) throw new Error(`No handler for ${method}`);
      const p = (params ?? {}) as { sessionId?: string; attach?: boolean };
      // As Vibe's own: one session attached per connection. A session-scoped request about any other fails, and a
      // start, resume or attached fork takes the connection over.
      if (oneSession && SESSION_SCOPED.has(method) && p.sessionId !== root) throw new Error(`Session not found: ${p.sessionId}`);
      const result = await handle(params);
      if (oneSession && (method === 'session/start' || method === 'session/resume' || (method === 'session/fork' && p.attach))) {
        root = (result as { state?: { session?: { id?: string } } }).state?.session?.id ?? p.sessionId ?? null;
      }
      if (oneSession && method === 'session/stop') root = null;
      return result;
    },
    root: () => root,
    onNotification(listener: (notification: VibeNotification) => void) {
      notifications.add(listener);
      return () => notifications.delete(listener);
    },
    handleRequests(set: ((request: VibeServerRequest, signal: AbortSignal) => Promise<unknown>) | null) {
      handler = set;
    },
    onExit(listener: () => void) {
      exits.add(listener);
      return () => exits.delete(listener);
    },
    hold() {
      holdCount++;
      return () => holdCount--;
    },
    pid: () => 4242,
    notify(notification: VibeNotification) {
      for (const listener of notifications) listener(notification);
    },
    async ask(request: VibeServerRequest, signal: AbortSignal = new AbortController().signal) {
      if (!handler) throw new Error('No handler for the server’s requests');
      return handler(request, signal);
    },
    setHandler(method: string, set: unknown) {
      (handlers as Record<string, unknown>)[method] = set;
    },
    exit() {
      for (const listener of exits) listener();
    },
    holds: () => holdCount,
    async dispose() {
      server.disposed++;
    },
  };
  return server as unknown as FakeVibeServer;
}

/** A session as `session/list` returns it, with what a test doesn't care about filled in. */
export function session(id: string, extra: Partial<VibeSessionItem> = {}): VibeSessionItem {
  return {
    id,
    title: null,
    preview: `Prompt of ${id.slice(0, 4)}`,
    cwd: '/work/app',
    createdAt: 1_762_400_000_000,
    updatedAt: 1_762_400_100_000,
    model: 'mistral-large-latest',
    parentSessionId: null,
    rootSessionId: id,
    archivedAt: null,
    tokenUsage: null,
    ...extra,
  };
}
