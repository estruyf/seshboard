import type { VibeAppServer } from './vibeAppServer.ts';
import type { Methods, VibeSessionItem } from './vibeProtocol.ts';

type Handlers = { [M in keyof Methods]?: (params: Methods[M]['params']) => Methods[M]['result'] | Promise<Methods[M]['result']> };

export type FakeVibeServer = VibeAppServer & {
  calls: Array<{ method: string; params: unknown }>;
  disposed: number;
};

/**
 * An in-memory `vibe-app-server` for tests (the client itself is tested on its own): answers with `handlers`, records
 * each request, and fails what it has no handler for.
 */
export function fakeVibeServer(handlers: Handlers): FakeVibeServer {
  const calls: Array<{ method: string; params: unknown }> = [];
  const server = {
    calls,
    disposed: 0,
    async request(method: keyof Methods, params: never) {
      calls.push({ method, params });
      const handle = handlers[method] as ((params: unknown) => unknown) | undefined;
      if (!handle) throw new Error(`No handler for ${method}`);
      return handle(params);
    },
    pid: () => 4242,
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
