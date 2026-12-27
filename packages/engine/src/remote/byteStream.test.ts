import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Duplex, PassThrough } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { afterEach, describe, expect, it } from 'vitest';
import { generateKeyPair, MAX_FRAME_TEXT, REMOTE_DESKTOP_ORIGIN, REMOTE_FEATURE_STREAMS, RpcError, type Handlers, type RemoteContract } from '@seshboard/protocol';
import { openCacheDatabase } from '../db/database.ts';
import { ComputerLink, dialWebSocket, type Dial, type LinkState } from './computerLink.ts';
import { DeviceStore } from './devices.ts';
import { Pairing } from './pairing.ts';
import { MAX_STREAMS, RemoteServer, type RemoteServerOptions } from './remoteServer.ts';
import { client, handshake } from './testPhone.ts';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

async function until(test: () => boolean, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error('Timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
}

type OnStream = NonNullable<RemoteServerOptions['onStream']>;

/** Two computers: `server` is controlled, `link` is the other one's connection to it, with Full access unless `access` says otherwise. */
async function computers(onStream: OnStream | null, options: { access?: 'sessions' | 'full'; kind?: 'computer' | 'phone'; dial?: Dial; server?: Partial<RemoteServerOptions>; streamTimeoutMs?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'seshboard-streams-'));
  const cache = openCacheDatabase(join(dir, 'cache.sqlite'));
  cleanups.push(() => (cache.close(), rmSync(dir, { recursive: true, force: true })));
  const identity = generateKeyPair();
  const key = generateKeyPair();
  const devices = new DeviceStore(cache.db);
  const device = devices.add('MacBook Air', key.publicKey, options.kind ?? 'computer');
  devices.setAccess(device.id, options.access ?? 'full');
  const logs: string[] = [];
  const server = new RemoteServer({
    identity: () => identity,
    devices,
    pairing: new Pairing(() => {}),
    appVersion: '9.9.9',
    computerName: () => 'Studio Mac',
    origins: () => [REMOTE_DESKTOP_ORIGIN],
    log: (_level, message) => void logs.push(message),
    handlers: () => ({ 'sessions.list': () => ({ sessions: [], prompts: [] }) }) as unknown as Omit<Handlers<RemoteContract>, 'hello'>,
    ...(onStream ? { onStream } : {}),
    ...options.server,
  });
  const { port } = await server.start(0);
  cleanups.push(() => server.stop());
  let state: LinkState = { kind: 'connecting' };
  const link = new ComputerLink({ address: `http://127.0.0.1:${port}`, enginePublicKey: identity.publicKey, device: key, dial: options.dial ?? dialWebSocket({ origin: REMOTE_DESKTOP_ORIGIN }), onState: (next) => void (state = next), onEvent: () => {}, ...(options.streamTimeoutMs ? { streamTimeoutMs: options.streamTimeoutMs } : {}) });
  cleanups.push(() => link.stop());
  link.start();
  await until(() => state.kind === 'connected');
  return { server, devices, device, link, logs, port, key, identity, state: () => state };
}

/** A TCP server there, and what opens a connection to it. */
async function tcp(onSocket: (socket: Socket) => void): Promise<OnStream> {
  const server: Server = createServer({ allowHalfOpen: true }, onSocket);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => server.close());
  const { port } = server.address() as AddressInfo;
  return () =>
    new Promise((resolve, reject) => {
      const socket = connect({ port, host: '127.0.0.1', allowHalfOpen: true });
      socket.once('connect', () => resolve(socket)).once('error', reject);
    });
}

/** A stream socket opened by hand, as a computer that ignores `features` could: what it asks, and what comes back. */
async function rawStream(env: { port: number; key: ReturnType<typeof generateKeyPair>; identity: ReturnType<typeof generateKeyPair> }) {
  const raw = await handshake(env.port, 'stream', env.key, env.identity.publicKey, undefined, REMOTE_DESKTOP_ORIGIN);
  const ask = async (frame: Uint8Array) => {
    const answer = raw.next();
    raw.ws.send(raw.session!.send.encrypt(frame));
    return JSON.parse(new TextDecoder().decode(raw.session!.receive.decrypt(await answer))) as unknown;
  };
  return { ...raw, ask };
}

const closed = (stream: Duplex) => new Promise<Error | null>((resolve) => (stream.once('error', resolve), stream.once('close', () => resolve(null))));

describe('Streams between computers', () => {
  it('carries bytes both ways, unchanged, and each side can end on its own', async () => {
    let asked: unknown;
    const echo = await tcp((socket) => {
      // Answers only once the other side has sent everything: needs the end to cross on its own.
      const all: Buffer[] = [];
      socket.on('data', (chunk) => all.push(chunk)).on('end', () => socket.end(Buffer.concat(all)));
    });
    const { link, server } = await computers((device, request) => ((asked = { device: device.name, request }), echo(device, request)));
    const stream = await link.openStream({ kind: 'test', id: 7 });
    expect(asked).toEqual({ device: 'MacBook Air', request: { kind: 'test', id: 7 } });
    // One connection in Settings › Remote, not one per socket.
    expect(server.list()).toHaveLength(1);
    // Larger than a frame, and not text.
    const sent = randomBytes(1_000_003);
    const gone = closed(stream);
    stream.end(sent);
    expect((await buffer(stream)).equals(sent)).toBe(true);
    expect(await gone).toBeNull();
  });

  it('stops the writer while the reader is slow, and requests keep getting answers', async () => {
    let written = 0;
    const total = 64 * 1024 * 1024;
    const { link } = await computers(await tcp((socket) => {
      const chunk = Buffer.alloc(64 * 1024, 1);
      const more = () => {
        while (written < total) {
          written += chunk.length;
          if (!socket.write(chunk)) return void socket.once('drain', more);
        }
        socket.end();
      };
      socket.on('error', () => {});
      more();
    }));
    const stream = await link.openStream({});
    // Nobody reads: it settles well before the end.
    let last = -1;
    while (written !== last) {
      last = written;
      await new Promise((r) => setTimeout(r, 150));
    }
    expect(written).toBeLessThan(total / 2);
    expect(await link.call('sessions.list', {})).toEqual({ sessions: [], prompts: [] });
    let read = 0;
    for await (const chunk of stream) read += (chunk as Buffer).length;
    expect(read).toBe(total);
  }, 30_000);

  it('gives all of what was sent before the other side closed to a slow reader', async () => {
    // The small one is all here by the time the socket closes; the large one is still in the socket.
    for (const size of [1_000, 200_000]) {
      const { link } = await computers(await tcp((socket) => socket.end(Buffer.alloc(size, 7))));
      const stream = await link.openStream({});
      stream.end();
      await new Promise((r) => setTimeout(r, 100));
      expect((await buffer(stream)).length).toBe(size);
    }
  });

  it('closes at once for the other side too when it is dropped while its reader waited', async () => {
    let there: Socket | null = null;
    const { link } = await computers(await tcp((socket) => {
      there = socket;
      socket.on('error', () => {});
      const more = () => void (socket.destroyed || (socket.write(randomBytes(64 * 1024)) ? setImmediate(more) : socket.once('drain', more)));
      more();
    }));
    const stream = await link.openStream({});
    // This side has sent everything, and nobody reads what comes.
    stream.end();
    await until(() => stream.writableFinished && stream.readableLength >= stream.readableHighWaterMark);
    stream.destroy();
    await until(() => there!.destroyed, 3_000);
  });

  it('says a stream that was cut off was cut off, not ended', async () => {
    const { link } = await computers(await tcp((socket) => (socket.write('half'), setTimeout(() => socket.resetAndDestroy(), 50))));
    const stream = await link.openStream({});
    await expect(buffer(stream)).rejects.toThrow();
  });

  it('needs Full access, also when the other side asks anyway', async () => {
    let opened = 0;
    const target: OnStream = async () => (opened++, new PassThrough());
    const { link, devices, device } = await computers(target, { access: 'sessions' });
    await expect(link.openStream({})).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'Studio Mac doesn\'t give this computer Full access' });
    expect(opened).toBe(0);
    // Read for each stream, not once per connection.
    devices.setAccess(device.id, 'full');
    (await link.openStream({})).destroy();
    expect(opened).toBe(1);
  });

  it('is not offered to a phone, whose handshake gets it nothing', async () => {
    let opened = 0;
    const env = await computers(async () => (opened++, new PassThrough()), { kind: 'phone' });
    expect((env.state() as Extract<LinkState, { kind: 'connected' }>).features).not.toContain(REMOTE_FEATURE_STREAMS);
    const { ws, session } = await handshake(env.port, 'stream', env.key, env.identity.publicKey, undefined, REMOTE_DESKTOP_ORIGIN);
    const answer = new Promise<Buffer>((resolve) => ws.once('message', resolve));
    ws.send(session!.send.encrypt(new TextEncoder().encode('{}')));
    expect(JSON.parse(new TextDecoder().decode(session!.receive.decrypt(await answer)))).toMatchObject({ error: { code: 'FORBIDDEN' } });
    expect(opened).toBe(0);
  });

  it('refuses a paired computer that asks for one without being connected', async () => {
    let opened = 0;
    const env = await computers(async () => (opened++, new PassThrough()));
    env.link.stop();
    await until(() => env.server.list().length === 0);
    const { ws, session } = await handshake(env.port, 'stream', env.key, env.identity.publicKey, undefined, REMOTE_DESKTOP_ORIGIN);
    const answer = new Promise<Buffer>((resolve) => ws.once('message', resolve));
    ws.send(session!.send.encrypt(new TextEncoder().encode('{}')));
    expect(JSON.parse(new TextDecoder().decode(session!.receive.decrypt(await answer)))).toMatchObject({ error: { code: 'UNAVAILABLE' } });
    expect(opened).toBe(0);
  });

  it('never tries a computer that does not take them, so its address does not wait there', async () => {
    const dial = dialWebSocket({ origin: REMOTE_DESKTOP_ORIGIN });
    let dials = 0;
    const { link, logs, server, state } = await computers(null, { dial: (address) => (dials++, dial(address)) });
    expect((state() as Extract<LinkState, { kind: 'connected' }>).features).not.toContain(REMOTE_FEATURE_STREAMS);
    const before = logs.length;
    await expect(link.openStream({})).rejects.toMatchObject({ code: 'UNAVAILABLE', message: 'Update Seshboard on that computer first' });
    expect(dials).toBe(1);
    expect(logs).toHaveLength(before);
    expect(server.blocked()).toEqual([]);
    link.stop();
    await expect(link.openStream({})).rejects.toMatchObject({ code: 'UNAVAILABLE', message: 'Not connected to this computer' });
  });

  it('refuses a key that is not paired, or was revoked', async () => {
    const { port, identity, devices, device, key } = await computers(async () => new PassThrough());
    expect((await handshake(port, 'stream', generateKeyPair(), identity.publicKey, undefined, REMOTE_DESKTOP_ORIGIN)).code).toBe(4403);
    devices.revoke(device.id);
    expect((await handshake(port, 'stream', key, identity.publicKey, undefined, REMOTE_DESKTOP_ORIGIN)).code).toBe(4403);
  });

  it('closes a computer’s streams with its access, its pairing or its connection', async () => {
    const targets: Duplex[] = [];
    const { link, server, device, state } = await computers(async () => (targets.push(new PassThrough()), targets.at(-1)!));
    const cut = async (how: () => void) => {
      const stream = await link.openStream({});
      const gone = closed(stream);
      how();
      expect(await gone).toBeInstanceOf(Error);
      await until(() => targets.at(-1)!.destroyed);
    };
    await cut(() => server.closeStreams(device.id));
    // The connection itself is still there after that.
    await link.call('sessions.list', {});
    // A new connection: the stream can be gone before the link knows it dropped.
    const before = state();
    await cut(() => server.disconnect(device.id));
    await until(() => state() !== before && state().kind === 'connected', 10_000);
    // This side cuts it off itself, before the server says anything.
    const stream = await link.openStream({});
    const gone = closed(stream);
    link.stop();
    expect((await gone)?.message).toMatch(/dropped/);
  }, 20_000);

  it('lets go of what a stream was for when its access went while that opened', async () => {
    let open = (_target: Duplex) => {};
    let asked = false;
    const { link, server, device } = await computers(() => ((asked = true), new Promise<Duplex>((resolve) => (open = resolve))));
    const stream = link.openStream({});
    stream.catch(() => {});
    await until(() => asked);
    server.closeStreams(device.id);
    await expect(stream).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    const target = new PassThrough();
    open(target);
    await until(() => target.destroyed);
  });

  it('closes the streams of a connection that dropped unseen once that computer connects again', async () => {
    const targets: Duplex[] = [];
    const { link, port, key, identity, server } = await computers(async () => (targets.push(new PassThrough()), targets.at(-1)!));
    const gone = closed(await link.openStream({}));
    // The old connection is still open as far as the server knows.
    const again = new ComputerLink({ address: `http://127.0.0.1:${port}`, enginePublicKey: identity.publicKey, device: key, dial: dialWebSocket({ origin: REMOTE_DESKTOP_ORIGIN }), onState: () => {}, onEvent: () => {} });
    cleanups.push(() => again.stop());
    again.start();
    await until(() => again.current.kind === 'connected');
    expect(await gone).toBeInstanceOf(Error);
    await until(() => targets[0]!.destroyed);
    // The old connection closing late leaves the new one's streams alone.
    const kept = await again.openStream({});
    link.stop();
    await until(() => server.list().length === 1);
    await new Promise((r) => setTimeout(r, 100));
    expect(kept.destroyed).toBe(false);
    expect(targets.at(-1)!.destroyed).toBe(false);
  });

  it('closes the streams of the last connection that closes', async () => {
    const targets: Duplex[] = [];
    const env = await computers(async () => (targets.push(new PassThrough()), targets.at(-1)!));
    env.link.stop();
    await until(() => env.server.list().length === 0);
    // Only the server can close these: nothing on this side does it for it.
    const main = await handshake(env.port, 'connect', env.key, env.identity.publicKey, undefined, REMOTE_DESKTOP_ORIGIN);
    await client<RemoteContract>(main.frames, main.session!).call('hello', { client: { version: '1' } });
    const raw = await rawStream(env);
    expect(await raw.ask(new TextEncoder().encode('{}'))).toEqual({ ok: true });
    main.ws.close();
    await raw.closed;
    await until(() => targets[0]!.destroyed);
  });

  it('drops a stream whose handshake ends after its connection was replaced', async () => {
    const dial = dialWebSocket({ origin: REMOTE_DESKTOP_ORIGIN });
    let hold: Promise<void> | null = null;
    let opened = 0;
    const { link, port, state } = await computers(async () => (opened++, new PassThrough()), {
      dial: async (address) => {
        const wait = hold;
        hold = null;
        const socket = await dial(address);
        await wait;
        return socket;
      },
    });
    let release = () => {};
    hold = new Promise((resolve) => (release = resolve));
    const stream = link.openStream({});
    stream.catch(() => {});
    link.setAddress(`http://127.0.0.1:${port}`);
    await until(() => state().kind === 'connected');
    release();
    await expect(stream).rejects.toMatchObject({ code: 'UNAVAILABLE', message: 'The connection to this computer dropped' });
    expect(opened).toBe(0);
  });

  it('keeps a stream whose reader is slower than the pings', async () => {
    const size = 32 * 1024 * 1024;
    // Only the stream is pinged that fast: its bytes keep this process too busy for the connection itself to answer in time.
    let pingMs = 20_000;
    const { link } = await computers(await tcp((socket) => socket.on('error', () => {}).end(Buffer.alloc(size, 7))), { dial: (address) => dialWebSocket({ origin: REMOTE_DESKTOP_ORIGIN, pingMs })(address) });
    pingMs = 50;
    const stream = await link.openStream({});
    stream.end();
    // Nobody reads for many pings: the pongs wait behind the bytes.
    await new Promise((r) => setTimeout(r, 500));
    expect((await buffer(stream)).length).toBe(size);
  }, 30_000);

  it('passes on why it can’t, and hides what it didn’t expect', async () => {
    const { link, logs } = await computers(async (_device, request) => {
      if ((request as { ok: boolean }).ok) throw new RpcError('NOT_FOUND', 'That server stopped');
      throw new Error('ENOENT /Users/elio/secret');
    });
    await expect(link.openStream({ ok: true })).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'That server stopped' });
    await expect(link.openStream({ ok: false })).rejects.toMatchObject({ code: 'INTERNAL', message: 'Something went wrong on that computer' });
    expect(logs.some((line) => line.includes('ENOENT'))).toBe(true);
    await expect(link.openStream({ long: 'x'.repeat(5_000) })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });

  it('allows so many at once, and another once one is closed', async () => {
    const { link } = await computers(async () => new PassThrough());
    const open = await Promise.all(Array.from({ length: MAX_STREAMS }, () => link.openStream({})));
    await expect(link.openStream({})).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    open[0]!.destroy();
    let again: Duplex | null = null;
    for (let i = 0; i < 50 && !again; i++) again = await link.openStream({}).catch(() => null);
    expect(again).not.toBeNull();
  });

  it('keeps one computer’s streams apart from another’s', async () => {
    const env = await computers(async () => new PassThrough());
    const key = generateKeyPair();
    const other = env.devices.add('Mac mini', key.publicKey, 'computer');
    env.devices.setAccess(other.id, 'full');
    const link = new ComputerLink({ address: `http://127.0.0.1:${env.port}`, enginePublicKey: env.identity.publicKey, device: key, dial: dialWebSocket({ origin: REMOTE_DESKTOP_ORIGIN }), onState: () => {}, onEvent: () => {} });
    cleanups.push(() => link.stop());
    link.start();
    await until(() => link.current.kind === 'connected');
    const full = await Promise.all(Array.from({ length: MAX_STREAMS }, () => env.link.openStream({})));
    // The first one is full; the other one isn't.
    const mine = await link.openStream({});
    env.server.closeStreams(env.device.id);
    await until(() => full.every((stream) => stream.destroyed));
    // Its bytes still go both ways.
    expect(mine.destroyed).toBe(false);
    mine.end('still here');
    expect(String(await buffer(mine))).toBe('still here');
  });

  it('carries a write of exactly one frame', async () => {
    const { link } = await computers(async () => new PassThrough());
    const stream = await link.openStream({});
    stream.end(Buffer.alloc(MAX_FRAME_TEXT, 3));
    expect((await buffer(stream)).length).toBe(MAX_FRAME_TEXT);
  });

  it('answers in time on both sides, and lets go of what came too late', async () => {
    let open = (_target: Duplex) => {};
    const slow: OnStream = () => new Promise<Duplex>((resolve) => (open = resolve));
    const env = await computers(slow, { server: { streamTimeoutMs: 100 } });
    await expect(env.link.openStream({})).rejects.toMatchObject({ code: 'UNAVAILABLE', message: 'Studio Mac took too long to open it' });
    expect(env.logs).toContain('Remote: refused a stream from MacBook Air: Studio Mac took too long to open it');
    const late = new PassThrough();
    open(late);
    await until(() => late.destroyed);
    // A computer that never answers at all: this side lets go of its socket too.
    const silent = await computers(() => new Promise<Duplex>(() => {}), { server: { streamTimeoutMs: 60_000 }, streamTimeoutMs: 100 });
    await expect(silent.link.openStream({})).rejects.toMatchObject({ code: 'UNAVAILABLE', message: 'That computer did not answer' });
    await until(() => (silent.server as unknown as { streams: Map<unknown, string> }).streams.size === 0);
  });

  it('keeps a stream that opened past both of those times', async () => {
    const env = await computers(async () => new PassThrough(), { server: { streamTimeoutMs: 100 }, streamTimeoutMs: 150 });
    const stream = await env.link.openStream({});
    await new Promise((r) => setTimeout(r, 400));
    expect(stream.destroyed).toBe(false);
    stream.end('later');
    expect(String(await buffer(stream))).toBe('later');
  });

  it('logs a refusal once, not each time a view tries again', async () => {
    const { link, logs } = await computers(async () => {
      throw new RpcError('NOT_FOUND', 'That server stopped');
    });
    for (let i = 0; i < 3; i++) await expect(link.openStream({})).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(logs.filter((line) => line === 'Remote: refused a stream from MacBook Air: That server stopped')).toHaveLength(1);
  });

  it('refuses what it can’t send, before it dials', async () => {
    const dial = dialWebSocket({ origin: REMOTE_DESKTOP_ORIGIN });
    let dials = 0;
    const { link } = await computers(async () => new PassThrough(), { dial: (address) => (dials++, dial(address)) });
    await expect(link.openStream({ size: 1n })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    expect(dials).toBe(1);
  });

  it('gives a reason it can show when that computer turns the stream’s handshake away', async () => {
    const { link, devices, device } = await computers(async () => new PassThrough());
    // Revoked there, while this side's connection is still open.
    devices.revoke(device.id);
    const refused = await link.openStream({}).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(RpcError);
    expect(refused).toMatchObject({ code: 'UNAVAILABLE', message: 'That computer no longer knows this one' });
  });

  it('gives a reason it can show when that computer can’t be reached for a stream', async () => {
    const dial = dialWebSocket({ origin: REMOTE_DESKTOP_ORIGIN });
    let dials = 0;
    const { link } = await computers(async () => new PassThrough(), { dial: (address) => (++dials === 1 ? dial(address) : Promise.reject(new Error('ECONNREFUSED'))) });
    const refused = await link.openStream({}).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(RpcError);
    expect(refused).toMatchObject({ code: 'UNAVAILABLE', message: 'Could not reach this computer' });
  });

  it('counts a stream as a use of that computer, but not as a reason to forgive its address', async () => {
    const env = await computers(async () => new PassThrough());
    const before = env.devices.list().find((d) => d.id === env.device.id)!.lastSeenAt!;
    await new Promise((r) => setTimeout(r, 20));
    // Two refused attempts from the same address, a stream, then one more: the third makes it wait.
    for (let i = 0; i < 2; i++) expect((await handshake(env.port, 'stream', generateKeyPair(), env.identity.publicKey, undefined, REMOTE_DESKTOP_ORIGIN)).code).toBe(4403);
    (await env.link.openStream({})).destroy();
    expect(env.devices.list().find((d) => d.id === env.device.id)!.lastSeenAt!).toBeGreaterThan(before);
    expect(env.server.blocked()).toEqual([]);
    expect((await handshake(env.port, 'stream', generateKeyPair(), env.identity.publicKey, undefined, REMOTE_DESKTOP_ORIGIN)).code).toBe(4403);
    expect(env.server.blocked()).toHaveLength(1);
  });

  it('forgives an address once a computer behind it connects again', async () => {
    const env = await computers(async () => new PassThrough());
    for (let i = 0; i < 2; i++) await handshake(env.port, 'stream', generateKeyPair(), env.identity.publicKey, undefined, REMOTE_DESKTOP_ORIGIN);
    const before = env.state();
    env.link.setAddress(`http://127.0.0.1:${env.port}`);
    await until(() => env.state() !== before && env.state().kind === 'connected');
    await handshake(env.port, 'stream', generateKeyPair(), env.identity.publicKey, undefined, REMOTE_DESKTOP_ORIGIN);
    expect(env.server.blocked()).toEqual([]);
  });

  it('cuts off its streams when Remote stops or no longer lets computers in', async () => {
    let origins = [REMOTE_DESKTOP_ORIGIN];
    const env = await computers(async () => new PassThrough(), { server: { origins: () => origins } });
    const one = closed(await env.link.openStream({}));
    origins = [];
    env.server.closeRefused();
    expect(await one).toBeInstanceOf(Error);
    // Stopped: the server cuts them itself (a computer that ignores its connection closing still loses them).
    const targets: Duplex[] = [];
    const fresh = await computers(async () => (targets.push(new PassThrough()), targets.at(-1)!));
    fresh.link.stop();
    await until(() => fresh.server.list().length === 0);
    const main = await handshake(fresh.port, 'connect', fresh.key, fresh.identity.publicKey, undefined, REMOTE_DESKTOP_ORIGIN);
    await client<RemoteContract>(main.frames, main.session!).call('hello', { client: { version: '1' } });
    const raw = await rawStream(fresh);
    expect(await raw.ask(new TextEncoder().encode('{}'))).toEqual({ ok: true });
    fresh.server.stop();
    await raw.closed;
    await until(() => targets[0]!.destroyed);
  });

  it('closes a stream socket that never says what it is for, but not one that did', async () => {
    const env = await computers(async () => new PassThrough(), { server: { helloTimeoutMs: 300 } });
    const opened = await env.link.openStream({});
    const silent = await handshake(env.port, 'stream', env.key, env.identity.publicKey, undefined, REMOTE_DESKTOP_ORIGIN);
    await silent.closed;
    expect(opened.destroyed).toBe(false);
    opened.end('after the wait');
    expect(String(await buffer(opened))).toBe('after the wait');
  });

  it('closes a stream whose frame does not decrypt, and counts it against its address', async () => {
    const env = await computers(async () => new PassThrough());
    const raw = await handshake(env.port, 'stream', env.key, env.identity.publicKey, undefined, REMOTE_DESKTOP_ORIGIN);
    raw.ws.send(new Uint8Array(64));
    await raw.closed;
    expect(env.logs.some((line) => line.includes('from MacBook Air didn\'t decrypt'))).toBe(true);
    for (let i = 0; i < 2; i++) await handshake(env.port, 'stream', generateKeyPair(), env.identity.publicKey, undefined, REMOTE_DESKTOP_ORIGIN);
    expect(env.server.blocked()).toHaveLength(1);
  });
});
