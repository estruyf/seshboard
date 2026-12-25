import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, connect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { afterEach, describe, expect, it } from 'vitest';
import { RpcError, type BackgroundTask, type SessionServer, type TerminalInfo } from '@seshboard/protocol';
import { checkServers } from './computerData.ts';
import { MAX_PORTS, PortForwards } from './portForwards.ts';
import { connectLocal, sessionServers } from './sessionServers.ts';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

/** A server that says `text` to who connects. */
async function says(text: string, host = '127.0.0.1', port = 0): Promise<number> {
  const server = createServer((socket) => socket.on('error', () => {}).end(text));
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen({ port, host }, resolve));
  cleanups.push(() => server.close());
  return (server.address() as AddressInfo).port;
}

/** What a server on this computer says, or null when nothing answers there. */
async function heard(port: number, host = '127.0.0.1'): Promise<string | null> {
  const socket = connect({ port, host });
  return buffer(socket).then((b) => b.toString(), () => null);
}

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

const server = (port: number): SessionServer => ({ port, url: `http://localhost:${port}/docs`, title: 'dev' });

/** Forwards of a computer whose servers are `state.servers`; a connection to one says "there <port>". */
function forwards(options: { pollMs?: number; awayMs?: number; ownPort?: number } = {}) {
  const state = { servers: [] as SessionServer[], error: null as Error | null, lists: 0, opened: [] as string[], logs: [] as string[] };
  const there = says('there');
  const all = new PortForwards({
    list: async () => {
      state.lists++;
      if (state.error) throw state.error;
      return state.servers;
    },
    open: async (_id, sessionId) => (state.opened.push(sessionId), connectLocal(await there, 'http://localhost')),
    log: (_level, message) => void state.logs.push(message),
    ownPort: () => options.ownPort ?? null,
    pollMs: options.pollMs ?? 20,
    ...(options.awayMs !== undefined ? { awayMs: options.awayMs } : {}),
  });
  cleanups.push(() => all.stop());
  return { all, state };
}

async function until(test: () => Promise<boolean>, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await test())) {
    if (Date.now() > end) throw new Error('Timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('Dev servers of a session on another computer', () => {
  it('opens each on its own port here, on both addresses of localhost, only once asked', async () => {
    const { all, state } = forwards();
    const [site, api] = [await freePort(), await freePort()];
    state.servers = [server(site), server(api)];
    expect((await all.servers('mac', 's1')).map((s) => s.localUrl)).toEqual([null, null]);
    expect(await heard(site)).toBeNull();
    expect((await all.forward('mac', 's1')).map((s) => s.localUrl)).toEqual([`http://localhost:${site}/docs`, `http://localhost:${api}/docs`]);
    expect(await heard(site)).toBe('there');
    expect(await heard(api)).toBe('there');
    expect(await heard(site, '::1')).toBe('there');
  });

  it.each(['127.0.0.1', '0.0.0.0', '::1'])('takes another port when a server here has it on %s, and leaves that one alone', async (host) => {
    const { all, state } = forwards();
    const taken = await says('here', host);
    state.servers = [server(taken)];
    const [forwarded] = await all.forward('mac', 's1');
    const local = Number(new URL(forwarded!.localUrl!).port);
    expect(local).not.toBe(taken);
    expect(await heard(local)).toBe('there');
    expect(await heard(taken, host === '::1' ? '::1' : '127.0.0.1')).toBe('here');
  });

  it('follows the servers: one that starts later gets a port, one that stops loses it', async () => {
    const { all, state } = forwards();
    const [site, api] = [await freePort(), await freePort()];
    state.servers = [server(site)];
    await all.forward('mac', 's1');
    state.servers = [server(api)];
    await until(async () => (await heard(api)) === 'there' && (await heard(site)) === null);
  });

  it('keeps the ports through a short disconnect, closes them after a long one, and opens them when it is back', async () => {
    const { all, state } = forwards({ awayMs: 400 });
    const site = await freePort();
    state.servers = [server(site)];
    await all.forward('mac', 's1');
    state.error = new RpcError('UNAVAILABLE', 'Not connected to this computer');
    const lists = state.lists;
    await until(async () => state.lists > lists + 2);
    expect(await heard(site)).toBe('there');
    await until(async () => (await heard(site)) === null);
    state.error = null;
    await until(async () => (await heard(site)) === 'there');
  });

  it('opens only so many ports for a session, and says so once', async () => {
    const { all, state } = forwards();
    const first = await freePort();
    state.servers = [server(first), ...Array.from({ length: 200 }, (_, i) => server(20_000 + i))];
    const servers = await all.forward('mac', 's1');
    expect(servers.filter((s) => s.localUrl)).toHaveLength(MAX_PORTS);
    await all.servers('mac', 's1');
    expect(state.logs.filter((line) => line.includes('servers'))).toHaveLength(1);
    // A place that comes free goes to the next one.
    state.servers = state.servers.slice(1);
    expect((await all.servers('mac', 's1')).filter((s) => s.localUrl)).toHaveLength(MAX_PORTS);
  });

  it('never takes a port of the system, or the one Remote needs here', async () => {
    const own = await freePort();
    const { all, state } = forwards({ ownPort: own });
    state.servers = [server(own), server(443)];
    const ports = (await all.forward('mac', 's1')).map((s) => Number(new URL(s.localUrl!).port));
    expect(ports[0]).not.toBe(own);
    expect(ports[1]).toBeGreaterThan(1023);
    expect(await heard(ports[0]!)).toBe('there');
    expect(await heard(own)).toBeNull();
  });

  it('lets go of one session’s ports, until it is forwarded again', async () => {
    const { all, state } = forwards();
    const site = await freePort();
    state.servers = [server(site)];
    await all.forward('mac', 's1');
    all.unforward('mac', 's2');
    expect(await heard(site)).toBe('there');
    all.unforward('mac', 's1');
    expect(await heard(site)).toBeNull();
    expect((await all.servers('mac', 's1')).map((s) => s.localUrl)).toEqual([null]);
    await all.forward('mac', 's1');
    expect(await heard(site)).toBe('there');
  });

  it('keeps the ports of a session that goes on under another id', async () => {
    const { all, state } = forwards();
    const site = await freePort();
    state.servers = [server(site)];
    await all.forward('mac', 's1');
    // The old id still answers for a list on its way.
    const old = all.servers('mac', 's1');
    state.servers = [];
    const late = all.servers('mac', 's1');
    state.servers = [server(site)];
    all.move('mac', 's1', 's2');
    await Promise.all([old, late]);
    expect(await heard(site)).toBe('there');
    expect(state.opened.at(-1)).toBe('s2');
    expect((await all.servers('mac', 's2')).map((s) => s.localUrl)).toEqual([`http://localhost:${site}/docs`]);
    all.unforward('mac', 's2');
    expect(await heard(site)).toBeNull();
  });

  it('ends when that computer says no, when it is removed here, and never starts when it said no at first', async () => {
    const { all, state } = forwards();
    const site = await freePort();
    state.servers = [server(site)];
    await all.forward('mac', 's1');
    state.error = new RpcError('FORBIDDEN', 'No Full access');
    await until(async () => (await heard(site)) === null);
    const asked = async () => {
      const before = state.lists;
      await new Promise((r) => setTimeout(r, 100));
      return state.lists - before;
    };
    expect(await asked()).toBe(0);
    state.error = new RpcError('UNAVAILABLE', 'Update Seshboard there');
    await expect(all.forward('mac', 's1')).rejects.toThrow('Update Seshboard there');
    expect(await asked()).toBe(0);
    state.error = null;
    await all.forward('mac', 's1');
    all.end('pc');
    expect(await heard(site)).toBe('there');
    all.end('mac');
    expect(await heard(site)).toBeNull();
  });
});

describe('A session’s dev servers', () => {
  const terminal = (over: Partial<TerminalInfo>): TerminalInfo => ({ id: 't', sessionId: 's1', kind: 'shell', title: 'zsh', cwd: '/p', pid: 1, cols: 80, rows: 24, exitCode: null, startedAt: 1, ...over });
  const task = (taskId: string, type = 'local_bash'): BackgroundTask => ({ taskId, type, description: `run ${taskId}`, startedAt: 1 });

  it('are those its running terminals and background commands printed, one per port', async () => {
    const root = mkdtempSync(join(tmpdir(), 'seshboard-servers-'));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const tasks = join(root, 'claude-501', '-work-web', 's1', 'tasks');
    mkdirSync(tasks, { recursive: true });
    writeFileSync(join(tasks, 'b1.output'), '  Local: http://localhost:3000/\n');
    writeFileSync(join(tasks, 'a1.output'), 'an agent that read about http://localhost:9999/\n');
    const servers = await sessionServers(
      's1',
      [],
      [
        terminal({ title: 'old', startedAt: 1, urls: ['http://localhost:5173/'] }),
        terminal({ title: 'new', startedAt: 2, urls: ['http://localhost:5173/app', 'http://127.0.0.1:5174/'] }),
        terminal({ title: 'stopped', exitCode: 0, urls: ['http://localhost:4000/'] }),
        terminal({ title: 'other', sessionId: 's2', urls: ['http://localhost:4001/'] }),
        terminal({ title: 'none' }),
      ],
      [task('b1'), task('a1', 'local_agent'), task('gone'), task('../../s2/tasks/b2')],
      [root, join(root, 'missing')],
    );
    expect(servers).toEqual([
      { port: 5173, url: 'http://localhost:5173/app', title: 'new' },
      { port: 5174, url: 'http://127.0.0.1:5174/', title: 'new' },
      { port: 3000, url: 'http://localhost:3000/', title: 'run b1' },
    ]);
  });

  it('of a command that went on over /clear are still found under the id it started with', async () => {
    const root = mkdtempSync(join(tmpdir(), 'seshboard-servers-'));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const tasks = join(root, 'claude', '-work-web', 'before', 'tasks');
    mkdirSync(tasks, { recursive: true });
    writeFileSync(join(tasks, 'b1.output'), '  Local: http://localhost:3000/\n');
    expect(await sessionServers('after', [], [], [task('b1')], [root])).toEqual([]);
    expect(await sessionServers('after', ['first', 'before'], [], [task('b1')], [root])).toMatchObject([{ port: 3000 }]);
  });

  it('leave out an address that names no server, and cut one that is too long', async () => {
    const long = `http://localhost:5174/callback?token=${'x'.repeat(2_000)}`;
    const servers = await sessionServers('s1', [], [terminal({ title: 'web', urls: ['http://localhost:0/', long, 'http://localhost:5173/'] })], [], []);
    expect(servers.map((s) => s.url)).toEqual(['http://localhost:5174', 'http://localhost:5173/']);
    // The same on the asking side, for what a newer Seshboard there may send.
    expect(checkServers({ servers: [{ port: 0, url: 'http://localhost:0/', title: 'web' }, servers[1]] })).toEqual([servers[1]]);
    expect(checkServers([])).toBeNull();
  });

  it('are the one the address means when another project has its port on 127.0.0.1', async () => {
    const port = await says('six', '::1');
    await says('four', '127.0.0.1', port);
    const said = async (url: string) => (await buffer(await connectLocal(port, url))).toString();
    expect(await said(`http://localhost:${port}/`)).toBe('six');
    expect(await said(`http://web.localhost:${port}/`)).toBe('six');
    expect(await said(`http://127.0.0.1:${port}/`)).toBe('four');
  });

  it('are reached on the address they listen on, whichever they printed', async () => {
    const port = await says('six', '::1');
    const socket = await connectLocal(port, `http://127.0.0.1:${port}/`);
    expect((await buffer(socket)).toString()).toBe('six');
    await expect(connectLocal(await freePort(), 'http://localhost/')).rejects.toThrow();
  });
});
