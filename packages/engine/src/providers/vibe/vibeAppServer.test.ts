import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { createVibeAppServer, type VibeAppServer, type VibeAppServerOptions, VibeServerError } from './vibeAppServer.ts';

const fake = fileURLToPath(new URL('./fixtures/fakeVibeAppServer.mjs', import.meta.url));
const servers: VibeAppServer[] = [];

/** An app server that runs the fake (`fixtures/fakeVibeAppServer.mjs`) with the user's own `node`. */
const fakeServer = (options: Partial<VibeAppServerOptions> = {}) => {
  const server = createVibeAppServer({
    binary: async () => ({ path: process.execPath, args: [fake], version: '3.2.0' }),
    env: async () => ({ ...process.env }),
    timeoutMs: 5000,
    ...options,
  });
  servers.push(server);
  return server;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const until = async (condition: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error('condition not met in time');
    await sleep(10);
  }
};

/** What the fake saw of the handshake, with the status answer. */
const seen = async (server: VibeAppServer) => ((await server.request('setup/status', {})) as unknown as { seen: { initialize: unknown; initialized: boolean; beforeInitialized: string[] } }).seen;

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.dispose()));
});

describe('createVibeAppServer', () => {
  it('lets one request take longer than the default, and times out one that takes longer than its own', async () => {
    const server = fakeServer({ timeoutMs: 100 });
    await expect(server.request('session/compact' as never, {} as never)).rejects.toMatchObject({ code: 'timeout' });
    const second = fakeServer({ timeoutMs: 100 });
    await expect(second.request('session/compact' as never, {} as never, { timeoutMs: 3000 })).resolves.toEqual({});
  });


  it('starts on the first request with initialize, then the initialized notification, then the request', async () => {
    const server = fakeServer({ clientVersion: '1.2.3' });
    expect(server.pid()).toBeNull();
    const result = await seen(server);
    expect(result.initialize).toEqual({ clientInfo: { name: 'seshboard', version: '1.2.3', entrypoint: 'programmatic' } });
    expect(result.initialized).toBe(true);
    expect(result.beforeInitialized).toEqual([]);
    expect(server.pid()).toEqual(expect.any(Number));
  });

  it('answers several requests that run at once from one process', async () => {
    const server = fakeServer();
    const results = await Promise.all([300, 150, 0].map((limit) => server.request('session/list', { limit })));
    expect(results.map((r) => r.items[0]!.id)).toEqual(['s-300', 's-150', 's-0']);
  });

  it("rejects with Vibe's own error", async () => {
    const server = fakeServer();
    const error = await server.request('boom' as 'setup/status', {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(VibeServerError);
    expect(error).toMatchObject({ code: 'rpc', rpcCode: -32601 });
    expect((error as Error).message).toContain('boom');
    await expect(server.request('broken' as 'setup/status', {})).rejects.toMatchObject({ code: 'rpc', rpcCode: 'internal_error' });
  });

  it('rejects what it has no answer for with notInstalled when the binary is missing', async () => {
    const server = fakeServer({ binary: async () => null });
    const error = await server.request('setup/status', {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(VibeServerError);
    expect((error as Error).message).toContain("isn't installed");
  });

  it('stops when idle, and the next request starts it again', async () => {
    const server = fakeServer({ idleMs: 50, killGraceMs: 200 });
    await server.request('setup/status', {});
    const first = server.pid();
    expect(first).toEqual(expect.any(Number));
    await until(() => server.pid() === null, 3000);
    expect(server.pid()).toBeNull();
    await server.request('setup/status', {});
    expect(server.pid()).toEqual(expect.any(Number));
  });

  it('fails the requests in flight when the process ends, and the next one starts a fresh process', async () => {
    const server = fakeServer({ killGraceMs: 200 });
    await server.request('setup/status', {});
    const pid = server.pid()!;
    const failing = server.request('session/list', { limit: 60_000 }).catch((e: unknown) => e);
    process.kill(pid);
    const error = (await failing) as Error;
    expect(error).toBeInstanceOf(VibeServerError);
    expect(error).toMatchObject({ code: 'exited' });
    const again = await server.request('setup/status', {});
    expect((again as unknown as { seen: unknown }).seen).toEqual(expect.anything());
  });

  it('declares its capabilities with initialize, and leaves them out when it has none', async () => {
    const withCallbacks = fakeServer({ capabilities: { callbackKinds: ['approval', 'user_input'] } });
    expect(((await seen(withCallbacks)).initialize as { capabilities?: unknown }).capabilities).toEqual({ callbackKinds: ['approval', 'user_input'] });
    const plain = fakeServer();
    expect((await seen(plain)).initialize).toEqual({ clientInfo: { name: 'seshboard', version: '0', entrypoint: 'programmatic' } });
  });

  it('keeps the process from stopping for being idle while it is held', async () => {
    const server = fakeServer({ idleMs: 50, killGraceMs: 200 });
    await server.request('setup/status', {});
    const release = server.hold();
    const pid = server.pid()!;
    await sleep(200);
    expect(server.pid()).toBe(pid);
    release();
    await until(() => server.pid() === null, 3000);
    expect(server.pid()).toBeNull();
  });

  it('delivers the process\'s notifications, and answers its requests with the handler', async () => {
    const server = fakeServer({ capabilities: { callbackKinds: ['approval'] } });
    const notifications: Array<{ method: string; params?: unknown }> = [];
    const stop = server.onNotification((notification) => void notifications.push(notification));
    server.handleRequests(async (request) => ({ callbackId: (request.params as { callback: { callbackId: string } }).callback.callbackId, accepted: true }));
    try {
      const { turn } = await server.request('turn/start', { sessionId: 's-new', message: [{ type: 'text', text: 'hi' }] });
      expect(turn).toMatchObject({ id: 't-1', inputEntryId: 'e-in' });
      await until(() => notifications.some((n) => n.method === 'callback/answered'), 5000);
      const answered = notifications.find((n) => n.method === 'callback/answered')!.params as { answer: { result?: { callbackId: string; accepted: boolean } } };
      expect(answered.answer.result).toEqual({ callbackId: 'cb-1', accepted: true });
      expect(notifications.some((n) => n.method === 'history/entryAdded')).toBe(true);
    } finally {
      stop();
      server.handleRequests(null);
    }
  });

  it('refuses the process\'s requests when there is no handler', async () => {
    const server = fakeServer();
    const notifications: Array<{ method: string; params?: unknown }> = [];
    const stop = server.onNotification((notification) => void notifications.push(notification));
    try {
      await server.request('turn/start', { sessionId: 's-new', message: [{ type: 'text', text: 'hi' }] });
      await until(() => notifications.some((n) => n.method === 'callback/answered'), 5000);
      const answered = notifications.find((n) => n.method === 'callback/answered')!.params as { answer: { error?: { code: number } } };
      expect(answered.answer.error?.code).toBe(-32601);
    } finally {
      stop();
    }
  });
});
