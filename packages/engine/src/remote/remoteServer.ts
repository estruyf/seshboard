import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { pipeline, type Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  DEFAULT_APP_ICON,
  encryptedStream,
  lineTransport,
  pairingCode,
  parseHello,
  remoteContract,
  remotePairContract,
  responderHandshake,
  RpcError,
  serveRpc,
  type FrameSocket,
  type Handlers,
  type KeyPair,
  type NoiseSession,
  type RemoteContract,
  type RpcServer,
  toBase64Url,
  REMOTE_DESKTOP_ORIGIN,
  REMOTE_FEATURE_ACCESS,
  REMOTE_FEATURE_CANVASES,
  REMOTE_FEATURE_STREAMS,
  REMOTE_FEATURE_SERVERS,
  REMOTE_FEATURE_TERMINALS,
  REMOTE_FEATURE_CHANGES_EDIT,
  REMOTE_FEATURE_FILES_BROWSE,
  REMOTE_FEATURE_GIT,
  REMOTE_FEATURE_AGENT_BROWSER,
  REMOTE_FEATURE_ATTACHMENTS,
  REMOTE_FEATURE_BRANCHES,
  REMOTE_FEATURE_WORKTREE_BASE,
  REMOTE_FEATURE_CLONE,
  REMOTE_FEATURE_COSTS,
  REMOTE_FEATURE_LIMITS,
  REMOTE_FEATURE_THEME,
  REMOTE_FEATURE_STARTED_BY,
  REMOTE_FEATURE_SET_MINE,
  REMOTE_FEATURE_FILES,
  REMOTE_FEATURE_PROJECT_FILES,
  REMOTE_FEATURE_PROJECT_ICONS,
  REMOTE_FEATURE_AUTOMATION,
  REMOTE_FEATURE_AGENTS,
  REMOTE_FEATURE_AGENT_MESSAGES,
  REMOTE_FEATURE_AGENT_LINKS,
  REMOTE_FEATURE_PAIR_BACK,
  REMOTE_FEATURE_AGENTS_PEER,
  REMOTE_FEATURE_PROVIDER_EFFORT,
  REMOTE_FEATURE_APPROVAL_CARDS,
  REMOTE_FEATURE_APPROVAL_CHOICES,
  REMOTE_FEATURE_ELICITATION_FORMS,
  REMOTE_FEATURE_COMMANDS,
  REMOTE_FEATURE_UPDATE,
  REMOTE_FEATURE_ARCHIVED,
  REMOTE_FEATURE_MARK_UNREAD,
  REMOTE_FEATURE_STOP_ON_DONE,
  REMOTE_FEATURE_PIPELINES,
  REMOTE_FEATURE_PUSH_AWAY,
  REMOTE_FEATURE_ORCHESTRATOR,
  REMOTE_FEATURE_COMPANIONS,
  REMOTE_FEATURE_COMPANION_RELAY,
  REMOTE_FEATURE_COMPANION_RELAY_ANYWHERE,
  REMOTE_FEATURE_COMPANION_RELAY_MODE,
  REMOTE_FEATURE_THREAD_RELAY,
  REMOTE_FEATURE_COMPANION_SEEN,
  REMOTE_FEATURE_COMPANION_CARDS,
  REMOTE_FEATURE_COMPANION_CARD_PARTS,
  REMOTE_FEATURE_COMPANION_PANEL,
  REMOTE_FEATURE_COMPANION_CHATS,
  REMOTE_FEATURE_AGENT_COMPANIONS,
  REMOTE_FEATURE_COMPANION_WORK,
  REMOTE_FEATURE_COMPANION_OWN_ANSWER,
  REMOTE_FEATURE_COMPANION_SIMPLE,
  REMOTE_FEATURE_COMPANION_THREADS,
  REMOTE_FEATURE_AGENT_RELAY,
  REMOTE_FEATURE_AGENT_READ_STARTED,
  REMOTE_FEATURE_PUSH_KEY,
  REMOTE_FEATURE_QUEUE_MOVE,
  REMOTE_FEATURE_QUEUE_SEND_NOW,
  REMOTE_FEATURE_SEND_ATTACHMENTS_ONLY,
  REMOTE_FEATURE_READ_DONE,
  REMOTE_FEATURE_SEND_REOPENS,
  REMOTE_FEATURE_USAGE_TOKENS,
  REMOTE_FEATURE_ACTIVITY,
} from '@seshboard/protocol';
import { ByteStream } from './byteStream.ts';
import { computerName } from './computerName.ts';
import type { DeviceKind, DeviceRecord, DeviceStore, RemoteDevice } from './devices.ts';
import type { Pairing } from './pairing.ts';
import { peerLine } from './peerLine.ts';

/** A paired phone connected now. */
export interface RemoteConnection {
  deviceId: string;
  name: string;
  since: number;
}

/** Where a socket came from: the address for the backoff, and the page and kind of device, for the log. */
interface Caller {
  address: string;
  origin: string;
  /** What pairs, from the origin and user agent: only a label in Settings › Remote, never what lets it in. */
  kind: DeviceKind;
  /** The address waits after refused attempts: only a paired device's reconnect gets in, and nothing is counted. */
  waiting: boolean;
}

/** Every remote request but `hello`, which the server answers; `device` is the phone that asks. */
/** `features` reads what this connection said it shows, when it is asked. */
export type RemoteHandlers = (device: RemoteDevice, features: () => ReadonlySet<string>) => Omit<Handlers<RemoteContract>, 'hello'>;

export interface RemoteServerOptions {
  /** The engine's identity key, the one in the QR code. */
  identity(): KeyPair;
  devices: DeviceStore;
  pairing: Pairing;
  handlers: RemoteHandlers;
  /**
   * What a paired computer with Full access gets on a `stream` socket (#551): the bytes `request` asks for, or an
   * `RpcError` it is told. `request` is what that computer sent, unchecked. Without it, `hello` offers no streams.
   * The Duplex's writable side ends when that computer ends its side, while its readable side may go on: a socket needs
   * `allowHalfOpen: true`. It must settle within `streamTimeoutMs`, or the stream is refused and what it gives later is destroyed.
   */
  onStream?(device: RemoteDevice, request: unknown): Promise<Duplex>;
  appVersion: string;
  /** What the phone calls this computer ("Elio's iMac"); asked once, at the first connection. */
  computerName?: () => string;
  /** The app icon colourway the phone shows (Settings › Appearance › App icon), for hello; Graphite without it. */
  appIcon?: () => string;
  /** This engine has companions (#424): hello lists `REMOTE_FEATURE_COMPANIONS`. */
  companions?: boolean;
  /**
   * The remote app's origins: a socket from a page anywhere else is refused. Browsers always send `Origin` on a
   * WebSocket and a page can't fake it, so another site open on the phone or this computer can't reach the engine.
   * Asked at each socket, so it can change while the server runs (the preview's app follows the update channel).
   */
  origins(): readonly string[];
  /** The engine's public address now, kept with each device that connects (to tell when a new one hasn't reached it). */
  address?: () => string | null;
  /** The tunnel is Cloudflare's, which sets `CF-Connecting-IP` itself (other tunnels pass it on from the client). */
  cloudflare?: () => boolean;
  log(level: 'info' | 'warn' | 'error', message: string): void;
  /** A phone connected or went away. */
  onConnections?(connections: RemoteConnection[]): void;
  /** What a device's events pass before they are sent (`appEvents`); null for one that gets them all. Asked once per connection. */
  filterEvents?(device: RemoteDevice): ((name: string, payload: unknown) => unknown) | null;
  /** A device pairs again with its key as something else (a companion's app, or no longer one): what it was ends first. */
  onReplaced?(deviceId: string): void;
  /** A device was paired, maybe one that was before (the same key). */
  onPaired?(deviceId: string): void;
  /** An address started or stopped waiting after refused attempts (`blocked()` changed). */
  onBlocked?(): void;
  /** How long a new socket may take to send its first frame (default 5 s). */
  helloTimeoutMs?: number;
  /** How long `onStream` may take to give a stream (default 15 s): the other computer waits for it, and it holds one of `MAX_STREAMS`. */
  streamTimeoutMs?: number;
  /** Failed handshakes per address (tests pass their own). */
  backoff?: Backoff;
}

/** The longest line a phone may send: a prompt at its longest, with room for the JSON around it. */
const MAX_LINE = 4 * 1024 * 1024;
/** One frame: a Noise message at its largest, and the 3 bytes of the hello frame's header. */
const MAX_FRAME = 65_535 + 3;
/** Streams one computer may have open: a page opens six connections per server, and hot reload keeps one. */
export const MAX_STREAMS = 64;
/** The longest first frame of a stream, which says what it is for. */
const MAX_STREAM_REQUEST = 4096;
/** What a companion's app is told this computer takes: what its chat shows (`appAccess.ts` decides what it may ask). */
const APP_FEATURES = [
  REMOTE_FEATURE_ATTACHMENTS,
  REMOTE_FEATURE_SEND_ATTACHMENTS_ONLY,
  REMOTE_FEATURE_QUEUE_SEND_NOW,
  REMOTE_FEATURE_QUEUE_MOVE,
  REMOTE_FEATURE_LIMITS,
  REMOTE_FEATURE_PUSH_KEY,
  REMOTE_FEATURE_PUSH_AWAY,
  REMOTE_FEATURE_FILES,
  REMOTE_FEATURE_APPROVAL_CARDS,
  REMOTE_FEATURE_APPROVAL_CHOICES,
  REMOTE_FEATURE_ELICITATION_FORMS,
  REMOTE_FEATURE_COMPANIONS,
  REMOTE_FEATURE_COMPANION_CARDS,
  REMOTE_FEATURE_COMPANION_CARD_PARTS,
  REMOTE_FEATURE_COMPANION_SEEN,
  REMOTE_FEATURE_COMPANION_OWN_ANSWER,
  REMOTE_FEATURE_COMPANION_SIMPLE,
  REMOTE_FEATURE_CANVASES,
];
/** What a computer without Full access is told. */
export const noFullAccess = (computer: string) => new RpcError('FORBIDDEN', `${computer} doesn't give this computer Full access`);
/** WebSocket close codes the remote app understands. */
export const CLOSE = { unknownDevice: 4403, pairingClosed: 4410, refused: 4400, tooMany: 4429, version: 4426 } as const;

/**
 * Failed handshakes per address: after three, each new attempt waits twice as long (up to five minutes), so nobody
 * can try keys or pairing secrets quickly. A paired device's reconnect gets in while its address waits.
 */
export class Backoff {
  /** `refused`: a socket was turned away during this wait already (the log says so once per wait). */
  private readonly failures = new Map<string, { count: number; until: number; refused: boolean }>();

  constructor(private readonly now: () => number = Date.now) {}

  allowed(address: string): boolean {
    const entry = this.failures.get(address);
    return !entry || this.now() >= entry.until;
  }

  /** Counts a failed handshake: how many failed in a row now, and how long the address waits (0: it may try at once). */
  failed(address: string): { count: number; wait: number } {
    const count = (this.failures.get(address)?.count ?? 0) + 1;
    const wait = count < 3 ? 0 : Math.min(1_000 * 2 ** (count - 3), 5 * 60_000);
    this.failures.set(address, { count, until: this.now() + wait, refused: false });
    return { count, wait };
  }

  /** True when the address is turned away for the first time in its current wait. */
  firstRefusal(address: string): boolean {
    const entry = this.failures.get(address);
    if (!entry || entry.refused) return false;
    entry.refused = true;
    return true;
  }

  /** Forgets the address's failures; returns how many there were. */
  succeeded(address: string): number {
    const count = this.failures.get(address)?.count ?? 0;
    this.failures.delete(address);
    return count;
  }

  /** The addresses waiting now, for Settings › Remote; `attempts` is how many failed in a row. */
  blocked(): Array<{ address: string; attempts: number; until: number }> {
    const now = this.now();
    return [...this.failures].filter(([, entry]) => entry.until > now).map(([address, entry]) => ({ address, attempts: entry.count, until: entry.until }));
  }

  /** Unblock in Settings › Remote: every address may try again at once, as after a restart. */
  clear(): void {
    this.failures.clear();
  }
}

/**
 * Remote's server: a WebSocket (`/ws`) on `127.0.0.1` only, which the tunnel forwards to; the remote app itself comes
 * from its own site. A socket must open with a Noise handshake (pair, connect or stream, see docs/remote-access.md) before
 * anything it sends is read: an unknown or revoked device is refused at once, and every frame after the handshake is
 * encrypted, so the tunnel carries nothing it can read or change.
 */
export class RemoteServer {
  private server: Server | null = null;
  private readonly sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME, perMessageDeflate: false });
  private readonly connections = new Map<WebSocket, RemoteConnection & { rpc: RpcServer<RemoteContract>; features: ReadonlySet<string> }>();
  private readonly pending = new Set<WebSocket>();
  /** The `stream` sockets, each with its device; not connections, so nothing counts or shows them as one. */
  private readonly streams = new Map<WebSocket, string>();
  /** When each device's refused stream was last logged, per reason: a view that retries doesn't fill the log. */
  private readonly refusalsLogged = new Map<string, number>();
  /** The page each socket came from, so `closeRefused` can tell which aren't let in any more. */
  private readonly origins = new WeakMap<WebSocket, string>();
  private readonly backoff: Backoff;
  private name: string | null = null;

  constructor(private readonly options: RemoteServerOptions) {
    this.backoff = options.backoff ?? new Backoff();
    options.devices.connected = (id) => [...this.connections.values()].some((connection) => connection.deviceId === id);
  }

  computerName(): string {
    return (this.name ??= this.options.computerName?.() ?? computerName());
  }

  /** Listens on `127.0.0.1:port` (0: any free port, for tests). Rejects with EADDRINUSE when the port is taken. */
  async start(port: number): Promise<{ port: number }> {
    this.stop();
    const server = createServer((request, response) => this.serve(request, response));
    server.on('upgrade', (request, socket, head) => this.upgrade(request, socket, head));
    server.on('clientError', (_error, socket) => socket.destroy());
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen({ port, host: '127.0.0.1', exclusive: true }, () => {
        server.off('error', reject);
        resolve();
      });
    });
    server.on('error', (error) => this.options.log('warn', `Remote server: ${error.message}`));
    this.server = server;
    return { port: (server.address() as { port: number }).port };
  }

  stop(): void {
    for (const socket of this.allSockets()) socket.terminate();
    this.pending.clear();
    this.streams.clear();
    this.refusalsLogged.clear();
    const had = this.list();
    for (const connection of this.connections.values()) connection.rpc.dispose();
    this.connections.clear();
    this.server?.close();
    this.server?.closeAllConnections();
    this.server = null;
    for (const { deviceId } of had) this.options.devices.touch(deviceId);
    if (had.length) this.connectionsChanged();
  }

  get listening(): boolean {
    return this.server !== null;
  }

  /** Phones connected now. */
  list(): RemoteConnection[] {
    return [...this.connections.values()].map(({ deviceId, name, since }) => ({ deviceId, name, since }));
  }

  private allSockets(): WebSocket[] {
    return [...this.connections.keys(), ...this.streams.keys(), ...this.pending];
  }

  /** Cuts off a device's streams: it lost Full access, or the connection they belong to. */
  closeStreams(deviceId: string): void {
    for (const [socket, id] of this.streams) if (id === deviceId) socket.terminate();
  }

  /** Closes every connection of a device (it was revoked). */
  disconnect(deviceId: string): void {
    this.closeStreams(deviceId);
    for (const [socket, connection] of this.connections) if (connection.deviceId === deviceId) socket.terminate();
  }

  /** Closes the sockets whose origin `origins` no longer lists: the phone reconnects and is refused. */
  closeRefused(): void {
    const allowed = this.options.origins();
    for (const socket of this.allSockets()) if (!allowed.includes(this.origins.get(socket) ?? '')) socket.terminate();
  }

  /** The addresses that wait after refused attempts now (Settings › Remote). */
  blocked(): Array<{ address: string; attempts: number; until: number }> {
    return this.backoff.blocked();
  }

  /** Unblock: every address may try again at once. */
  unblock(): void {
    if (this.backoff.blocked().length) this.options.log('info', 'Remote: unblocked every address (Settings › Remote)');
    this.backoff.clear();
  }

  /** How many phones are connected now: what is only for them isn't built while there are none. */
  connectionCount(): number {
    return this.connections.size;
  }

  /** Sends an event to every connected phone (the hub decides what each may see). `features` is what that connection said it shows (`hello`'s `client.features`); one from before shows none. */
  each(fn: (rpc: RpcServer<RemoteContract>, deviceId: string, features: ReadonlySet<string>) => void): void {
    for (const connection of this.connections.values()) fn(connection.rpc, connection.deviceId, connection.features);
  }

  /** Only the socket lives here: the app's page comes from its own site. */
  private serve(_request: IncomingMessage, response: ServerResponse): void {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
    response.end('Seshboard Remote: open the remote app on your phone.');
  }

  private upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    const address = clientAddress(request, this.options.cloudflare?.() ?? false);
    const origin = request.headers.origin ?? '';
    const path = decodePath(request.url ?? '');
    if (path !== '/ws' || !this.options.origins().includes(origin)) {
      this.options.log('warn', `Remote: refused a socket from ${address}: ${path !== '/ws' ? `path ${JSON.stringify(path ?? request.url)}` : `origin ${JSON.stringify(origin)} isn't the remote app's`}`);
      // Node leaves an upgraded socket without a listener: a caller that is gone already mustn't throw here.
      socket.on('error', () => {});
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    // An address that waits still gets its socket: a paired device behind it (a phone on the same Wi-Fi as something
    // that keeps failing) proves its key in its first message and gets in. Only that: see `accept` and `connect`.
    const waiting = !this.backoff.allowed(address);
    this.sockets.handleUpgrade(request, socket, head, (ws) => {
      this.origins.set(ws, origin);
      this.accept(ws, { address, origin, kind: deviceKind(origin, request.headers['user-agent']), waiting });
    });
  }

  /**
   * Counts a failed handshake from `from.address`, and logs why, and when the address has to wait now. While it waits
   * already, nothing is counted (as the 429 it used to get) and the log says so once per wait.
   */
  private refuse(from: Caller, why: string): void {
    if (from.waiting) {
      if (this.backoff.firstRefusal(from.address)) this.options.log('warn', `Remote: refused ${from.address} (a ${from.kind} at ${from.origin}): ${why}. It waits after refused attempts, so this one isn't counted; paired devices still get in (Unblock in Settings › Remote lets everyone in)`);
      return;
    }
    const { count, wait } = this.backoff.failed(from.address);
    this.options.log('warn', `Remote: refused ${from.address} (a ${from.kind} at ${from.origin}): ${why}`);
    if (wait === 0) return;
    this.options.log('warn', `Remote: ${from.address} waits ${Math.round(wait / 1000)} s before it may try again, after ${count} refused attempts in a row`);
    this.options.onBlocked?.();
  }

  /** A handshake from `address` worked: its failures are forgotten. */
  private succeeded(address: string): void {
    const count = this.backoff.succeeded(address);
    if (count === 0) return;
    this.options.log('info', `Remote: ${address} got in after ${count} refused ${count === 1 ? 'attempt' : 'attempts'}`);
    this.options.onBlocked?.();
  }

  private accept(ws: WebSocket, from: Caller): void {
    this.pending.add(ws);
    // A frame `ws` refuses (too large, malformed): it closes the socket itself, and an error nobody hears is thrown.
    ws.on('error', (error) => this.options.log('warn', `Remote: closed a socket from ${from.address}: ${error.message}`));
    const timeout = this.options.helloTimeoutMs ?? 5_000;
    const timer = setTimeout(() => {
      // Not counted: a slow network (or a computer too busy to answer) isn't someone guessing.
      this.options.log('info', `Remote: ${from.address} sent nothing within ${timeout / 1000} s; closed`);
      ws.terminate();
    }, timeout);
    ws.on('close', () => {
      clearTimeout(timer);
      this.pending.delete(ws);
    });
    ws.once('message', (data, binary) => {
      clearTimeout(timer);
      const hello = binary ? parseHello(toBytes(data)) : ({ ok: false, reason: 'not-remote' } as const);
      if (!hello.ok) {
        if (hello.reason === 'version') this.options.log('info', `Remote: refused ${from.address}: it speaks another version of the protocol`);
        else this.refuse(from, `its first frame isn't a Remote hello (${hello.reason})`);
        return ws.close(hello.reason === 'version' ? CLOSE.version : CLOSE.refused);
      }
      if (hello.mode === 'pair' && from.waiting) {
        // A pairing proves nothing until its secret is used up: it waits with its address (Unblock, or a few minutes).
        this.refuse(from, 'it wants to pair while its address waits');
        return ws.close(CLOSE.tooMany);
      }
      if (hello.mode === 'pair') this.pair(ws, from, hello.message1);
      else if (hello.mode === 'stream') this.stream(ws, from, hello.message1);
      else this.connect(ws, from, hello.message1);
    });
  }

  /** Answers the handshake of a device that says it is paired; null (and closed) when it isn't. It proves its key with its first frame: `proven`. */
  private identify(ws: WebSocket, from: Caller, mode: 'connect' | 'stream', message1: Uint8Array): { device: RemoteDevice; key: Uint8Array; session: NoiseSession } | null {
    const handshake = responderHandshake({ mode, staticKey: this.options.identity() });
    let key: Uint8Array;
    try {
      key = handshake.readMessage1(message1).remoteStatic;
    } catch (error) {
      // Made for another key than this computer's: a device paired before Remote's key changed (or not a Remote client
      // at all). "Pair again" (4403) stops it; the remote app and Seshboard on another computer retry anything else.
      this.refuse(from, `its handshake didn't decrypt (${(error as Error).message}): a device paired before this computer's Remote key changed has to pair again`);
      ws.close(CLOSE.unknownDevice);
      return null;
    }
    try {
      const device = this.options.devices.find(key);
      if (!device) {
        this.refuse(from, unknownKey(key, this.options.devices.lookup(key)));
        ws.close(CLOSE.unknownDevice);
        return null;
      }
      const { message, session } = handshake.writeMessage2();
      ws.send(message);
      return { device, key, session };
    } catch (error) {
      this.refuse(from, `its handshake didn't work (${(error as Error).message})`);
      ws.close(CLOSE.refused);
      return null;
    }
  }

  /** A first frame decrypted, so the device holds its key. False (and closed) when it was revoked between the handshake and now: Revoke only closes connections it can see, which this wasn't yet. */
  private proven(ws: WebSocket, from: Caller, device: RemoteDevice, key: Uint8Array): boolean {
    if (!this.options.devices.find(key)) {
      this.options.log('info', `Remote: closed ${device.name}: it was revoked during its handshake`);
      ws.close(CLOSE.unknownDevice);
      return false;
    }
    this.pending.delete(ws);
    return true;
  }

  /** A socket of raw bytes from a computer that is connected (#551). It says what they are for, and gets them or the reason why not. */
  private stream(ws: WebSocket, from: Caller, message1: Uint8Array): void {
    const caller = this.identify(ws, from, 'stream', message1);
    if (!caller) return;
    const { device, key, session } = caller;
    const timer = setTimeout(() => ws.terminate(), this.options.helloTimeoutMs ?? 5_000);
    ws.on('close', () => {
      clearTimeout(timer);
      this.streams.delete(ws);
    });
    const stream = new ByteStream(ws, session, {
      undecryptable: (reason) => this.refuse(from, `a frame from ${device.name} didn't decrypt (${reason})`),
      first: (request) => {
        clearTimeout(timer);
        if (!this.proven(ws, from, device, key)) return;
        // A stream is a use too: a computer whose connection stays up for weeks doesn't expire while it uses them.
        this.options.devices.touch(device.id, this.options.address?.() ?? null);
        this.streams.set(ws, device.id);
        let answered = false;
        const refuse = (error: unknown) => {
          if (answered) return;
          answered = true;
          clearTimeout(slow);
          if (!(error instanceof RpcError)) this.options.log('error', `Remote stream failed: ${error instanceof Error ? error.message : String(error)}`);
          const { code, message } = error instanceof RpcError ? error : new RpcError('INTERNAL', 'Something went wrong on that computer');
          const said = `${device.id} ${message}`;
          if (Date.now() - (this.refusalsLogged.get(said) ?? -Infinity) >= 60_000) {
            this.refusalsLogged.set(said, Date.now());
            this.options.log('info', `Remote: refused a stream from ${device.name}: ${message}`);
          }
          if (ws.readyState === ws.OPEN) stream.sendFirst({ error: { code, message } }, () => ws.close());
        };
        const slow = setTimeout(() => refuse(new RpcError('UNAVAILABLE', `${this.computerName()} took too long to open it`)), this.options.streamTimeoutMs ?? 15_000);
        slow.unref?.();
        ws.on('close', () => clearTimeout(slow));
        this.streamTarget(device, request).then((target) => {
          // Refused meanwhile (too slow), or cut off (revoked, or no Full access any more).
          if (answered || ws.readyState !== ws.OPEN) return void target.destroy();
          answered = true;
          clearTimeout(slow);
          stream.sendFirst({ ok: true });
          pipeline(stream, target, stream, () => {});
        }, refuse);
      },
    });
  }

  private async streamTarget(device: RemoteDevice, request: Uint8Array): Promise<Duplex> {
    if (!this.options.onStream) throw new RpcError('UNAVAILABLE', 'Update Seshboard on that computer first');
    // A stream lives as long as the connection it belongs to, which also says when that computer is gone.
    if (!this.list().some((c) => c.deviceId === device.id)) throw new RpcError('UNAVAILABLE', 'Not connected to this computer');
    if ([...this.streams.values()].filter((id) => id === device.id).length > MAX_STREAMS) throw new RpcError('UNAVAILABLE', 'Too many connections to that computer at once');
    let asked: unknown;
    try {
      if (request.length > MAX_STREAM_REQUEST) throw new Error('Too long');
      asked = JSON.parse(new TextDecoder().decode(request));
    } catch {
      throw new RpcError('INVALID_PARAMS', 'That computer could not read what the stream is for');
    }
    // A canvas's page is what any paired device may open (`canvases.open`, which said yes to this one). Anything else is a way in: Full access.
    const canvas = (asked as { kind?: unknown } | null)?.kind === 'canvas';
    if (canvas ? device.kind !== 'computer' : this.options.devices.access(device.id) !== 'full') throw noFullAccess(this.computerName());
    return this.options.onStream(device, asked);
  }

  private connect(ws: WebSocket, from: Caller, message1: Uint8Array): void {
    const { address } = from;
    const caller = this.identify(ws, from, 'connect', message1);
    if (!caller) return;
    const { device: known, key, session } = caller;
    const stream = encryptedStream(frameSocket(ws), session, {
      onError: (reason) => this.refuse(from, `a frame from ${known.name} didn't decrypt (${reason})`),
      // The phone holds the device key only once a frame from it decrypts: until then it is nobody.
      onFirstFrame: () => {
        if (!this.proven(ws, from, known, key)) return false;
        // While the address waits, its count stays: this device proved its own key, not the others' behind it.
        if (!from.waiting) this.succeeded(address);
        this.options.log('info', `Remote: ${known.name} connected from ${address}${from.waiting ? ', which waits after refused attempts' : ''}`);
        this.options.devices.touch(known.id, this.options.address?.() ?? null);
        // Connected again: streams of a connection that dropped without this side noticing.
        this.closeStreams(known.id);
        this.connections.set(ws, { deviceId: known.id, name: known.name, since: Date.now(), rpc, features: new Set() });
        this.connectionsChanged();
      },
    });
    const filterEvent = this.options.filterEvents?.(known);
    const transport = lineTransport(stream, { maxLineLength: MAX_LINE, onProtocolError: (reason) => this.options.log('warn', `Remote connection closed: ${reason}`) });
    const rpc = serveRpc(
      remoteContract,
      transport,
      {
        ...this.options.handlers(known, () => this.connections.get(ws)?.features ?? new Set()),
        hello: ({ client }) => {
          // What this client shows is remembered for as long as it is connected, per connection: `each` and the handlers read it.
          const connection = this.connections.get(ws);
          if (connection) connection.features = new Set(client.features ?? []);
          return { app: { version: this.options.appVersion }, device: { id: known.id, name: known.name }, computer: { name: this.computerName() }, ...(known.app ? { features: APP_FEATURES } : { features: [REMOTE_FEATURE_ACCESS, ...(this.options.onStream && known.kind === 'computer' ? [REMOTE_FEATURE_STREAMS, REMOTE_FEATURE_SERVERS, REMOTE_FEATURE_TERMINALS] : []), ...(known.kind === 'computer' ? [REMOTE_FEATURE_CHANGES_EDIT, REMOTE_FEATURE_FILES_BROWSE, REMOTE_FEATURE_GIT, REMOTE_FEATURE_AGENT_BROWSER, REMOTE_FEATURE_PROJECT_ICONS] : []), REMOTE_FEATURE_ATTACHMENTS, REMOTE_FEATURE_USAGE_TOKENS, REMOTE_FEATURE_ACTIVITY, REMOTE_FEATURE_BRANCHES, REMOTE_FEATURE_WORKTREE_BASE, REMOTE_FEATURE_MARK_UNREAD, REMOTE_FEATURE_STOP_ON_DONE, REMOTE_FEATURE_PUSH_KEY, REMOTE_FEATURE_PUSH_AWAY, REMOTE_FEATURE_CLONE, REMOTE_FEATURE_COSTS, REMOTE_FEATURE_LIMITS, REMOTE_FEATURE_PIPELINES, REMOTE_FEATURE_QUEUE_SEND_NOW, REMOTE_FEATURE_SEND_ATTACHMENTS_ONLY, REMOTE_FEATURE_THEME, REMOTE_FEATURE_STARTED_BY, REMOTE_FEATURE_SET_MINE, REMOTE_FEATURE_UPDATE, REMOTE_FEATURE_ARCHIVED, REMOTE_FEATURE_FILES, REMOTE_FEATURE_PROJECT_FILES, REMOTE_FEATURE_COMMANDS, REMOTE_FEATURE_QUEUE_MOVE, REMOTE_FEATURE_ORCHESTRATOR, REMOTE_FEATURE_AUTOMATION, REMOTE_FEATURE_AGENTS, REMOTE_FEATURE_AGENT_MESSAGES, REMOTE_FEATURE_AGENT_LINKS, REMOTE_FEATURE_PAIR_BACK, REMOTE_FEATURE_AGENTS_PEER, REMOTE_FEATURE_PROVIDER_EFFORT, REMOTE_FEATURE_APPROVAL_CHOICES, REMOTE_FEATURE_APPROVAL_CARDS, REMOTE_FEATURE_ELICITATION_FORMS, REMOTE_FEATURE_AGENT_READ_STARTED, REMOTE_FEATURE_AGENT_RELAY, REMOTE_FEATURE_SEND_REOPENS, REMOTE_FEATURE_READ_DONE, REMOTE_FEATURE_CANVASES, ...(this.options.companions && known.kind !== 'computer' ? [REMOTE_FEATURE_COMPANION_RELAY_ANYWHERE] : []), ...(this.options.companions ? [REMOTE_FEATURE_COMPANIONS, REMOTE_FEATURE_AGENT_COMPANIONS, REMOTE_FEATURE_COMPANION_RELAY, REMOTE_FEATURE_THREAD_RELAY, REMOTE_FEATURE_COMPANION_RELAY_MODE, REMOTE_FEATURE_COMPANION_SEEN, REMOTE_FEATURE_COMPANION_PANEL, REMOTE_FEATURE_COMPANION_CHATS, REMOTE_FEATURE_COMPANION_WORK, REMOTE_FEATURE_COMPANION_CARDS, REMOTE_FEATURE_COMPANION_CARD_PARTS, REMOTE_FEATURE_COMPANION_OWN_ANSWER, REMOTE_FEATURE_COMPANION_SIMPLE, REMOTE_FEATURE_COMPANION_THREADS] : [])] }), appIcon: this.options.appIcon?.() ?? DEFAULT_APP_ICON };
        },
      },
      { onUnexpectedError: (method, error) => this.options.log('error', `Remote ${method} failed: ${error instanceof Error ? error.message : String(error)}`), ...(filterEvent ? { filterEvent } : {}) },
    );
    ws.on('close', (code) => {
      rpc.dispose();
      const connection = this.connections.get(ws);
      if (!connection) return;
      this.connections.delete(ws);
      // Before anything reads the list: it was in use until now.
      this.options.devices.touch(connection.deviceId);
      if (!this.list().some((c) => c.deviceId === connection.deviceId)) this.closeStreams(connection.deviceId);
      this.options.log('info', `Remote: ${connection.name} disconnected (${code}) after ${Math.round((Date.now() - connection.since) / 1000)} s`);
      this.connectionsChanged();
    });
  }

  private pair(ws: WebSocket, from: Caller, message1: Uint8Array): void {
    const { address, kind } = from;
    const pairing = this.options.pairing;
    const psk = pairing.psk();
    if (!psk) {
      this.options.log('info', `Remote: refused a pairing from ${address}: Pair a device isn't open (or its two minutes ran out)`);
      return ws.close(CLOSE.pairingClosed);
    }
    const generation = pairing.generation;
    const handshake = responderHandshake({ mode: 'pair', staticKey: this.options.identity(), psk });
    let phoneKey: Uint8Array;
    let session: NoiseSession;
    const refuse = () => {
      pairing.failed();
      this.refuse(from, "the pairing secret didn't match (a link from another Pair a device?)");
      ws.close(CLOSE.refused);
    };
    try {
      phoneKey = handshake.readMessage1(message1).remoteStatic;
      const reply = handshake.writeMessage2();
      session = reply.session;
      ws.send(reply.message);
    } catch {
      return refuse();
    }
    // A pairing connection lives as long as the Mac waits for Allow, and a little more.
    const limit = setTimeout(() => ws.terminate(), 90_000);
    let claimed = false;
    const stream = encryptedStream(frameSocket(ws), session, {
      onError: () => !claimed && refuse(),
      onFirstFrame: () => {
        claimed = pairing.claim(generation);
        if (claimed) this.succeeded(address);
        else {
          this.options.log('info', `Remote: refused a pairing from ${address}: its link was used already`);
          ws.close(CLOSE.pairingClosed);
        }
        return claimed;
      },
    });
    let asked = false;
    const rpc = serveRpc(remotePairContract, lineTransport(stream, { maxLineLength: 4096 }), {
      'pair.request': async (request) => {
        // The device picks its name, and you read it on the card: no hidden characters.
        const name = peerLine(request.name).trim() || 'A device';
        if (!claimed || asked || pairing.generation !== generation) throw new RpcError('DENIED', 'Pairing is closed');
        asked = true;
        const app = pairing.app;
        const allowed = await pairing.ask(name, pairingCode(session.handshakeHash));
        if (!allowed) {
          this.options.log('info', `Remote: pairing ${name} was not allowed (denied, timed out or cancelled)`);
          throw new RpcError('DENIED', 'Pairing was not allowed on the computer');
        }
        const before = this.options.devices.find(phoneKey);
        if (before && (before.app?.companionId ?? null) !== (app?.companionId ?? null)) this.options.onReplaced?.(before.id);
        // A companion's app is a page on a phone or in a browser, never Seshboard on another computer.
        const device = this.options.devices.add(name, phoneKey, app && kind === 'computer' ? 'browser' : kind, app);
        this.options.log('info', app ? `Remote: paired ${name} as a companion's app` : `Remote: paired ${name}`);
        this.options.onPaired?.(device.id);
        return { deviceId: device.id };
      },
    });
    ws.on('close', () => {
      clearTimeout(limit);
      rpc.dispose();
      // A phone that goes away while the Mac asks: the question goes too.
      const waiting = pairing.state().request;
      if (asked && waiting) pairing.decide(waiting.id, false);
    });
  }

  private connectionsChanged(): void {
    this.options.onConnections?.(this.list());
  }
}

function frameSocket(ws: WebSocket): FrameSocket {
  return {
    send: (frame) => {
      if (ws.readyState === ws.OPEN) ws.send(frame);
    },
    onFrame(listener) {
      const handler = (data: unknown, binary: boolean) => {
        if (!binary) return ws.close(CLOSE.refused);
        listener(toBytes(data));
      };
      ws.on('message', handler);
      return () => ws.off('message', handler);
    },
    close: () => ws.close(),
  };
}

function toBytes(data: unknown): Uint8Array {
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data as Buffer[]));
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  const buffer = data as Buffer;
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}

/**
 * Why a key isn't let in, for the log: the start of the key, and the device it was when it was paired here. A
 * revoked one is often a second copy of the remote app on the same phone (Safari next to the Home Screen app).
 */
export function unknownKey(key: Uint8Array, known: DeviceRecord | null): string {
  const start = `${toBase64Url(key).slice(0, 10)}…`;
  if (!known) return `device key ${start} was never paired here`;
  const paired = new Date(known.createdAt).toISOString().slice(0, 10);
  return `device key ${start} is ${known.name} (a ${known.kind}, paired ${paired}), ${known.revokedAt === null ? 'not paired any more' : `revoked ${new Date(known.revokedAt).toISOString().slice(0, 16).replace('T', ' ')} UTC`}`;
}

/** What pairs, for its icon: Seshboard on another computer, a phone's browser, or a computer's browser. */
export function deviceKind(origin: string, userAgent: string | undefined): DeviceKind {
  if (origin === REMOTE_DESKTOP_ORIGIN) return 'computer';
  return /Mobi|iPhone|iPad|iPod|Android/i.test(userAgent ?? '') ? 'phone' : 'browser';
}

/** The path of a request, without its query, or null when it can't be read or climbs out (`..`). */
export function decodePath(url: string): string | null {
  try {
    const path = decodeURIComponent(new URL(url, 'http://x').pathname);
    if (path.includes('\0') || path.split(/[\\/]/).includes('..')) return null;
    return path;
  } catch {
    return null;
  }
}

/**
 * Who is asking, for the backoff. Behind a tunnel every socket comes from `127.0.0.1`, so the tunnel's own header
 * says: Cloudflare's `CF-Connecting-IP` behind a Cloudflare tunnel, else the last `X-Forwarded-For` entry (the one the tunnel added; the ones
 * before it are whatever the client sent).
 */
export function clientAddress(request: Pick<IncomingMessage, 'headers' | 'socket'>, cloudflare: boolean): string {
  const connecting = request.headers['cf-connecting-ip'];
  if (cloudflare && typeof connecting === 'string' && connecting) return connecting;
  const forwarded = request.headers['x-forwarded-for'];
  const last = (Array.isArray(forwarded) ? forwarded.join(',') : forwarded ?? '').split(',').map((a) => a.trim()).filter(Boolean).at(-1);
  return last ?? request.socket.remoteAddress ?? 'unknown';
}
