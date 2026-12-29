import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer, type WebSocket } from 'ws';
import { generateKeyPair, remoteLinkFragment, RpcError, type ComputerEvent, type ComputersStatus, type RemoteContract, type Handlers } from '@seshboard/protocol';
import { openCacheDatabase } from '../db/database.ts';
import { cantSendThere, ComputerHub, type ComputerHubOptions, mineOf, offlineMessage, pairingMessage, sameAddress } from './computerHub.ts';
import { ComputerLink, dialWebSocket, LinkError, retryDelay, type Dial } from './computerLink.ts';
import { DeviceStore } from './devices.ts';
import { Pairing, type PairingState } from './pairing.ts';
import { PortForwards } from './portForwards.ts';
import { CLOSE, RemoteServer } from './remoteServer.ts';
import { APP_ORIGIN } from './testPhone.ts';
import { COMPUTER_STARTED_MAX, REMOTE_DESKTOP_ORIGIN, REMOTE_FEATURE_SEND_REOPENS } from '@seshboard/protocol';
import { ComputerStore } from './computerStore.ts';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function tempDb() {
  const dir = mkdtempSync(join(tmpdir(), 'seshboard-computers-'));
  const cache = openCacheDatabase(join(dir, 'cache.sqlite'));
  cleanups.push(() => {
    cache.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return cache.db;
}

/** Computer B: Remote with one session, which answers what the hub asks. */
async function otherComputer(name = 'Studio Mac', more: Record<string, unknown> = {}) {
  const db = tempDb();
  let identity = generateKeyPair();
  const devices = new DeviceStore(db);
  let onRequest: (state: PairingState) => void = () => {};
  let created = 0;
  let accessFails = 0;
  let accessAsked = 0;
  let accessAnswer: () => unknown = () => ({ access: 'sessions' });
  const mine: string[] = [];
  const pairing = new Pairing((state) => state.request && onRequest(state));
  const server = new RemoteServer({
    identity: () => identity,
    devices,
    pairing,
    appVersion: '9.9.9',
    computerName: () => name,
    origins: () => [APP_ORIGIN, REMOTE_DESKTOP_ORIGIN],
    log: () => {},
    // With `terminals.list` in `more`: a Seshboard that has streams and terminals (#551).
    ...(more['terminals.list'] ? { onStream: async () => Promise.reject(new RpcError('UNAVAILABLE', 'No streams in this test')) } : {}),
    handlers: (device) =>
      ({
        'sessions.list': () => ({ sessions: [], prompts: [{ requestId: 'r1', sessionId: 's1', toolName: 'Bash', input: { command: device.name }, title: null, description: null, alwaysLabel: null, createdAt: 1 }] }),
        // What this computer does to a session there that makes it mine (`mineOf`).
        'session.send': () => ({ queued: true }),
        'session.markRead': () => ({}),
        'session.setMine': (params: { sessionId: string; mine: boolean }) => (mine.push(`${device.name} ${params.sessionId} ${params.mine}`), {}),
        'session.respond': () => ({}),
        'limits.resume': () => ({}),
        'limits.arm': () => ({}),
        // Its updater, for the row in Settings › Remote there.
        'app.update.get': () => ({ update: { status: 'up-to-date', currentVersion: '9.9.9', availableVersion: null, downloadedVersion: null, downloadPercent: null, channel: 'stable', error: null, disabledReason: null, checkedAt: 1, whenIdle: false } }),
        'access.get': () => {
          accessAsked++;
          if (accessFails-- > 0) throw new RpcError('TIMEOUT', 'No answer');
          return accessAnswer();
        },
        // What agents on the calling computer may do here; with its Remote key, which device it is and the way back.
        'agents.policy': ({ engineKey }: { engineKey?: string }) => ({ enabled: true, level: 'read', projects: 'all', modeCap: 'none', ...(engineKey === 'KEY-A' ? { deviceId: 'me-there', out: 'message' } : {}) }),
        'session.create': ({ projectId }: { projectId: string }) => {
          // One project there, for the sessions this computer starts (Started here).
          if (projectId === 'fedcba9876543210') return { sessionId: `started-${++created}` };
          throw new RpcError('NOT_FOUND', 'No such project');
        },
        ...more,
      }) as unknown as Omit<Handlers<RemoteContract>, 'hello'>,
  });
  const { port } = await server.start(0);
  cleanups.push(() => {
    server.stop();
    pairing.cancel();
  });
  const address = `http://127.0.0.1:${port}`;
  return {
    mine,
    server,
    devices,
    pairing,
    address,
    /** The next `times` asks for what a computer may do here go wrong. */
    failAccess: (times: number) => (accessFails = times),
    /** How it answers what a computer may do here, from now on (a promise holds the answer back). */
    answerAccess: (answer: () => unknown) => (accessAnswer = answer),
    /** How many times it was asked what a computer may do here. */
    accessAsked: () => accessAsked,
    pairLink: () => `https://switchboard.example/remote/#${remoteLinkFragment({ kind: 'pair', enginePublicKey: identity.publicKey, secret: pairing.start().secret, address })}`,
    connectLink: (at = address) => `https://switchboard.example/remote/#${remoteLinkFragment({ kind: 'connect', enginePublicKey: identity.publicKey, address: at })}`,
    answerNext: (allow: boolean) => (onRequest = (state) => pairing.decide(state.request!.id, allow)),
    /** Remote gets a new key there, as when the keychain lost the old one (the rename to Seshboard did). */
    newKey: () => void (identity = generateKeyPair()),
  };
}

/** A session as another computer lists it. */
const remoteSession = (id: string, projectId: string) => ({ id, title: id, projectId, projectName: 'Web', branch: null, status: 'working', updatedAt: 1, unread: false, pinned: false, model: null, permissionMode: null, profile: null });

/** Not Seshboard: it answers the handshake with a text frame. */
async function textAnswering(): Promise<string> {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  server.on('connection', (ws) => ws.once('message', () => ws.send('nope')));
  cleanups.push(() => server.close());
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

/** An older Seshboard there: it closes every socket with 4400 once it reads the hello, as when the key it got was for another one. */
async function olderComputerRefusing(): Promise<string> {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  server.on('connection', (ws) => ws.once('message', () => ws.close(CLOSE.refused)));
  cleanups.push(() => server.close());
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

/** Computer A: the hub, with its own database and device key. */
function thisComputer(db = tempDb(), secret = generateKeyPair().secretKey, engineKey: string | null = null, extra: Partial<ComputerHubOptions> = {}) {
  const statuses: ComputersStatus[] = [];
  const events: ComputerEvent[] = [];
  const paired: string[] = [];
  const logs: string[] = [];
  const hub = new ComputerHub({ db, deviceKey: async () => secret, computerName: () => 'MacBook Air', accessRetryMs: 20, onStatus: (status) => statuses.push(status), onEvent: (event) => events.push(event), onPaired: (id) => void paired.push(id), engineKey: () => engineKey, log: (level, message) => void logs.push(`${level} ${message}`), ...extra });
  cleanups.push(() => hub.stop());
  const until = async (test: (status: ComputersStatus) => boolean, ms = 5_000): Promise<ComputersStatus> => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const status = hub.status();
      if (test(status)) return status;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`Timed out; last status: ${JSON.stringify(hub.status())}`);
  };
  return { hub, statuses, events, until, db, secret, paired, logs };
}

describe('Other computers', () => {
  it('asks again what it may do there when the answer did not come', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.failAccess(2);
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    await a.until((s) => s.computers[0]?.access === 'sessions');
  });

  describe('project icons', () => {
    type Sent = { id: string; hash: string; icon: unknown };
    const emoji = (id: string, value = '🚀'): Sent => ({ id: id.repeat(16), hash: `${id}-${value}`, icon: { kind: 'emoji', value } });

    /** A paired computer whose answers to `projects.icons` come in as `answer` gives them: its own check of what it sends is skipped, as a hostile one's. */
    async function withIcons(answer: (known: Record<string, string>, ask: number) => unknown, extra: Partial<ComputerHubOptions> = {}) {
      const asked: Array<Record<string, string>> = [];
      const call = ComputerLink.prototype.call;
      const spy = vi.spyOn(ComputerLink.prototype, 'call').mockImplementation(function (this: ComputerLink, method: string, params: unknown, ...rest: unknown[]) {
        if (method !== 'projects.icons') return (call as (...args: unknown[]) => Promise<unknown>).call(this, method, params, ...rest) as never;
        const { known } = params as { known: Record<string, string> };
        asked.push(known);
        return Promise.resolve().then(() => answer(known, asked.length)) as never;
      });
      cleanups.push(() => spy.mockRestore());
      let sessions: string[] = [];
      const b = await otherComputer('Studio Mac', { 'projects.list': () => ({ projects: [] }), 'sessions.list': () => ({ sessions: sessions.map((projectId, i) => remoteSession(`s${i}`, projectId)), prompts: [] }) });
      let told = 0;
      const a = thisComputer(undefined, undefined, null, { onIcons: () => void told++, ...extra });
      b.answerNext(true);
      await a.hub.add(b.pairLink());
      const id = (await a.until((s) => s.computers[0]?.state === 'connected')).computers[0]!.id;
      return {
        a,
        b,
        id,
        asked,
        told: () => told,
        list: async (...projects: string[]) => {
          sessions = projects.map((p) => p.repeat(16));
          await a.hub.call(id, 'sessions.list', {});
          await new Promise((r) => setTimeout(r, 20));
        },
        kept: () => a.hub.icons().map((i) => i.projectId[0]).sort().join(''),
      };
    }

    const lacks = (all: readonly Sent[], known: Record<string, string>) => all.filter((i) => known[i.id] !== i.hash);

    it('come with the first session list, then for a project not in the last one, and else after ten minutes', async () => {
      let now = 1_000_000_000;
      const { asked, list, kept, told } = await withIcons((known) => ({ icons: lacks([emoji('a')], known), more: false }), { now: () => now });
      expect(asked).toHaveLength(0);
      await list('a');
      expect([asked.length, kept(), told()]).toEqual([1, 'a', 1]);
      await list('a');
      expect(asked).toHaveLength(1);
      await list('a', 'b');
      expect(asked).toHaveLength(2);
      // Left the list and came back: its icon may have been dropped meanwhile.
      await list('a');
      await list('a', 'b');
      expect(asked).toHaveLength(3);
      now += 10 * 60_000 + 1;
      await list('a', 'b');
      expect(asked).toHaveLength(4);
      // Nothing new since the first: the windows heard of it once.
      expect(told()).toBe(1);
    });

    it('are asked for until all are here, and one it can’t show doesn’t hold up the rest or come again', async () => {
      const all: Sent[] = [{ ...emoji('a'), icon: { kind: 'symbol' } }, { ...emoji('b'), icon: { kind: 'image', dataUrl: 'https://evil.example/pixel.png' } }, emoji('c'), emoji('d')];
      const { a, id, asked, list, kept } = await withIcons((known) => ({ icons: lacks(all, known).slice(0, 1), more: lacks(all, known).length > 1 }));
      await list('a');
      expect([asked.length, kept()]).toEqual([4, 'cd']);
      await a.hub.call(id, 'projects.list', {});
      await vi.waitFor(() => expect(asked).toHaveLength(5));
      expect(Object.keys(asked[4]!).map((k) => k[0]).sort().join('')).toBe('abcd');
      // Shown after all: it is kept.
      all[0] = emoji('a', '🌍');
      await a.hub.call(id, 'projects.list', {});
      await vi.waitFor(() => expect(kept()).toBe('acd'));
      // And no longer: letters, not the icon it had.
      all[2] = { ...emoji('c'), hash: 'c-new', icon: { kind: 'symbol' } };
      await a.hub.call(id, 'projects.list', {});
      await vi.waitFor(() => expect(kept()).toBe('ad'));
    });

    it('have a limit, also from a computer that never stops sending', async () => {
      const name = (n: number) => n.toString(16).padStart(16, '0');
      const { a, asked, list } = await withIcons((_known, ask) => ({ icons: Array.from({ length: 100 }, (_, i) => ({ ...emoji('a'), id: name(ask * 100 + i) })), more: true }));
      await list('a');
      await vi.waitFor(() => expect(asked).toHaveLength(50));
      await new Promise((r) => setTimeout(r, 50));
      expect(asked).toHaveLength(50);
      expect(a.hub.icons()).toHaveLength(500);
      expect(Object.keys(asked.at(-1)!)).toHaveLength(1_000);
    });

    it('run one ask at a time, and one more when another was wanted meanwhile', async () => {
      const answers: Array<() => void> = [];
      const { a, id, asked, list } = await withIcons(() => new Promise((resolve) => answers.push(() => resolve({ icons: [], more: false }))));
      await list('a');
      for (let i = 0; i < 3; i++) await a.hub.call(id, 'projects.list', {});
      expect(asked).toHaveLength(1);
      answers[0]!();
      await vi.waitFor(() => expect(asked).toHaveLength(2));
      answers[1]!();
      await new Promise((r) => setTimeout(r, 30));
      expect(asked).toHaveLength(2);
    });

    it('are asked for again a minute after an ask that failed, and keep what came before it', async () => {
      let now = 1_000_000_000;
      const { asked, list, kept, told } = await withIcons((known, ask) => {
        if (ask === 2) throw new RpcError('TIMEOUT', 'No answer');
        return { icons: lacks([emoji('a'), emoji('b')], known).slice(0, 1), more: ask === 1 };
      }, { now: () => now });
      await list('a');
      expect([asked.length, kept(), told()]).toEqual([2, 'a', 1]);
      await list('a');
      expect(asked).toHaveLength(2);
      now += 60_001;
      await list('a');
      expect([asked.length, kept()]).toEqual([3, 'ab']);
    });

    it('of a computer removed while it answers aren’t kept', async () => {
      let answer = () => {};
      const { a, id, list, kept, told } = await withIcons(() => new Promise((resolve) => (answer = () => resolve({ icons: [emoji('a')], more: false }))));
      await list('a');
      a.hub.forget(id);
      answer();
      await new Promise((r) => setTimeout(r, 30));
      expect([kept(), told()]).toEqual(['', 0]);
    });

    it('are all asked for again after it connects again, also one refused before', async () => {
      const { a, b, id, asked, list } = await withIcons((known) => ({ icons: lacks([{ ...emoji('a'), icon: { kind: 'symbol' } }], known), more: false }));
      await list('a');
      await list('a');
      expect(asked).toHaveLength(1);
      b.server.disconnect(b.devices.list()[0]!.id);
      await a.until((s) => s.computers[0]?.state !== 'connected');
      a.hub.retry(id);
      await a.until((s) => s.computers[0]?.state === 'connected');
      await list('a');
      expect(asked).toEqual([{}, {}]);
    });

    it('aren’t asked of an older Seshboard', async () => {
      const { a, id, asked, list } = await withIcons(() => ({ icons: [emoji('a')], more: false }));
      const entry = (a.hub as unknown as { links: Map<string, { state: { features: string[] } }> }).links.get(id)!;
      entry.state.features = entry.state.features.filter((f) => f !== 'projects.icons');
      await list('a');
      expect(asked).toHaveLength(0);
    });
  });

  it('keeps each computer’s project icons apart, within their limits, and skips one it can’t read', () => {
    const db = tempDb();
    const store = new ComputerStore(db);
    const [one, two] = ['one', 'two'].map((name, i) => store.add({ name, enginePublicKey: new Uint8Array(32).fill(i + 1), address: `https://${name}.example`, deviceId: name }).id) as [string, string];
    const icon = (n: number, chars = 0) => ({ id: n.toString(16).padStart(16, '0'), hash: `h${n}`, icon: { kind: 'image' as const, dataUrl: `data:image/png;base64,${'A'.repeat(chars)}` } });
    const of = (id: string) => store.icons().filter((i) => i.computerId === id).length;
    store.setIcons(one, [icon(1), icon(2)]);
    store.setIcons(two, [icon(1), icon(2)]);
    expect(store.setIcons(one, [{ ...icon(1), icon: null }])).toEqual({ changed: true, left: [] });
    expect(store.iconHashes(one)).toEqual({ [icon(2).id]: 'h2' });
    expect(store.iconHashes(two)).toEqual({ [icon(1).id]: 'h1', [icon(2).id]: 'h2' });
    // 290,000 characters each: 34 fit in ten million. One that is replaced makes room for itself.
    const many = Array.from({ length: 40 }, (_, i) => icon(i, 290_000));
    expect(store.setIcons(one, many).left).toHaveLength(6);
    expect(store.setIcons(one, [icon(3, 290_000)]).left).toEqual([]);
    expect(of(one)).toBe(34);
    db.prepare("UPDATE remote_project_icons SET icon_json = '{\"kind\":\"symbol\"}' WHERE computer_id = ? AND project_id = ?").run(two, icon(1).id);
    expect(of(two)).toBe(1);
    store.remove(one);
    expect([of(one), of(two)]).toEqual([0, 1]);
  });

  it('asks again later each time, and stops once the computer is removed (#551)', async () => {
    const b = await otherComputer();
    const a = thisComputer(undefined, undefined, null, { accessRetryMs: 40 });
    b.failAccess(1_000);
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    const { computers } = await a.until((s) => s.computers[0]?.state === 'connected');
    // 40, 80, 160 ms: four asks by about 280 ms, where every 40 ms would be eight.
    await new Promise((r) => setTimeout(r, 300));
    expect(b.accessAsked()).toBeGreaterThanOrEqual(2);
    expect(b.accessAsked()).toBeLessThanOrEqual(5);
    // Removed while it waits to ask again, just after an ask (the next is 320 ms or more away): no more asks.
    const before = b.accessAsked();
    for (const end = Date.now() + 2_000; b.accessAsked() === before && Date.now() < end; ) await new Promise((r) => setTimeout(r, 2));
    a.hub.forget(computers[0]!.id);
    const asked = b.accessAsked();
    expect(asked).toBe(before + 1);
    await new Promise((r) => setTimeout(r, 400));
    expect(b.accessAsked()).toBe(asked);
  });

  it('says nothing about an ask that a removed computer never answered (#551)', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.answerAccess(() => new Promise(() => {}));
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    const { computers } = await a.until((s) => s.computers[0]?.state === 'connected' && b.accessAsked() === 1);
    a.hub.forget(computers[0]!.id);
    await new Promise((r) => setTimeout(r, 100));
    expect(a.logs.filter((line) => line.includes('may do there'))).toEqual([]);
    expect(b.accessAsked()).toBe(1);
  });

  it('keeps a change it heard over an older answer that came after it (#551)', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    // The answer was read before the change there, and arrives after its event.
    b.answerAccess(() => {
      b.server.each((rpc) => rpc.emit('access.changed', { access: 'full' }));
      return { access: 'sessions' };
    });
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    await a.until((s) => s.computers[0]?.access === 'full');
    await new Promise((r) => setTimeout(r, 50));
    expect(a.hub.status().computers[0]!.access).toBe('full');
  });

  it('forgets what a computer allowed while it is away, and asks again when it is back (#551)', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    const { computers } = await a.until((s) => s.computers[0]?.access === 'sessions');
    b.server.each((rpc) => rpc.emit('access.changed', { access: 'full', browser: true }));
    await a.until((s) => s.computers[0]?.access === 'full');
    // It can be taken back while away. The answer when it is back takes a while.
    let answer = (_value: unknown) => {};
    b.answerAccess(() => new Promise((resolve) => (answer = resolve)));
    const asked = b.accessAsked();
    b.server.disconnect(b.devices.list()[0]!.id);
    await a.until((s) => s.computers[0]?.state !== 'connected');
    a.hub.retry(computers[0]!.id);
    // Connected, and its ask is there, waiting for the answer.
    await a.until((s) => s.computers[0]?.state === 'connected' && b.accessAsked() > asked);
    expect(a.hub.status().computers[0]).toMatchObject({ access: null, browser: false });
    answer({ access: 'full', browser: true });
    await a.until((s) => s.computers[0]?.access === 'full' && s.computers[0].browser === true);
  });

  it('pairs with another computer after Allow there, connects, and passes requests and events on', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    const status = await a.until((s) => s.computers[0]?.state === 'connected');
    // Meanwhile, the code both computers show.
    expect(a.statuses.some((s) => s.pairing?.state === 'waiting' && /^\d{6}$/.test(s.pairing.code ?? ''))).toBe(true);
    expect(status.pairing).toBeNull();
    expect(status.computers[0]).toMatchObject({ name: 'Studio Mac', address: b.address, version: '9.9.9', message: null });
    // B lists A as a computer, under A's name.
    expect(b.devices.list()).toMatchObject([{ name: 'MacBook Air', kind: 'computer' }]);

    const id = status.computers[0]!.id;
    const list = (await a.hub.call(id, 'sessions.list', {})) as { prompts: Array<{ input: unknown }> };
    expect(list.prompts[0]!.input).toEqual({ command: 'MacBook Air' });
    await expect(a.hub.call(id, 'session.create', { projectId: '0123456789abcdef', prompt: 'hi' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    // B checks the params itself.
    await expect(a.hub.call(id, 'session.create', { projectId: '../etc', prompt: 'hi' })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    // New session's choices go through to that computer; a mode that never asks is refused there.
    await expect(a.hub.call(id, 'session.create', { projectId: '0123456789abcdef', prompt: 'hi', model: 'opus', effort: 'high', permissionMode: 'plan', worktree: true })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(a.hub.call(id, 'session.create', { projectId: '0123456789abcdef', prompt: 'hi', permissionMode: 'bypassPermissions' })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    expect(status.computers[0]!.lastSeen).toBeNull();

    b.server.each((rpc) => rpc.emit('sessions.changed', { sessions: [], prompts: [] }));
    await a.until(() => a.events.length > 0);
    expect(a.events[0]).toEqual({ computerId: id, name: 'sessions.changed', payload: { sessions: [], prompts: [] } });
  });

  it('logs why it closed a connection to a computer that sent what it can’t read, then connects again', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    await a.until((s) => s.computers[0]?.state === 'connected');
    // Over the 8 MiB a line may have here: this side closes the socket, which that computer sees as 1005.
    b.server.each((rpc) => rpc.emit('sessions.changed', { sessions: [], prompts: [], padding: 'x'.repeat(9 * 1024 * 1024) } as never));
    await a.until(() => a.logs.some((line) => /^warn Other computers: Studio Mac: closed the connection after \d+ s: a message was too long$/.test(line)), 3_000);
    await a.until((s) => s.computers[0]?.state === 'connected', 3_000);
  });

  /** Paired and connected, through `dial` when given; `sockets()` are B's sockets to A (its private map: tests only). */
  async function connectedPair(extra: Partial<ComputerHubOptions> = {}, name?: string) {
    const b = await otherComputer(name);
    const a = thisComputer(undefined, undefined, null, extra);
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    await a.until((s) => s.computers[0]?.state === 'connected');
    const sockets = () => [...(b.server as unknown as { connections: Map<WebSocket, unknown> }).connections.keys()];
    const logged = (pattern: RegExp) => a.until(() => a.logs.some((line) => pattern.test(line)), 3_000);
    return { a, b, sockets, logged };
  }

  it('names what this side refused: a text frame (not the ping after it), a frame over the size limit, no answer to pings', async () => {
    // A text frame, then nothing read any more: the close is never answered and a ping goes unanswered, but the frame was first.
    const text = await connectedPair({ dial: dialWebSocket({ origin: REMOTE_DESKTOP_ORIGIN, pingMs: 50 }) });
    for (const ws of text.sockets()) (ws.send('hi'), ws.pause());
    await text.logged(/^warn Other computers: Studio Mac: closed the connection after \d+ s: a frame was not binary$/);
    expect(text.a.logs.some((line) => line.includes('no answer to a ping'))).toBe(false);

    const big = await connectedPair();
    for (const ws of big.sockets()) ws.send(new Uint8Array(70_000));
    await big.logged(/^warn Other computers: Studio Mac: closed the connection after \d+ s: max payload size exceeded$/i);

    const quiet = await connectedPair({ dial: dialWebSocket({ origin: REMOTE_DESKTOP_ORIGIN, pingMs: 50 }) });
    for (const ws of quiet.sockets()) ws.pause();
    await quiet.logged(/^warn Other computers: Studio Mac: closed the connection after \d+ s: no answer to a ping within 0.05 s$/);
  });

  it('keeps the cause of a close before hello answers, rather than only the timeout that follows', async () => {
    const b = await otherComputer();
    const first = thisComputer();
    b.answerNext(true);
    await first.hub.add(b.pairLink());
    await first.until((s) => s.computers[0]?.state === 'connected');
    first.hub.stop();
    // Started again with every frame after the handshake garbled: the answer to hello doesn't decrypt.
    const plain = dialWebSocket({ origin: REMOTE_DESKTOP_ORIGIN });
    const garbled: Dial = async (address) => {
      const socket = await plain(address);
      return { ...socket, frames: { ...socket.frames, onFrame: (listener) => socket.frames.onFrame((frame) => listener(new Uint8Array(frame.length))) } };
    };
    const again = thisComputer(first.db, first.secret, null, { dial: garbled, callTimeoutMs: 300 });
    await again.hub.start();
    await again.until(() => again.logs.some((line) => /^warn Other computers: Studio Mac: the connection failed before it was ready: a message did not decrypt \(.+\)$/.test(line)), 3_000);
  });

  it('names what this side refused during the handshake', async () => {
    const { a, b, logged } = await connectedPair();
    await a.hub.add(b.connectLink(await textAnswering()));
    await logged(/^warn Other computers: Studio Mac: closed the connection during the handshake: a frame was not binary$/);
  });

  it('says how the socket ended when it ends before hello answers: closed there, or a frame this side refused', async () => {
    // Paired, then started again: the answer to hello never arrives, and that computer does `then` to the socket instead.
    async function restarted(then: (ws: WebSocket) => void) {
      const { a, sockets } = await connectedPair();
      a.hub.stop();
      const plain = dialWebSocket({ origin: REMOTE_DESKTOP_ORIGIN });
      const answerLost: Dial = async (address) => {
        const socket = await plain(address);
        return { ...socket, frames: { ...socket.frames, onFrame: () => socket.frames.onFrame(() => sockets().forEach(then)) } };
      };
      const again = thisComputer(a.db, a.secret, null, { dial: answerLost, callTimeoutMs: 500 });
      await again.hub.start();
      return (pattern: RegExp) => again.until(() => again.logs.some((line) => pattern.test(line)), 3_000);
    }
    await (await restarted((ws) => ws.close(4000)))(/^warn Other computers: Studio Mac: the connection failed before it was ready: it closed \(4000\) \(.+\)$/);
    await (await restarted((ws) => ws.send('hi')))(/^warn Other computers: Studio Mac: the connection failed before it was ready: a frame was not binary \(.+\)$/);
  });

  it('keeps each error another computer sent on one short line', async () => {
    const evil = `No\n2026-12-27T00:00:00.000Z forged\u001b]0;x\u0007\u202e${'x'.repeat(5_000)}`;
    const fail = () => {
      throw new RpcError('INTERNAL', evil);
    };
    const b = await otherComputer('Studio Mac', { 'agents.policy': fail, 'app.update.get': fail, 'session.setMine': fail });
    const a = thisComputer();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    const id = (await a.until((s) => s.computers[0]?.state === 'connected')).computers[0]!.id;
    a.hub.setMine(id, 's1', true);
    for (const what of ['about agents: No 2026', 'the updater of Studio Mac: No 2026', 'whose session it is: No 2026']) {
      await a.until(() => a.logs.some((line) => line.includes(what)));
      const line = a.logs.find((l) => l.includes(what))!;
      expect(line).toMatch(/^warn Other computers: couldn't /);
      expect(line).not.toMatch(/[\u0000-\u001f\u202e]/);
      expect(line.length).toBeLessThanOrEqual(605);
    }
  });

  it('logs a computer’s own name and what it sent on one short line', async () => {
    const { a, b, logged } = await connectedPair({}, `${' \u200b\u0001'.repeat(30)}Evil\n2026-12-27T00:00:00.000Z forged\u001b]0;x\u0007${'x'.repeat(500)}`);
    const shown = a.hub.status().computers[0]!.name;
    expect(shown.length).toBeLessThanOrEqual(60);
    expect(shown).toMatch(/^Evil 2026/);
    expect(shown).not.toMatch(/[\u0000-\u001f]/);
    b.server.each((rpc) => rpc.emit('sessions.changed', { sessions: [], prompts: [], padding: 'x'.repeat(9 * 1024 * 1024) } as never));
    await logged(/closed the connection after \d+ s: a message was too long$/);
    const line = a.logs.find((l) => l.includes('closed the connection'))!;
    expect(line).not.toMatch(/[\u0000-\u001f]/);
    expect(line.length).toBeLessThan(200);
  });

  it('carries the updater of a computer while it is connected, and follows its changes', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    const status = await a.until((s) => s.computers[0]?.update !== null && s.computers[0]?.update !== undefined);
    expect(status.computers[0]!.update).toMatchObject({ status: 'up-to-date', currentVersion: '9.9.9', channel: 'stable' });
    b.server.each((rpc) => rpc.emit('app.update.changed', { status: 'available', currentVersion: '9.9.9', availableVersion: '10.0.0', downloadedVersion: null, downloadPercent: null, channel: 'stable', error: null, disabledReason: null, checkedAt: 2, whenIdle: true }));
    const changed = await a.until((s) => s.computers[0]?.update?.status === 'available');
    expect(changed.computers[0]!.update).toMatchObject({ availableVersion: '10.0.0', whenIdle: true });
    // Gone: what it said is from before.
    b.server.stop();
    const away = await a.until((s) => s.computers[0]?.state !== 'connected');
    expect(away.computers[0]!.update).toBeNull();
  });

  it('knows what a computer lets this one do there while it is connected, and follows its changes (#551)', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    await a.until((s) => s.computers[0]?.access === 'sessions');
    b.server.each((rpc) => rpc.emit('access.changed', { access: 'full' }));
    await a.until((s) => s.computers[0]?.access === 'full');
    // A level from a newer version there reads as the least.
    b.server.each((rpc) => rpc.emit('access.changed', { access: 'everything' as never }));
    await a.until((s) => s.computers[0]?.access === 'sessions');
    // Its agents' pages apart from that, and only with it.
    expect(a.hub.status().computers[0]!.browser).toBe(false);
    b.server.each((rpc) => rpc.emit('access.changed', { access: 'full', browser: true }));
    await a.until((s) => s.computers[0]?.browser === true);
    b.server.each((rpc) => rpc.emit('access.changed', { access: 'sessions', browser: true }));
    await a.until((s) => s.computers[0]?.access === 'sessions' && !s.computers[0].browser);
    // Gone: it may have been taken back since.
    b.server.stop();
    const away = await a.until((s) => s.computers[0]?.state !== 'connected');
    expect(away.computers[0]!.access).toBeNull();
  });

  it('lets the terminals and pages that wait try at once when it has Full access, not before (#551)', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    const retry = vi.spyOn(a.hub.terminals, 'retry');
    const pages = vi.spyOn(a.hub.pages, 'retry');
    b.answerAccess(() => ({ access: 'full' }));
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    const { computers } = await a.until((s) => s.computers[0]?.access === 'full');
    expect(retry.mock.calls).toEqual([[computers[0]!.id]]);
    expect(pages.mock.calls).toEqual(retry.mock.calls);
    b.server.each((rpc) => rpc.emit('access.changed', { access: 'sessions' }));
    await a.until((s) => s.computers[0]?.access === 'sessions');
    expect(retry).toHaveBeenCalledTimes(1);
    b.server.each((rpc) => rpc.emit('access.changed', { access: 'full' }));
    await a.until((s) => s.computers[0]?.access === 'full');
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it('asks an older Seshboard there for its terminals never, and passes on only terminal lists it can read (#551)', async () => {
    const older = await otherComputer();
    const a = thisComputer();
    older.answerNext(true);
    await a.hub.add(older.pairLink());
    const { computers } = await a.until((s) => s.computers[0]?.state === 'connected');
    await expect(a.hub.listTerminals(computers[0]!.id)).rejects.toMatchObject({ code: 'UNAVAILABLE', message: 'Update Seshboard on Studio Mac to use its terminals here' });
    // A window that shows one of its terminals isn't left trying again for good.
    await expect(a.hub.terminals.attach(`remote:${computers[0]!.id}:t1`, { emit: (() => {}) as never, onDispose: () => {} })).rejects.toMatchObject({ code: 'UNREADABLE', message: 'Update Seshboard on Studio Mac to use its terminals here' });

    let answer: unknown = { terminals: 'garbage' };
    const newer = await otherComputer('Mac mini', { 'terminals.list': () => answer });
    const b = thisComputer();
    newer.answerNext(true);
    await b.hub.add(newer.pairLink());
    const id = (await b.until((s) => s.computers[0]?.state === 'connected')).computers[0]!.id;
    // Its own server checks what it sends, so only a changed Seshboard there sends this: as if from one.
    const { link } = (b.hub as unknown as { links: Map<string, { link: { call: (method: string, params: unknown) => Promise<unknown> } }> }).links.get(id)!;
    const call = link.call.bind(link);
    link.call = async (method, params) => (method === 'terminals.list' ? answer : call(method, params));
    await expect(b.hub.listTerminals(id)).rejects.toMatchObject({ code: 'UNREADABLE' });
    link.call = call;
    answer = { terminals: [{ id: 't1', sessionId: 's1', kind: 'shell', title: 'zsh', cwd: '/', pid: 1, cols: 80, rows: 24, exitCode: null, startedAt: 1, urls: [] }] };
    expect((await b.hub.listTerminals(id)).map((t) => t.id)).toEqual([`remote:${id}:t1`]);
  });

  it('says to update a computer without dev servers (#551)', async () => {
    const older = await otherComputer();
    const a = thisComputer();
    older.answerNext(true);
    await a.hub.add(older.pairLink());
    const { computers } = await a.until((s) => s.computers[0]?.state === 'connected');
    await expect(a.hub.servers(computers[0]!.id, 's1')).rejects.toThrow('Update Seshboard on Studio Mac to open its dev servers here');
  });

  it('passes on a session that went on under another id, never one without a proper id', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    await a.until((s) => s.computers[0]?.state === 'connected');
    for (const to of ['', `s2\nforged`, 'x'.repeat(201), 's2']) b.server.each((rpc) => rpc.emit('session.idChanged', { from: 's1', to }));
    await a.until(() => a.events.some((e) => e.name === 'session.idChanged'));
    expect(a.events.filter((e) => e.name === 'session.idChanged').map((e) => e.payload)).toEqual([{ from: 's1', to: 's2' }]);
  });

  it('passes on only what this version can read, and says what it left out', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    const { computers } = await a.until((s) => s.computers[0]?.state === 'connected');
    const id = computers[0]!.id;
    expect(computers[0]!.problem).toBeNull();

    // A session the windows can't read (its title isn't text) is left out; the rest goes through.
    const prompt = { requestId: 'r1', sessionId: 's1', toolName: 'Bash', input: {}, title: null, description: null, alwaysLabel: null, createdAt: 1 };
    b.server.each((rpc) => rpc.emit('sessions.changed', { sessions: [{ id: 's1', title: { evil: true } }], prompts: [prompt] } as never));
    await a.until(() => a.events.length > 0);
    expect(a.events[0]!.payload).toEqual({ sessions: [], prompts: [prompt] });
    expect(a.hub.status().computers[0]!.problem).toMatch(/^Studio Mac sent 1 item in its session list this version of Seshboard can’t read/);

    // What isn't a list at all doesn't reach the windows.
    b.server.each((rpc) => rpc.emit('sessions.changed', 'garbage' as never));
    await a.until((s) => /^Studio Mac sent data /.test(s.computers[0]!.problem ?? ''));
    // A list it can read clears it.
    b.server.each((rpc) => rpc.emit('sessions.changed', { sessions: [], prompts: [] }));
    await a.until((s) => s.computers[0]!.problem === null);
    expect(a.events.map((e) => e.payload)).toEqual([{ sessions: [], prompts: [prompt] }, { sessions: [], prompts: [] }]);
    // Its answers go through the same check (B's sessions.list answer is a list it can read).
    expect(await a.hub.call(id, 'sessions.list', {})).toMatchObject({ sessions: [] });
  });

  it('asks to pair back only when told to, and pairs back only with a computer it doesn’t have yet (#419)', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.answerNext(true);
    await a.hub.add(b.pairLink(), { pairBack: true });
    const status = await a.until((s) => s.computers[0]?.state === 'connected');
    expect(a.paired).toEqual([status.computers[0]!.id]);
    // Asked to pair back by a computer it has: nothing to do.
    expect(await a.hub.pairBack(b.pairLink())).toBe(false);
    // A connect link would move that computer to another address on the asking computer's word: refused.
    await expect(a.hub.pairBack(b.connectLink('http://127.0.0.1:1'))).rejects.toMatchObject({ code: 'INVALID_LINK' });
    expect(a.hub.status().computers[0]!.address).toBe(b.address);
    const c = await otherComputer();
    c.answerNext(true);
    expect(await a.hub.pairBack(c.pairLink())).toBe(true);
    await a.until((s) => s.computers.length === 2 && s.computers.every((x) => x.state === 'connected'));
    // Pairing back doesn't ask to pair back again.
    expect(a.paired).toHaveLength(1);
  });

  it('asks a connected computer which device this one is there, and what each side lets agents do (#419)', async () => {
    const b = await otherComputer();
    const a = thisComputer(undefined, undefined, 'KEY-A');
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    const status = await a.until((s) => s.computers[0]?.peer != null);
    expect(status.computers[0]!.peer).toEqual({ deviceId: 'me-there', in: 'read', out: 'message' });
    // Without a Remote key here, it can't tell: no device, no way back.
    const c = thisComputer();
    b.answerNext(true);
    await c.hub.add(b.pairLink());
    expect((await c.until((s) => s.computers[0]?.peer != null)).computers[0]!.peer).toEqual({ deviceId: null, in: 'read', out: null });
    expect(a.hub.outLevel(status.computers[0]!.id)).toBe('start');
  });

  it('says why pairing failed when the other computer denies it', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.answerNext(false);
    await a.hub.add(b.pairLink());
    const status = await a.until((s) => s.pairing?.state === 'failed');
    expect(status.pairing?.message).toBe('The other computer didn’t allow this one.');
    expect(status.computers).toEqual([]);
    a.hub.cancelPairing();
    expect(a.hub.status().pairing).toBeNull();
  });

  it('refuses what isn’t a link, and a new address for a computer it doesn’t know', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    await expect(a.hub.add('https://example.com/#nothing')).rejects.toMatchObject({ code: 'INVALID_LINK' });
    await expect(a.hub.add(b.connectLink())).rejects.toMatchObject({ code: 'NOT_PAIRED' });
  });

  it('reconnects at home after a restart, and follows a new address', async () => {
    const b = await otherComputer();
    const first = thisComputer();
    b.answerNext(true);
    await first.hub.add(b.pairLink());
    await first.until((s) => s.computers[0]?.state === 'connected');
    first.hub.stop();

    // The same database and key: the app started again.
    const again = thisComputer(first.db, first.secret);
    await again.hub.start();
    await again.until((s) => s.computers[0]?.state === 'connected');

    // The tunnel got a new address; the old one answers nothing any more.
    const moved = await otherComputer();
    await again.hub.add(b.connectLink(moved.address));
    expect(again.hub.status().computers[0]!.address).toBe(moved.address);
  });

  it('keeps a name and a colour you give a computer here, through its hello, a restart and pairing again', async () => {
    const b = await otherComputer();
    const first = thisComputer();
    b.answerNext(true);
    await first.hub.add(b.pairLink());
    const { id } = (await first.until((s) => s.computers[0]?.state === 'connected')).computers[0]!;
    expect(first.hub.status().computers[0]).toMatchObject({ name: 'Studio Mac', ownName: 'Studio Mac', renamed: false, color: 'violet' });

    first.hub.update(id, { name: '  Office  ', color: 'green' });
    expect(first.hub.status().computers[0]).toMatchObject({ name: 'Office', ownName: 'Studio Mac', renamed: true, color: 'green' });
    // Only one field changes when only one is sent.
    first.hub.update(id, { color: 'blue' });
    expect(first.hub.status().computers[0]).toMatchObject({ name: 'Office', color: 'blue' });
    first.hub.stop();

    // A restart, and its hello again, keep them.
    const again = thisComputer(first.db, first.secret);
    await again.hub.start();
    await again.until((s) => s.computers[0]?.state === 'connected');
    expect(again.hub.status().computers[0]).toMatchObject({ name: 'Office', ownName: 'Studio Mac', color: 'blue' });
    b.answerNext(true);
    await again.hub.add(b.pairLink());
    await again.until((s) => s.pairing === null && s.computers[0]?.state === 'connected');
    expect(again.hub.status().computers[0]).toMatchObject({ id, name: 'Office', color: 'blue' });

    // An empty name, or its own, goes back to its own.
    again.hub.update(id, { name: '' });
    expect(again.hub.status().computers[0]).toMatchObject({ name: 'Studio Mac', renamed: false });
    again.hub.update(id, { name: 'Studio Mac' });
    expect(again.hub.status().computers[0]!.renamed).toBe(false);
    again.hub.update(id, { color: 'violet' });
    expect(again.hub.status().computers[0]!.color).toBe('violet');
    expect(() => again.hub.update('nope', { name: 'x' })).toThrow(RpcError);
  });

  it('keeps which notifications show for a computer, through a restart and pairing again', async () => {
    const b = await otherComputer();
    const first = thisComputer();
    b.answerNext(true);
    await first.hub.add(b.pairLink());
    const { id } = (await first.until((s) => s.computers[0]?.state === 'connected')).computers[0]!;
    expect(first.hub.status().computers[0]!.notify).toBe('all');

    first.hub.update(id, { notify: 'needs-you' });
    expect(first.hub.status().computers[0]).toMatchObject({ notify: 'needs-you', color: 'violet', renamed: false });
    first.hub.update(id, { notify: 'off' });
    // What agents here may do there (#419): Start until set, kept across a restart.
    expect(first.hub.status().computers[0]!.agents).toBe('start');
    first.hub.update(id, { agents: 'read' });
    first.hub.stop();

    const again = thisComputer(first.db, first.secret);
    await again.hub.start();
    await again.until((s) => s.computers[0]?.state === 'connected');
    expect(again.hub.status().computers[0]!.notify).toBe('off');
    expect(again.hub.status().computers[0]!.agents).toBe('read');
    b.answerNext(true);
    await again.hub.add(b.pairLink());
    await again.until((s) => s.pairing === null && s.computers[0]?.state === 'connected');
    expect(again.hub.status().computers[0]).toMatchObject({ id, notify: 'off' });
    again.hub.update(id, { notify: 'all' });
    expect(again.hub.status().computers[0]!.notify).toBe('all');
    // Which sessions show is the chip's filter, not a setting here: a computer has no such field.
    expect(again.hub.status().computers[0]).not.toHaveProperty('show');
  });

  it('remembers the sessions it started on a computer, through a restart, and forgets them with the computer', async () => {
    const b = await otherComputer();
    const first = thisComputer();
    b.answerNext(true);
    await first.hub.add(b.pairLink());
    const { id } = (await first.until((s) => s.computers[0]?.state === 'connected')).computers[0]!;
    expect(first.hub.status().computers[0]!.mineHere).toEqual([]);

    await first.hub.call(id, 'session.create', { projectId: 'fedcba9876543210', prompt: 'one' });
    await first.hub.call(id, 'session.create', { projectId: 'fedcba9876543210', prompt: 'two' });
    // One that failed there started nothing.
    await expect(first.hub.call(id, 'session.create', { projectId: '0123456789abcdef', prompt: 'hi' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(first.hub.status().computers[0]!.mineHere).toEqual(['started-1', 'started-2']);
    expect(first.statuses.at(-1)!.computers[0]!.mineHere).toEqual(['started-1', 'started-2']);
    first.hub.stop();

    const again = thisComputer(first.db, first.secret);
    await again.hub.start();
    expect(again.hub.status().computers[0]!.mineHere).toEqual(['started-1', 'started-2']);
    again.hub.update(id, { agents: 'message' });
    again.hub.forget(id);
    expect(new ComputerStore(first.db).mineOn(id)).toEqual([]);
    // What agents here could do there goes with it (#419): a new pairing starts from the default.
    expect(first.db.prepare('SELECT COUNT(*) AS n FROM agent_access WHERE peer_id = ?').get(id)).toEqual({ n: 0 });
  });

  it('lets no agent or companion here answer a card there, only a window', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    const { id } = (await a.until((s) => s.computers[0]?.state === 'connected')).computers[0]!;
    for (const method of ['session.respond', 'session.approvalText', 'companion.question'] as const) await expect(a.hub.callForAgent(id, method as never, { requestId: 'r1', decision: { behavior: 'allow' } })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(a.hub.callForAgent(id, 'sessions.list', {})).resolves.toBeDefined();
    await expect(a.hub.call(id, 'session.respond', { requestId: 'r1', decision: { behavior: 'allow' } })).resolves.toEqual({});
  });

  it('makes a session mine when this computer acts on it there: a message, an answer, a resume', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    const { id } = (await a.until((s) => s.computers[0]?.state === 'connected')).computers[0]!;
    // Its list has prompt r1 for s1: answering it names only the prompt.
    await a.hub.call(id, 'sessions.list', {});
    await a.hub.call(id, 'session.respond', { requestId: 'r1', decision: { behavior: 'allow' } });
    await a.hub.call(id, 'session.send', { sessionId: 'theirs-sent-to', text: 'hi' });
    await a.hub.call(id, 'limits.resume', { sessionId: 'resumed' });
    await a.hub.call(id, 'limits.arm', { sessionId: 'not-armed', armed: false });
    expect(a.hub.status().computers[0]!.mineHere).toEqual(['s1', 'theirs-sent-to', 'resumed']);
    // Acting on one again keeps it once, as the most recent.
    await a.hub.call(id, 'session.send', { sessionId: 's1', text: 'again' });
    expect(a.hub.status().computers[0]!.mineHere).toEqual(['theirs-sent-to', 'resumed', 's1']);
  });

  it('adds someone else’s session to mine by hand, and takes it out again', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    const { id } = (await a.until((s) => s.computers[0]?.state === 'connected')).computers[0]!;
    const told = a.statuses.length;
    a.hub.setMine(id, 'theirs', true);
    expect(a.hub.status().computers[0]!.mineHere).toEqual(['theirs']);
    expect(a.statuses.length).toBe(told + 1);
    // Adding it again changes nothing, so the windows don't hear of it.
    a.hub.setMine(id, 'theirs', true);
    expect(a.statuses.length).toBe(told + 1);
    a.hub.setMine(id, 'theirs', false);
    expect(a.hub.status().computers[0]!.mineHere).toEqual([]);
    expect(() => a.hub.setMine('unknown', 'theirs', true)).toThrow(/isn’t paired/);
    // The other computer hears of it each time, so its own row names this one.
    await vi.waitFor(() => expect(b.mine).toHaveLength(3));
    const name = b.devices.list()[0]!.name;
    expect(b.mine).toEqual([`${name} theirs true`, `${name} theirs true`, `${name} theirs false`]);
  });

  it('says which session a request makes mine', () => {
    const list = { prompts: [{ requestId: 'r1', sessionId: 's1' }] } as unknown as Parameters<typeof mineOf>[3];
    expect(mineOf('session.create', {}, { sessionId: 'new' }, undefined)).toBe('new');
    expect(mineOf('session.send', { sessionId: 's2' }, { queued: false }, undefined)).toBe('s2');
    expect(mineOf('companion.relay', { id: 'nova', sessionId: 'job' }, {}, undefined)).toBe('job');
    expect(mineOf('session.queue.sendNow', { sessionId: 's3', id: 'q' }, {}, undefined)).toBe('s3');
    expect(mineOf('limits.arm', { sessionId: 's4', armed: true }, {}, undefined)).toBe('s4');
    expect(mineOf('limits.arm', { sessionId: 's4', armed: false }, {}, undefined)).toBeNull();
    expect(mineOf('session.respond', { requestId: 'r1' }, {}, list)).toBe('s1');
    expect(mineOf('session.respond', { requestId: 'gone' }, {}, list)).toBeNull();
    // A pipeline: the run row a run from New session is, or the session it started from; a run's button; writing in a run row.
    const runs = { prompts: [], runs: [{ run: { id: 'run-row', parentSessionId: null } }, { run: { id: 'run-2', parentSessionId: 'p1' } }] } as unknown as Parameters<typeof mineOf>[3];
    expect(mineOf('pipelines.run', { pipelineId: 'x', projectId: 'p', task: 't' }, { state: { run: { id: 'run-new' } } }, undefined)).toBe('run-new');
    expect(mineOf('pipelines.run', { pipelineId: 'x', parentSessionId: 'p1' }, { state: { run: { id: 'run-3' } } }, undefined)).toBe('p1');
    expect(mineOf('runs.continue', { runId: 'run-row' }, {}, runs)).toBe('run-row');
    expect(mineOf('runs.stop', { runId: 'run-2' }, {}, runs)).toBe('p1');
    expect(mineOf('runs.write', { runId: 'run-row', text: 'hi' }, { sessionId: 'adopted' }, runs)).toBe('adopted');
    expect(mineOf('runs.pushPreview', { runId: 'run-row' }, {}, runs)).toBeNull();
    // Reading or marking isn't acting on it.
    expect(mineOf('transcript.get', { sessionId: 's5' }, {}, undefined)).toBeNull();
    expect(mineOf('session.markRead', { sessionId: 's5' }, {}, undefined)).toBeNull();
  });

  it('keeps only the newest sessions it started on a computer', () => {
    let now = 0;
    const store = new ComputerStore(tempDb(), () => ++now);
    for (let i = 1; i <= COMPUTER_STARTED_MAX + 5; i++) store.addMine('c1', `s${i}`);
    store.addMine('c2', 'other');
    const kept = store.mineOn('c1');
    expect(kept).toHaveLength(COMPUTER_STARTED_MAX);
    expect(kept[0]).toBe('s6');
    expect(kept.at(-1)).toBe(`s${COMPUTER_STARTED_MAX + 5}`);
    expect(store.mineOn('c2')).toEqual(['other']);
  });

  it('stops trying once the other computer revoked this one', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    const { computers } = await a.until((s) => s.computers[0]?.state === 'connected');
    const device = b.devices.list()[0]!;
    b.devices.revoke(device.id);
    b.server.disconnect(device.id);
    const status = await a.until((s) => s.computers[0]?.state === 'unpaired');
    expect(status.computers[0]!.message).toBe('Studio Mac no longer knows this computer. Pair it again.');
    // The socket went first, from the other side: a plain close, at info.
    expect(a.logs).toContainEqual(expect.stringMatching(/^info Other computers: Studio Mac: the connection closed \(\d+\) after \d+ s$/));
    a.hub.forget(computers[0]!.id);
    expect(a.hub.status().computers).toEqual([]);
  });

  it('stops trying, and says to pair again, once the other computer\'s Remote key changed', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    await a.until((s) => s.computers[0]?.state === 'connected');
    b.newKey();
    b.server.disconnect(b.devices.list()[0]!.id);
    const status = await a.until((s) => s.computers[0]?.state === 'unpaired');
    expect(status.computers[0]!.message).toBe('Studio Mac no longer knows this computer. Pair it again.');
  });

  it('replaces the earlier pairing when the computer at the same address is paired again with its new key', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    const first = await a.until((s) => s.computers[0]?.state === 'connected');
    const ended = vi.spyOn(PortForwards.prototype, 'end');
    cleanups.push(() => ended.mockRestore());
    b.newKey();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    const status = await a.until((s) => s.computers.length === 1 && s.computers[0]!.id !== first.computers[0]!.id && s.computers[0]!.state === 'connected');
    expect(status.computers[0]).toMatchObject({ address: b.address, state: 'connected' });
    // Its dev servers' ports here go with it.
    expect(ended).toHaveBeenCalledWith(first.computers[0]!.id);
  });

  it('drops Always allow for agents\' starts when the earlier pairing is replaced', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    const first = (await a.until((s) => s.computers[0]?.state === 'connected')).computers[0]!.id;
    a.hub.allowStarts(first, '/work/app', 'p-app', 'app');
    expect(a.hub.startAllowed(first, '/work/app', 'p-app')).toBe(true);
    b.newKey();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    await a.until((s) => s.computers.length === 1 && s.computers[0]!.id !== first);
    expect(a.db.prepare('SELECT COUNT(*) AS n FROM remote_start_allows').get()).toEqual({ n: 0 });
  });

  it('keeps a computer at another address when one is paired', async () => {
    const b = await otherComputer();
    const c = await otherComputer('Office Mac');
    const a = thisComputer();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    await a.until((s) => s.computers[0]?.state === 'connected');
    c.answerNext(true);
    await a.hub.add(c.pairLink());
    await a.until((s) => s.computers.length === 2 && s.computers.every((computer) => computer.state === 'connected'));
  });

  it('stops trying when an older Seshboard there refuses the handshake, rather than every minute', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    await a.until((s) => s.computers[0]?.state === 'connected');
    await a.hub.add(b.connectLink(await olderComputerRefusing()));
    await a.until((s) => s.computers[0]?.state === 'unpaired');
  });

  it('keeps what it last heard of a session there while the computer is away (a companion’s panel, #424)', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    const { computers } = await a.until((s) => s.computers[0]?.state === 'connected');
    const id = computers[0]!.id;
    expect(a.hub.lastSessionOf(id, 'x1')).toEqual({ computerName: 'Studio Mac', offline: false, session: null, asking: false });
    expect(a.hub.lastSessionOf('not-paired', 'x1')).toBeNull();
    const session = { id: 'x1', title: 'Windows smoke', projectId: '0123456789abcdef', projectName: 'app', branch: null, status: 'working', updatedAt: 5, unread: false, pinned: false, model: null, permissionMode: null, profile: null };
    const prompt = { requestId: 'r1', sessionId: 'x1', toolName: 'Bash', input: {}, title: null, description: null, alwaysLabel: null, createdAt: 1 };
    b.server.each((rpc) => rpc.emit('sessions.changed', { sessions: [session], prompts: [prompt] } as never));
    await a.until(() => a.events.length > 0);
    expect(a.hub.lastSessionOf(id, 'x1')).toMatchObject({ offline: false, asking: true, session: { title: 'Windows smoke', status: 'working', updatedAt: 5 } });
    b.server.stop();
    await a.until((s) => s.computers[0]?.state === 'offline');
    // Away: the state it last had, not nothing.
    expect(a.hub.lastSessionOf(id, 'x1')).toMatchObject({ offline: true, asking: true, session: { status: 'working' }, cantSend: 'offline' });
  });

  it('turns a session there unread here when the turn you sent from here ends, whatever that computer says', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    const { computers } = await a.until((s) => s.computers[0]?.state === 'connected');
    const id = computers[0]!.id;
    const session = (status: string) => ({ id: 'x1', title: 'Get PR', projectId: '0123456789abcdef', projectName: 'app', branch: null, status, updatedAt: 5, unread: false, pinned: false, model: null, permissionMode: null, profile: null });
    const lists = () => a.events.filter((e) => e.name === 'sessions.changed').map((e) => (e.payload as { sessions: Array<{ unread: boolean; status: string }> }).sessions[0]);
    b.server.each((rpc) => rpc.emit('sessions.changed', { sessions: [session('idle')], prompts: [] } as never));
    await a.until(() => lists().length === 1);
    await a.hub.call(id, 'session.send', { sessionId: 'x1', text: 'go on', mode: 'queue', images: [] });
    b.server.each((rpc) => rpc.emit('sessions.changed', { sessions: [session('working')], prompts: [] } as never));
    await a.until(() => lists().length === 2);
    // That computer says it is read (an older version, or read there): here it is unread, and Mark as read here reads it.
    b.server.each((rpc) => rpc.emit('sessions.changed', { sessions: [session('idle')], prompts: [] } as never));
    await a.until(() => lists().length === 3);
    expect(lists()[2]).toMatchObject({ unread: true, status: 'unread' });
    expect(a.hub.lastSessionOf(id, 'x1')?.session).toMatchObject({ unread: true });
    await a.hub.call(id, 'session.markRead', { sessionId: 'x1' });
    await a.until(() => lists().length === 4);
    expect(lists()[3]).toMatchObject({ unread: false, status: 'idle' });
  });

  it('says it can’t reach a computer that is off, and tries again later', async () => {
    const b = await otherComputer();
    const a = thisComputer();
    b.answerNext(true);
    await a.hub.add(b.pairLink());
    await a.until((s) => s.computers[0]?.state === 'connected');
    const before = Date.now();
    b.server.stop();
    const status = await a.until((s) => s.computers[0]?.state === 'offline' && s.computers[0].retryAt !== null);
    // When it was last there, for "Last seen 2h ago".
    expect(status.computers[0]!.lastSeen).toBeGreaterThanOrEqual(before);
    expect(status.computers[0]!.message).toMatch(/^(Lost the connection to Studio Mac\.|Nothing answers at Studio Mac’s address)/);
    await expect(a.hub.call(status.computers[0]!.id, 'sessions.list', {})).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });
});

describe('Whether a session there can take a message from here', () => {
  const connected = (features: string[] = [REMOTE_FEATURE_SEND_REOPENS]) => ({ kind: 'connected', name: 'mystic', version: '1', features }) as never;
  it('takes one in its list, and one in Done when that computer reopens it', () => {
    expect(cantSendThere(connected([]), { session: {} })).toBeNull();
    expect(cantSendThere(connected(), { session: null })).toBeNull();
    expect(cantSendThere(connected([]), null)).toBeNull();
  });
  it('says why not: away, not paired, too old to reopen it, or only to read', () => {
    expect(cantSendThere({ kind: 'connecting' } as never, { session: {} })).toBe('offline');
    expect(cantSendThere({ kind: 'offline' } as never, null)).toBe('offline');
    expect(cantSendThere({ kind: 'unpaired' } as never, { session: {} })).toBe('unpaired');
    expect(cantSendThere(connected([]), { session: null })).toBe('older');
    expect(cantSendThere(connected(), { session: { readOnly: { resumeCommand: 'codex resume' } } })).toBe('read-only');
  });
});

describe('Other computers’ wording', () => {
  it('says what to do', () => {
    expect(offlineMessage({ kind: 'http', status: 403 }, 'Studio Mac')).toBe('Studio Mac refused the connection. Update Seshboard there.');
    expect(offlineMessage({ kind: 'closed', code: CLOSE.version }, 'Studio Mac')).toMatch(/Update Seshboard on both computers/);
    expect(pairingMessage(new LinkError({ kind: 'closed', code: CLOSE.pairingClosed }))).toMatch(/^This link was used or has expired/);
    expect(pairingMessage(new RpcError('TIMEOUT', 'x'))).toBe('Nobody clicked Allow on the other computer in time.');
  });

  it('waits longer each time, up to a minute', () => {
    expect([0, 1, 2, 3, 4, 5, 50].map(retryDelay)).toEqual([1_000, 2_000, 5_000, 10_000, 30_000, 60_000, 60_000]);
  });
});

describe('the same address', () => {
  it('is the same origin, whatever the path, and only that', () => {
    expect(sameAddress('https://mac.example.com', 'https://mac.example.com/')).toBe(true);
    expect(sameAddress('https://mac.example.com', 'https://other.example.com')).toBe(false);
    expect(sameAddress('http://127.0.0.1:4000', 'http://127.0.0.1:4001')).toBe(false);
    expect(sameAddress('not a url', 'not a url')).toBe(true);
  });
});

describe('Always allow for agents\' starts on another computer', () => {
  function paired() {
    const db = tempDb();
    const computer = new ComputerStore(db).add({ name: 'mystic', enginePublicKey: generateKeyPair().publicKey, address: 'https://127.0.0.1:1', deviceId: 'd1' });
    const a = thisComputer(db);
    return { ...a, id: computer.id };
  }

  it('keeps it for a paired computer only, lists it in the status, and takes it back', () => {
    const { hub, id, statuses } = paired();
    hub.allowStarts('not-paired', '/work/app', 'p-app', 'app');
    expect(hub.startAllowed('not-paired', '/work/app', 'p-app')).toBe(false);
    expect(statuses).toHaveLength(0);
    hub.allowStarts(id, '/work/app', 'p-app', 'app');
    expect(hub.startAllowed(id, '/work/app', 'p-app')).toBe(true);
    expect(hub.startAllowed(id, '/work/app', 'p-other')).toBe(false);
    expect(hub.startAllowed(id, '/work/site', 'p-app')).toBe(false);
    expect(statuses.at(-1)!.computers[0]!.startsAllowed).toEqual([{ root: '/work/app', name: 'app' }]);
    hub.askStartsAgain(id, '/work/app');
    expect(hub.startAllowed(id, '/work/app', 'p-app')).toBe(false);
    expect(statuses.at(-1)!.computers[0]!.startsAllowed).toEqual([]);
    // The name comes from that computer: a long one is cut.
    hub.allowStarts(id, '/work/long', 'p-long', 'n'.repeat(300));
    expect(statuses.at(-1)!.computers[0]!.startsAllowed![0]!.name).toHaveLength(200);
  });

  it('holds only while the computer is still paired', () => {
    const { hub, id, db } = paired();
    hub.allowStarts(id, '/work/app', 'p-app', 'app');
    // A path that removes the pairing without Forget leaves the row, which then counts for nothing.
    db.prepare('DELETE FROM remote_computers WHERE id = ?').run(id);
    expect(hub.startAllowed(id, '/work/app', 'p-app')).toBe(false);
  });

  it('drops it when the computer is forgotten, and when the project is removed here', () => {
    const { hub, id, db } = paired();
    hub.allowStarts(id, '/work/app', 'p-app', 'app');
    hub.allowStarts(id, '/work/site', 'p-site', 'site');
    hub.forgetProject('/work/site');
    expect(hub.startAllowed(id, '/work/site', 'p-site')).toBe(false);
    expect(hub.startAllowed(id, '/work/app', 'p-app')).toBe(true);
    hub.forget(id);
    expect(hub.startAllowed(id, '/work/app', 'p-app')).toBe(false);
    expect(db.prepare('SELECT COUNT(*) AS n FROM remote_start_allows').get()).toEqual({ n: 0 });
  });

  it('keeps Always allow for approvals passed on apart from the one for starts', () => {
    const { hub, id, db, statuses } = paired();
    const kept = () => db.prepare('SELECT COUNT(*) AS n FROM remote_relay_allows').get();
    hub.allowRelays('not-paired', '/work/app', 'p-app', 'app');
    expect(kept()).toEqual({ n: 0 });
    hub.allowStarts(id, '/work/app', 'p-app', 'app');
    expect(hub.relayAllowed(id, '/work/app', 'p-app')).toBe(false);
    hub.allowRelays(id, '/work/app', 'p-app', 'app');
    expect(hub.relayAllowed(id, '/work/app', 'p-app')).toBe(true);
    expect(hub.relayAllowed(id, '/work/app', 'p-other')).toBe(false);
    expect(statuses.at(-1)!.computers[0]!.relaysAllowed).toEqual([{ root: '/work/app', name: 'app' }]);
    hub.askRelaysAgain(id, '/work/app');
    expect(hub.relayAllowed(id, '/work/app', 'p-app')).toBe(false);
    expect(hub.startAllowed(id, '/work/app', 'p-app')).toBe(true);
    // Removing the project, or forgetting the computer, drops both.
    hub.allowRelays(id, '/work/app', 'p-app', 'app');
    hub.forgetProject('/work/app');
    expect(statuses.at(-1)!.computers[0]).toMatchObject({ startsAllowed: [], relaysAllowed: [] });
    hub.allowRelays(id, '/work/app', 'p-app', 'n'.repeat(300));
    expect(statuses.at(-1)!.computers[0]!.relaysAllowed![0]!.name).toHaveLength(200);
    // With only this rule for it, the open Settings hears of it too.
    hub.forgetProject('/work/app');
    expect(statuses.at(-1)!.computers[0]!.relaysAllowed).toEqual([]);
    hub.allowRelays(id, '/work/app', 'p-app', 'app');
    hub.forget(id);
    expect(kept()).toEqual({ n: 0 });
    // A pairing that went without Forget leaves the row, which then counts for nothing.
    db.prepare("INSERT INTO remote_relay_allows (computer_id, project_root, remote_project_id, project_name, allowed_at) VALUES (?, '/work/app', 'p-app', 'app', 1)").run(id);
    expect(hub.relayAllowed(id, '/work/app', 'p-app')).toBe(false);
  });
});
