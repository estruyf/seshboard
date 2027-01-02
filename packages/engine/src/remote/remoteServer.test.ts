import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { generateKeyPair, pairingCode, pskFromSecret, RpcError, type FrameSocket, type Handlers, type RemoteContract, type RemotePairContract } from '@seshboard/protocol';
import { openCacheDatabase } from '../db/database.ts';
import { DEVICE_EXPIRY_MS, DeviceStore } from './devices.ts';
import { Pairing, PAIRING_MAX_FAILURES, type PairingState } from './pairing.ts';
import { Backoff, clientAddress, CLOSE, decodePath, deviceKind, RemoteServer, unknownKey } from './remoteServer.ts';
import { APP_ORIGIN, client, handshake, open } from './testPhone.ts';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

/** The canvases a test phone may open: none. */
const refused = (): never => {
  throw new RpcError('NOT_FOUND', 'No such canvas');
};

/** The runs a test phone may touch: none. */
const noRun = (): never => {
  throw new RpcError('NOT_FOUND', 'No such run');
};

async function setup({ now, ...options }: { backoff?: Backoff; onBlocked?: () => void; now?: () => number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'seshboard-remote-'));
  const cache = openCacheDatabase(join(dir, 'cache.sqlite'));
  const identity = generateKeyPair();
  const devices = new DeviceStore(cache.db, now);
  const states: PairingState[] = [];
  let onRequest: (state: PairingState) => void = () => {};
  /** The sessions a phone interrupted: what reached a handler. */
  const interrupted: string[] = [];
  /** What the server logged, without the level. */
  const logs: string[] = [];
  const pairing = new Pairing((state) => {
    states.push(state);
    if (state.request) onRequest(state);
  });
  const server = new RemoteServer({
    identity: () => identity,
    devices,
    pairing,
    appVersion: '1.2.3',
    computerName: () => "Elio's iMac",
    origins: () => [APP_ORIGIN],
    ...options,
    log: (_level, message) => void logs.push(message),
    handlers: (device) => ({
      'sessions.list': () => ({ sessions: [], prompts: [{ requestId: 'r1', sessionId: 's1', toolName: 'Bash', input: { command: device.name }, title: null, description: null, alwaysLabel: null, createdAt: 1 }] }),
      'sessions.archived': () => ({ sessions: [] }),
      'session.lookup': () => ({ state: 'gone', session: null }),
      'projects.list': () => ({ projects: [] }),
      'projects.icons': () => ({ icons: [], more: false }),
      'projects.branches': () => ({ current: null, branches: [], checkedOutElsewhere: [] }),
      'transcript.get': () => ({ messages: [], hasMore: false, reset: false }),
      'transcript.watch': () => ({}),
      'transcript.unwatch': () => ({}),
      'session.send': () => ({ queued: false }),
      'session.queue.remove': () => ({}),
      'session.queue.sendNow': () => ({}),
      'session.queue.move': () => ({}),
      'session.approvalText': () => ({ text: '' }),
      'limits.get': () => ({ limit: null }),
      'limits.resume': () => ({}),
      'limits.arm': () => ({}),
      'session.interrupt': ({ sessionId }) => (interrupted.push(sessionId), {}),
      'session.stopTask': () => ({}),
      'session.respond': () => ({}),
      'session.create': () => {
        throw new RpcError('NOT_FOUND', 'No such project');
      },
      'later.add': () => ({ id: 'l1' }),
      'session.markRead': () => ({}),
      'session.markUnread': () => ({}),
      'session.setMine': () => ({}),
      'session.setFlags': () => ({}),
      'session.setModel': () => ({}),
      'session.setPermissionMode': () => ({}),
      'options.get': () => ({ models: [], efforts: [], modes: [], profiles: [], defaultProfileId: 'default', projects: [] }),
      'providers.ready': () => ({ problem: null, models: [] }),
      'usage.get': () => ({ profiles: [] }),
      'usage.tokens': () => ({ breakdown: null }),
      'usage.sessionCost': () => ({ cost: null }),
      'activity.range': () => ({ entries: [] }),
      'usage.windowCosts': () => ({ windows: null }),
      'session.setEffort': () => ({}),
      'session.ask': () => ({ threadId: 't', id: 'q', at: 1 }),
      'session.askThreads': () => ({ threads: [] }),
      'catchup.get': () => ({ catchUp: null }),
      'agents.policy': () => ({ enabled: true, level: 'start', projects: 'all', modeCap: 'acceptEdits' }),
      'sessions.find': () => ({ sessions: [] }),
      'session.brief': () => ({ brief: '' }),
      'session.message': () => ({}),
      'session.reply': () => ({ reply: null }),
      'links.create': () => ({ direction: 'both' as const }),
      'links.update': () => ({}),
      'links.remove': () => ({}),
      'pair.back': () => ({ started: true }),
      'changes.get': () => ({ branch: null, files: [], error: null }),
      'session.commands': () => ({ commands: [] }),
      'session.visual': () => ({ input: {}, truncated: false }),
      'canvases.list': () => ({ canvases: [] }),
      'canvases.open': () => refused(),
      'canvases.request': () => refused(),
      'canvases.read': () => refused(),
      'canvases.cancel': () => ({}),
      'canvases.close': () => ({}),
      'canvases.sendAnswer': () => ({}),
      'changes.diff': () => ({ diff: '', truncated: false }),
      'changes.commit': () => ({ ok: false, output: '' }),
      'changes.stage': () => ({}),
      'changes.revert': () => ({}),
      'files.read': () => {
        throw new RpcError('NOT_FOUND', 'That file is not one this session made');
      },
      'files.image': () => {
        throw new RpcError('NOT_FOUND', 'That file is not one this session made');
      },
      'files.resolve': ({ paths }) => ({ opens: paths.map(() => false) }),
      'files.list': () => ({ files: [], truncated: false }),
      'files.search': () => ({ files: [] }),
      'files.grep': () => ({ matches: [], files: 0, truncated: false }),
      ...(Object.fromEntries(
        ['status', 'sync', 'commitMessage', 'commit', 'prDraft', 'prCreate', 'prFor', 'prReady', 'prChecks', 'prCheckLogs'].map((name) => [
          `git.${name}`,
          () => {
            throw new RpcError('NOT_FOUND', 'No git here');
          },
        ]),
      ) as unknown as Pick<Handlers<RemoteContract>, Extract<keyof Handlers<RemoteContract>, `git.${string}`>>),
      'projects.clonePlan': () => ({ state: 'off', repo: { owner: 'o', name: 'n', branch: null }, name: 'n', where: '' }),
      'projects.clone': () => ({}),
      'projects.cancelClone': () => ({}),
      'push.key': () => ({ publicKey: '' }),
      'push.subscribe': () => ({}),
      'push.unsubscribe': () => ({}),
      'device.visibility': () => ({}),
      'pipelines.list': () => ({ pipelines: [] }),
      'pipelines.run': () => {
        throw new RpcError('NOT_FOUND', 'That pipeline was deleted');
      },
      'runs.continue': noRun,
      'runs.retryStep': noRun,
      'runs.anotherRound': noRun,
      'runs.skipStep': noRun,
      'runs.stop': noRun,
      'runs.archive': noRun,
      'runs.pushPreview': noRun,
      'runs.write': noRun,
      'theme.get': () => ({ theme: null }),
      'automation.get': () => ({ triggers: [], triggersSwitch: { on: true, offSince: null, offUntil: null }, schedulesSwitch: { on: true, offSince: null, offUntil: null }, schedules: 0 }),
      'companion.start': () => ({ sessionId: 's' }),
      'companion.rename': () => ({}),
      'companion.pause': () => ({}),
      'companion.asks': () => ({ asks: [] }),
      'companion.notes': () => ({ text: '' }),
      'companion.cards': () => ({ cards: [] }),
      'companion.cardAction': () => ({}),
      'companion.cardParts': () => ({ parts: [] }),
      'companion.duties': () => ({ duties: [] }),
      'companion.dutyOn': () => ({}),
      'companion.tryDuty': () => ({ run: { result: 'nothing', summary: '', tokens: null } }),
      'companion.saveDuty': () => ({ dutyId: 'd' }),
      'companion.relay': () => ({}),
      'companion.queue': () => ({}),
      'companion.relays': () => ({ relays: [] }),
      'companion.seen': () => ({ seen: {} }),
      'companion.markSeen': () => ({}),
      'companion.activity': () => ({ today: 0, week: 0 }),
      'companion.lookNow': () => ({ held: null }),
      'companion.later': () => ({}),
  'companion.follow': () => ({}),
  'companion.question': () => ({}),
      'companion.suggestion': () => ({}),
      'agents.companions': () => ({ companions: [] }),
      'automation.setTriggerPaused': () => ({}),
      'automation.setSwitch': () => ({}),
      'app.update.get': () => ({ update: null }),
      'app.update.check': () => ({}),
      'app.update.install': () => ({}),
      'app.update.cancel': () => ({}),
      'servers.list': () => ({ servers: [] }),
      'browser.picture': () => ({ picture: null }),
      'terminals.list': () => ({ terminals: [] }),
      'terminals.open': () => Promise.reject(new RpcError('NOT_FOUND', 'No such session')),
      'terminals.restart': () => Promise.reject(new RpcError('NOT_FOUND', 'This terminal is gone')),
      'terminals.stop': () => ({}),
      'terminals.close': () => ({}),
      'access.get': () => ({ access: 'sessions' as const }),
    }),
  });
  const { port } = await server.start(0);
  cleanups.push(() => {
    server.stop();
    pairing.cancel();
    cache.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { server, devices, pairing, identity, port, states, interrupted, logs, allowNext: (allow: boolean, seen?: (code: string) => void) => (onRequest = (state) => (seen?.(state.request!.code), pairing.decide(state.request!.id, allow))) };
}

async function pairPhone(env: Awaited<ReturnType<typeof setup>>, name = "Elio's iPhone") {
  const { secret } = env.pairing.start();
  const phone = generateKeyPair();
  const result = await handshake(env.port, 'pair', phone, env.identity.publicKey, pskFromSecret(secret));
  let shown = '';
  env.allowNext(true, (code) => (shown = code));
  const { deviceId } = await client<RemotePairContract>(result.frames, result.session!).call('pair.request', { name });
  expect(shown).toBe(pairingCode(result.session!.handshakeHash));
  result.ws.close();
  return { phone, deviceId };
}

describe('Remote server', () => {
  it('pairs a phone after Allow, then lets it connect with its key', async () => {
    const env = await setup();
    const { phone, deviceId } = await pairPhone(env);
    expect(env.devices.list()).toMatchObject([{ id: deviceId, name: "Elio's iPhone" }]);

    const { frames, session } = await handshake(env.port, 'connect', phone, env.identity.publicKey);
    const remote = client<RemoteContract>(frames, session!);
    expect(await remote.call('hello', { client: { version: '1' } })).toEqual({ app: { version: '1.2.3' }, device: { id: deviceId, name: "Elio's iPhone" }, computer: { name: "Elio's iMac" }, features: ['access', 'attachments', 'usage.tokens', 'activity.range', 'branches', 'worktree.base', 'session.markUnread', 'session.setFlags.stop', 'push.vapid', 'push.away', 'projects.clone', 'costs', 'limits', 'pipelines', 'session.queue.sendNow', 'session.send.attachmentsOnly', 'theme', 'sessions.startedBy', 'session.setMine', 'app.update', 'sessions.archived', 'files.read', 'files.project', 'session.commands', 'session.queue.move', 'session.orchestrator', 'automation', 'agents', 'agents.messages', 'agents.links', 'pair.back', 'agents.peer', 'providers.effort', 'approval.choices', 'approval.cards', 'elicitation.forms', 'agents.read-started', 'agents.relay-approval', 'session.send.reopens', 'session.lookup', 'canvases'], appIcon: 'graphite' });
    expect((await remote.call('sessions.list', {})).prompts[0]!.input).toEqual({ command: "Elio's iPhone" });
    expect(env.server.list()).toMatchObject([{ deviceId, name: "Elio's iPhone" }]);
    await expect(remote.call('session.create', { projectId: '0123456789abcdef', prompt: 'hi' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    // Methods of the app's own contract don't exist here.
    await expect((remote as unknown as { call(m: string, p: unknown): Promise<unknown> }).call('terminal.open', {})).rejects.toMatchObject({ code: 'METHOD_NOT_FOUND' });
  });

  it('refuses a device that is not paired, and closes a revoked one at once', async () => {
    const env = await setup();
    expect((await handshake(env.port, 'connect', generateKeyPair(), env.identity.publicKey)).code).toBe(CLOSE.unknownDevice);

    const { phone, deviceId } = await pairPhone(env);
    const connected = await handshake(env.port, 'connect', phone, env.identity.publicKey);
    await client<RemoteContract>(connected.frames, connected.session!).call('hello', { client: { version: '1' } });
    expect(env.devices.revoke(deviceId)).toBe(true);
    env.server.disconnect(deviceId);
    await connected.closed;
    expect((await handshake(env.port, 'connect', phone, env.identity.publicKey)).code).toBe(CLOSE.unknownDevice);
  });

  it('keeps a device that stays connected, and counts its 30 days from when it went away', async () => {
    const clock = { now: 1_000 };
    const env = await setup({ now: () => clock.now });
    const connect = async (phone: Awaited<ReturnType<typeof pairPhone>>['phone']) => {
      const socket = await handshake(env.port, 'connect', phone, env.identity.publicKey);
      await client<RemoteContract>(socket.frames, socket.session!).call('hello', { client: { version: '1' } });
      return socket;
    };
    const { phone, deviceId } = await pairPhone(env);
    const away = await pairPhone(env, 'Old phone');
    const first = await connect(phone);

    // Both were last seen 40 days ago, but one is still connected: it stays, by its key too, and can be revoked.
    clock.now += DEVICE_EXPIRY_MS + 10 * 24 * 60 * 60 * 1000;
    expect(env.devices.find(phone.publicKey)?.id).toBe(deviceId);
    expect(env.devices.add('Again', phone.publicKey).id).toBe(deviceId);
    expect(env.devices.list().map((d) => d.id)).toEqual([deviceId]);
    expect(env.devices.find(away.phone.publicKey)).toBeNull();
    // Read while connected, the time is kept up: nothing is lost when the app doesn't get to close.
    expect(env.devices.list()[0]!.lastSeenAt).toBe(clock.now);

    // Nothing reads the list for 40 days, then it disconnects: last seen now.
    clock.now += DEVICE_EXPIRY_MS + 10 * 24 * 60 * 60 * 1000;
    env.server.disconnect(deviceId);
    await first.closed;
    await expect.poll(() => env.server.list()).toEqual([]);
    expect(env.devices.list()).toMatchObject([{ id: deviceId, lastSeenAt: clock.now }]);

    // The same when Remote is turned off while it is connected.
    await connect(phone);
    clock.now += DEVICE_EXPIRY_MS;
    env.server.stop();
    expect(env.devices.list()).toMatchObject([{ id: deviceId, lastSeenAt: clock.now }]);

    // Really away for 30 days: gone.
    clock.now += DEVICE_EXPIRY_MS;
    expect(env.devices.find(phone.publicKey)).toBeNull();
    expect(env.devices.list()).toEqual([]);
  });

  it('does not bring back a revoked device when its connection closes', async () => {
    const env = await setup();
    const { phone, deviceId } = await pairPhone(env);
    const connected = await handshake(env.port, 'connect', phone, env.identity.publicKey);
    await client<RemoteContract>(connected.frames, connected.session!).call('hello', { client: { version: '1' } });
    env.devices.revoke(deviceId);
    // Still connected here: being in use never makes up for a Revoke.
    expect(env.devices.find(phone.publicKey)).toBeNull();
    env.server.disconnect(deviceId);
    await connected.closed;
    await expect.poll(() => env.server.list()).toEqual([]);
    expect(env.devices.find(phone.publicKey)).toBeNull();
    expect(env.devices.list()).toEqual([]);
  });

  it('refuses a phone revoked between its handshake and its first message', async () => {
    const env = await setup();
    const { phone, deviceId } = await pairPhone(env);
    const connecting = await handshake(env.port, 'connect', phone, env.identity.publicKey);
    env.devices.revoke(deviceId);
    env.server.disconnect(deviceId);
    // Its first message is a request that does something: it must not run.
    void client<RemoteContract>(connecting.frames, connecting.session!).call('session.interrupt', { sessionId: '00000000-0000-4000-8000-000000000001' }).catch(() => {});
    expect(await connecting.closed).toBe(CLOSE.unknownDevice);
    expect(env.server.list()).toEqual([]);
    expect(env.interrupted).toEqual([]);
  });

  it('keeps a phone that is denied, or too slow, out', async () => {
    const env = await setup();
    const { secret } = env.pairing.start();
    const phone = generateKeyPair();
    const result = await handshake(env.port, 'pair', phone, env.identity.publicKey, pskFromSecret(secret));
    env.allowNext(false);
    await expect(client<RemotePairContract>(result.frames, result.session!).call('pair.request', { name: 'Phone' })).rejects.toMatchObject({ code: 'DENIED' });
    expect(env.devices.list()).toEqual([]);
    // The secret was used: scanning the same QR code again doesn't work.
    expect((await handshake(env.port, 'pair', generateKeyPair(), env.identity.publicKey, pskFromSecret(secret))).code).toBe(CLOSE.pairingClosed);
  });

  it('closes pairing after too many wrong secrets', async () => {
    // Without the per-address backoff, which would stop this phone sooner.
    const env = await setup({ backoff: new (class extends Backoff {
      override allowed() {
        return true;
      }
    })() });
    env.pairing.start();
    for (let i = 0; i < PAIRING_MAX_FAILURES; i++) {
      const wrong = await handshake(env.port, 'pair', generateKeyPair(), env.identity.publicKey, pskFromSecret(new Uint8Array(16).fill(i)));
      // The phone notices at once: the engine's answer doesn't decrypt with the wrong secret.
      expect(wrong.session).toBeNull();
      // Whatever it sends then doesn't decrypt on the engine either, which counts as a failed attempt.
      wrong.frames.send(new Uint8Array(40));
      await wrong.closed;
    }
    expect(env.pairing.state()).toMatchObject({ offer: null, locked: true });
  }, 20_000);

  it('closes a connection on a replayed frame', async () => {
    const env = await setup();
    const { phone } = await pairPhone(env);
    const first = await handshake(env.port, 'connect', phone, env.identity.publicKey);
    const sent: Uint8Array[] = [];
    const recording: FrameSocket = { ...first.frames, send: (frame) => (sent.push(frame), first.frames.send(frame)) };
    await client<RemoteContract>(recording, first.session!).call('hello', { client: { version: '1' } });
    // The same bytes again: the counter moved on, so they don't decrypt.
    first.ws.send(sent[0]!);
    expect(await first.closed).toBe(1005);
    // And on a new connection, an old frame means nothing either.
    const second = await handshake(env.port, 'connect', phone, env.identity.publicKey);
    second.ws.send(sent[0]!);
    await second.closed;
  });

  it('logs who it refused and why, naming a device that was revoked, and who connected', async () => {
    const env = await setup();
    const stranger = generateKeyPair();
    await handshake(env.port, 'connect', stranger, env.identity.publicKey);
    const { phone, deviceId } = await pairPhone(env);
    const connected = await handshake(env.port, 'connect', phone, env.identity.publicKey);
    await client<RemoteContract>(connected.frames, connected.session!).call('hello', { client: { version: '1' } });
    connected.ws.close();
    await connected.closed;
    env.devices.revoke(deviceId);
    await handshake(env.port, 'connect', phone, env.identity.publicKey);
    await expect(open(env.port, 'https://evil.example')).rejects.toThrow('HTTP 403');

    const lines = env.logs.filter((line) => !line.startsWith('Remote: paired'));
    expect(lines[0]).toBe(`Remote: refused 127.0.0.1 (a browser at ${APP_ORIGIN}): ${unknownKey(stranger.publicKey, null)}`);
    expect(lines[0]).toContain('was never paired here');
    // The successful connection forgets the stranger's failure.
    expect(lines[1]).toBe('Remote: 127.0.0.1 got in after 1 refused attempt');
    expect(lines[2]).toBe("Remote: Elio's iPhone connected from 127.0.0.1");
    expect(lines[3]).toMatch(/^Remote: Elio's iPhone disconnected \(\d+\) after \d+ s$/);
    expect(lines[4]).toMatch(/: device key .{10}… is Elio's iPhone \(a browser, paired \d{4}-\d\d-\d\d\), revoked \d{4}-\d\d-\d\d \d\d:\d\d UTC$/);
    expect(lines[5]).toBe('Remote: refused a socket from 127.0.0.1: origin "https://evil.example" isn\'t the remote app\'s');
  });

  it('blocks an address after refused attempts, lets its paired devices in meanwhile, and Unblock lets everyone in', async () => {
    let changes = 0;
    const env = await setup({ onBlocked: () => changes++ });
    const { phone } = await pairPhone(env);
    for (let i = 0; i < 3; i++) await handshake(env.port, 'connect', generateKeyPair(), env.identity.publicKey);
    expect(env.server.blocked()).toMatchObject([{ address: '127.0.0.1', attempts: 3 }]);
    expect(changes).toBe(1);
    expect(env.logs).toContain('Remote: 127.0.0.1 waits 1 s before it may try again, after 3 refused attempts in a row');

    // A stranger and a pairing from the waiting address are turned away, without counting, and the log says so once.
    expect((await handshake(env.port, 'connect', generateKeyPair(), env.identity.publicKey)).code).toBe(CLOSE.unknownDevice);
    const { secret } = env.pairing.start();
    expect((await handshake(env.port, 'pair', generateKeyPair(), env.identity.publicKey, pskFromSecret(secret))).code).toBe(CLOSE.tooMany);
    expect(env.server.blocked()).toMatchObject([{ attempts: 3 }]);
    expect(env.logs.filter((line) => line.includes("so this one isn't counted"))).toHaveLength(1);
    // The pairing secret wasn't tried: it still works once the address may pair.
    expect(env.pairing.state().offer).not.toBeNull();

    // A paired phone behind the same address proves its key and gets in; the others' count stays.
    const waiting = await handshake(env.port, 'connect', phone, env.identity.publicKey);
    await client<RemoteContract>(waiting.frames, waiting.session!).call('hello', { client: { version: '1' } });
    expect(env.server.list()).toHaveLength(1);
    expect(env.logs).toContain("Remote: Elio's iPhone connected from 127.0.0.1, which waits after refused attempts");
    expect(env.server.blocked()).toMatchObject([{ attempts: 3 }]);

    env.server.unblock();
    expect(env.server.blocked()).toEqual([]);
    expect(env.logs.at(-1)).toBe('Remote: unblocked every address (Settings › Remote)');
    const paired = await pairPhone(env, 'Second phone');
    expect(env.devices.list().map((d) => d.id)).toContain(paired.deviceId);
  });

  it('tells a device paired before the Remote key changed to pair again, so it stops', async () => {
    const env = await setup();
    const { phone } = await pairPhone(env);
    // The phone kept the computer's old key: its first message was made for that one.
    const stale = await handshake(env.port, 'connect', phone, generateKeyPair().publicKey);
    expect(stale.code).toBe(CLOSE.unknownDevice);
    expect(env.logs.at(-1)).toMatch(/^Remote: refused 127\.0\.0\.1 \(a browser at https:\/\/app\.example\): its handshake didn't decrypt \(.+\): a device paired before this computer's Remote key changed has to pair again$/);
  });

  it('refuses another origin and anything but a hello, and serves no pages', async () => {
    const env = await setup();
    await expect(open(env.port, 'https://evil.example')).rejects.toThrow('HTTP 403');
    await expect(open(env.port, `http://127.0.0.1:${env.port}`)).rejects.toThrow('HTTP 403');
    const stray = await open(env.port);
    stray.ws.send('hello');
    expect(await stray.closed).toBe(CLOSE.refused);

    const status = await new Promise<number>((resolve, reject) => {
      request({ host: '127.0.0.1', port: env.port, path: '/' }, (res) => (res.resume(), resolve(res.statusCode!))).on('error', reject).end();
    });
    expect(status).toBe(404);
  });

  // An error nobody listens for is thrown: Vitest fails the run on it, as it would reach the engine.
  it('closes a socket whose frame is too large, says why, and goes on', async () => {
    const env = await setup();
    const large = await open(env.port);
    large.ws.send(new Uint8Array(70_000));
    expect(await large.closed).toBe(1009);
    expect(env.logs).toEqual(['Remote: closed a socket from 127.0.0.1: Max payload size exceeded']);
    await pairPhone(env);
  });

  it('refuses a caller that is gone before it hears so', async () => {
    const env = await setup();
    const thrown: unknown[] = [];
    const hear = (error: unknown) => void thrown.push(error);
    process.on('uncaughtException', hear);
    cleanups.push(() => process.off('uncaughtException', hear));
    for (let i = 0; i < 20; i++) {
      const socket = connect({ port: env.port, host: '127.0.0.1' });
      await new Promise<void>((resolve) => socket.once('connect', resolve));
      socket.write('GET /ws HTTP/1.1\r\nHost: x\r\nOrigin: https://evil.example\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n', () => socket.resetAndDestroy());
      await new Promise<void>((resolve) => socket.once('close', () => resolve()));
    }
    await expect(open(env.port, 'https://evil.example')).rejects.toThrow('HTTP 403');
    expect(thrown).toEqual([]);
  });
});

describe('who is asking', () => {
  const asking = (headers: Record<string, string>) => ({ headers, socket: { remoteAddress: '127.0.0.1' } }) as unknown as Parameters<typeof clientAddress>[0];

  it('is the address the tunnel saw, not what the client claims', () => {
    expect(clientAddress(asking({}), false)).toBe('127.0.0.1');
    expect(clientAddress(asking({ 'x-forwarded-for': '6.6.6.6, 203.0.113.9' }), false)).toBe('203.0.113.9');
    expect(clientAddress(asking({ 'cf-connecting-ip': '198.51.100.4', 'x-forwarded-for': '198.51.100.4' }), true)).toBe('198.51.100.4');
    // Behind another tunnel, a client's own CF-Connecting-IP is just a header it made up.
    expect(clientAddress(asking({ 'cf-connecting-ip': '1.1.1.1', 'x-forwarded-for': '203.0.113.9' }), false)).toBe('203.0.113.9');
  });
});

describe('the backoff', () => {
  it('lets two failures through, then waits twice as long each time, up to five minutes', () => {
    let now = 0;
    const backoff = new Backoff(() => now);
    backoff.failed('a');
    backoff.failed('a');
    expect(backoff.allowed('a')).toBe(true);
    backoff.failed('a');
    expect(backoff.allowed('a')).toBe(false);
    expect(backoff.allowed('b')).toBe(true);
    now = 1_000;
    expect(backoff.allowed('a')).toBe(true);
    for (let i = 0; i < 20; i++) backoff.failed('a');
    now += 5 * 60_000 - 1;
    expect(backoff.allowed('a')).toBe(false);
    expect(backoff.succeeded('a')).toBe(23);
    expect(backoff.allowed('a')).toBe(true);
  });

  it('lists the addresses waiting now, says the first refusal of each wait, and clears', () => {
    let now = 0;
    const backoff = new Backoff(() => now);
    for (let i = 0; i < 2; i++) expect(backoff.failed('a')).toEqual({ count: i + 1, wait: 0 });
    expect(backoff.blocked()).toEqual([]);
    expect(backoff.failed('a')).toEqual({ count: 3, wait: 1_000 });
    expect(backoff.blocked()).toEqual([{ address: 'a', attempts: 3, until: 1_000 }]);
    expect(backoff.firstRefusal('a')).toBe(true);
    expect(backoff.firstRefusal('a')).toBe(false);
    expect(backoff.firstRefusal('b')).toBe(false);
    now = 1_000;
    expect(backoff.blocked()).toEqual([]);
    backoff.failed('a');
    expect(backoff.firstRefusal('a')).toBe(true);
    backoff.clear();
    expect(backoff.allowed('a')).toBe(true);
    expect(backoff.succeeded('a')).toBe(0);
  });
});

describe('request paths', () => {
  it('drops the query and refuses climbing out', () => {
    expect(decodePath('/ws?x=1')).toBe('/ws');
    expect(decodePath('/a/%2e%2e/b')).toBe('/b');
    expect(decodePath('/a%2f..%2fb')).toBeNull();
    expect(decodePath('/a%5c..%5cb')).toBeNull();
    expect(decodePath('/%00')).toBeNull();
  });
});

describe('a paired device\'s kind', () => {
  it('tells Seshboard on another computer, a phone and a computer\'s browser apart', () => {
    expect(deviceKind('switchboard-desktop://switchboard', undefined)).toBe('computer');
    expect(deviceKind(APP_ORIGIN, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148')).toBe('phone');
    expect(deviceKind(APP_ORIGIN, 'Mozilla/5.0 (Linux; Android 15) Mobile Safari/537.36')).toBe('phone');
    expect(deviceKind(APP_ORIGIN, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15')).toBe('browser');
  });
});
