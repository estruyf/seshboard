import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Duplex, PassThrough } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { afterEach, describe, expect, it } from 'vitest';
import { generateKeyPair, REMOTE_DESKTOP_ORIGIN, REMOTE_FEATURE_STREAMS, RpcError, type Handlers, type RemoteContract } from '@seshboard/protocol';
import { openCacheDatabase } from '../db/database.ts';
import { ComputerLink, dialWebSocket, type Dial, type LinkState } from './computerLink.ts';
import { DeviceStore } from './devices.ts';
import { Pairing } from './pairing.ts';
import { MAX_STREAMS, RemoteServer, type RemoteServerOptions } from './remoteServer.ts';
import { handshake } from './testPhone.ts';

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
async function computers(onStream: OnStream | null, options: { access?: 'sessions' | 'full'; kind?: 'computer' | 'phone'; dial?: Dial } = {}) {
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
  });
  const { port } = await server.start(0);
  cleanups.push(() => server.stop());
  let state: LinkState = { kind: 'connecting' };
  const link = new ComputerLink({ address: `http://127.0.0.1:${port}`, enginePublicKey: identity.publicKey, device: key, dial: options.dial ?? dialWebSocket({ origin: REMOTE_DESKTOP_ORIGIN }), onState: (next) => void (state = next), onEvent: () => {} });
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
    const { link, logs, server } = await computers(null);
    const before = logs.length;
    await expect(link.openStream({})).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    expect(logs).toHaveLength(before);
    expect(server.blocked()).toEqual([]);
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
    await cut(() => link.stop());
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
    const { link, port, key, identity } = await computers(async () => (targets.push(new PassThrough()), targets.at(-1)!));
    const gone = closed(await link.openStream({}));
    // The old connection is still open as far as the server knows.
    const again = new ComputerLink({ address: `http://127.0.0.1:${port}`, enginePublicKey: identity.publicKey, device: key, dial: dialWebSocket({ origin: REMOTE_DESKTOP_ORIGIN }), onState: () => {}, onEvent: () => {} });
    cleanups.push(() => again.stop());
    again.start();
    await until(() => again.current.kind === 'connected');
    expect(await gone).toBeInstanceOf(Error);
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
  });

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
});
