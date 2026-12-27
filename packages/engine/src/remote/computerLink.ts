import { WebSocket } from 'ws';
import {
  createRpcClient,
  encryptedStream,
  engineSocketUrl,
  helloFrame,
  initiatorHandshake,
  lineTransport,
  pairingCode,
  pskFromSecret,
  REMOTE_FEATURE_APPROVAL_CARDS,
  REMOTE_FEATURE_APPROVAL_CHOICES,
  REMOTE_FEATURE_ELICITATION_FORMS,
  remoteContract,
  RpcError,
  COMPUTER_NAME_MAX,
  type FrameSocket,
  type HandshakeMode,
  type KeyPair,
  type NoiseSession,
  type RemoteContract,
  type RemoteLink,
  type RemotePairContract,
  type RpcClient,
} from '@seshboard/protocol';
import { CLOSE } from './remoteServer.ts';

/**
 * This app's side of Remote on another computer: what the remote app does in a phone's browser
 * (apps/remote/src/lib/connection.ts), from Node. The same handshakes, framing and contract; see
 * docs/remote-access.md, "Other computers".
 */

/** A socket to another computer's Remote, open: its frames, the first one (the handshake's answer), and its close code. */
export interface OpenSocket {
  frames: FrameSocket;
  first: Promise<Uint8Array>;
  closed: Promise<number>;
  close(): void;
  /** Why this side closed it, when it did (a frame that wasn't binary, no answer to pings); null otherwise. */
  problem?(): string | null;
}

/**
 * Why a socket didn't open or was refused: no answer in time, nothing listening, an HTTP status instead of a socket
 * (403: a Seshboard there from before it took other computers), or a close code from the other engine.
 */
export type LinkFailure = { kind: 'timeout' } | { kind: 'refused' } | { kind: 'http'; status: number } | { kind: 'closed'; code: number } | { kind: 'dropped' };

export class LinkError extends Error {
  /** `problem`: why this side closed the socket during the handshake (`OpenSocket.problem`), when it did. */
  constructor(
    readonly failure: LinkFailure,
    readonly problem: string | null = null,
  ) {
    super(failure.kind === 'closed' ? `Closed with ${failure.code}` : failure.kind === 'http' ? `HTTP ${failure.status}` : failure.kind);
  }
}

/** Opens a socket to an address from `engineAddress`. Tests pass their own. */
export type Dial = (address: string) => Promise<OpenSocket>;

/**
 * Dials with `ws`, sending `origin` (`REMOTE_DESKTOP_ORIGIN`). A ping every `pingMs` notices a computer that went to
 * sleep or a tunnel that dropped the socket without closing it, which otherwise take minutes to show; the pings also
 * keep tunnels from closing an idle socket.
 */
export function dialWebSocket(options: { origin: string; openTimeoutMs?: number; pingMs?: number }): Dial {
  const openTimeoutMs = options.openTimeoutMs ?? 15_000;
  const pingMs = options.pingMs ?? 20_000;
  return (address) =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(engineSocketUrl(address), { origin: options.origin, handshakeTimeout: openTimeoutMs, perMessageDeflate: false, maxPayload: 65_535 + 3 });
      const listeners = new Set<(frame: Uint8Array) => void>();
      let takeFirst: ((frame: Uint8Array) => void) | null = null;
      const first = new Promise<Uint8Array>((r) => (takeFirst = r));
      const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)));
      let problem: string | null = null;
      let settled = false;
      const fail = (failure: LinkFailure) => {
        if (settled) return;
        settled = true;
        reject(new LinkError(failure));
        ws.terminate();
      };
      ws.on('unexpected-response', (_request, response) => fail({ kind: 'http', status: response.statusCode ?? 0 }));
      ws.on('error', (error: NodeJS.ErrnoException) => {
        // Once open, `ws` closes the socket itself on a frame it refuses (over `maxPayload`, a bad opcode): keep why.
        if (settled) return void (problem ??= sentence(error.message));
        fail(/timed out/i.test(error.message) ? { kind: 'timeout' } : { kind: 'refused' });
      });
      ws.on('message', (data, binary) => {
        if (!binary) {
          problem ??= 'a frame was not binary';
          return ws.close();
        }
        const frame = toBytes(data);
        if (takeFirst) {
          const take = takeFirst;
          takeFirst = null;
          return take(frame);
        }
        for (const listener of listeners) listener(frame);
      });
      ws.on('open', () => {
        settled = true;
        let alive = true;
        ws.on('pong', () => (alive = true));
        const heartbeat = setInterval(() => {
          if (!alive) {
            // The first reason wins: a socket closing after a text frame stops answering pings too.
            problem ??= `no answer to a ping within ${pingMs / 1000} s`;
            return ws.terminate();
          }
          alive = false;
          ws.ping();
        }, pingMs);
        heartbeat.unref?.();
        ws.on('close', () => clearInterval(heartbeat));
        resolve({
          first,
          closed,
          close: () => ws.close(),
          problem: () => problem,
          frames: {
            send: (frame) => ws.readyState === WebSocket.OPEN && ws.send(frame),
            onFrame: (listener) => (listeners.add(listener), () => listeners.delete(listener)),
            close: () => ws.close(),
          },
        });
      });
    });
}

/** A reason as part of a log line: its first letter lowercased ("A message was not JSON" becomes "a message was not JSON"). */
const sentence = (reason: string): string => reason.charAt(0).toLowerCase() + reason.slice(1);

/**
 * Text from another computer (its name, an error it sent) on one line of this computer's log: control characters
 * become spaces, so it can't start a line of its own or send escape codes to a terminal, and it is cut at `max`.
 */
export function oneLine(text: string, max = 200): string {
  const flat = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ');
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function toBytes(data: unknown): Uint8Array {
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data as Buffer[]));
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  const buffer = data as Buffer;
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}

/**
 * Opens a socket and runs the handshake; rejects with a `closed` failure when the other engine refuses. A reconnect
 * refused before the answer (4400 from an older Seshboard there) or whose answer doesn't decrypt was made for another
 * key than the computer has now (its Remote key changed): that is "pair again" (4403), not a reason to retry forever,
 * which would also make its address wait there.
 */
async function handshake(dial: Dial, address: string, mode: HandshakeMode, device: KeyPair, enginePublicKey: Uint8Array, psk?: Uint8Array): Promise<OpenSocket & { session: NoiseSession }> {
  const socket = await dial(address);
  const noise = initiatorHandshake({ mode, staticKey: device, remoteStatic: enginePublicKey, ...(psk ? { psk } : {}) });
  socket.frames.send(helloFrame(mode, noise.writeMessage1()));
  const answer = await Promise.race([socket.first, socket.closed]);
  if (typeof answer === 'number') throw new LinkError({ kind: 'closed', code: mode === 'connect' && answer === CLOSE.refused ? CLOSE.unknownDevice : answer }, socket.problem?.() ?? null);
  try {
    return { ...socket, session: noise.readMessage2(answer).session };
  } catch {
    // The answer doesn't decrypt: not the computer whose key the link has (or not its pairing secret).
    socket.close();
    throw new LinkError({ kind: 'closed', code: mode === 'connect' ? CLOSE.unknownDevice : CLOSE.refused });
  }
}

/**
 * Pairs with the computer in a pair link: the handshake with its secret, then `pair.request` with this computer's
 * name, which waits for Allow there. `onCode` gets the 6 digits both computers show meanwhile. `signal` stops it.
 */
export async function pairComputer(options: {
  link: Extract<RemoteLink, { kind: 'pair' }>;
  device: KeyPair;
  name: string;
  dial: Dial;
  onCode(code: string): void;
  signal?: AbortSignal;
}): Promise<{ deviceId: string }> {
  const { link, device, signal } = options;
  const socket = await handshake(options.dial, link.address, 'pair', device, link.enginePublicKey, pskFromSecret(link.secret));
  const abort = () => socket.close();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  options.onCode(pairingCode(socket.session.handshakeHash));
  const client = createRpcClient<RemotePairContract>(lineTransport(encryptedStream(socket.frames, socket.session)), { timeoutMs: 75_000 });
  try {
    // The other side closing (Deny, its dialog closed, `signal`) ends the wait at once, rather than at the timeout.
    const closed = socket.closed.then((code) => Promise.reject(new LinkError({ kind: 'closed', code })));
    // It closes after an answer too: nobody waits for it then.
    closed.catch(() => {});
    return await Promise.race([client.call('pair.request', { name: options.name }), closed]);
  } finally {
    signal?.removeEventListener('abort', abort);
    client.dispose();
    socket.close();
  }
}

/** The client version this app says in `hello`, as the remote app does. */
const CLIENT_VERSION = '1';
/** What this app's windows show beyond what every client does: the other computer sends nothing they couldn't. */
const CLIENT_FEATURES = [REMOTE_FEATURE_APPROVAL_CHOICES, REMOTE_FEATURE_APPROVAL_CARDS, REMOTE_FEATURE_ELICITATION_FORMS];

export type LinkState =
  | { kind: 'connecting' }
  | { kind: 'connected'; name: string; version: string; features: string[] }
  /** `retryAt`: when it tries again by itself. */
  | { kind: 'offline'; failure: LinkFailure; retryAt: number }
  /** That computer no longer knows this one: it stops trying until it is paired again. */
  | { kind: 'unpaired' };

/** Waits before trying again: longer each time, up to a minute, and never giving up (the other computer may wake). */
export function retryDelay(attempt: number): number {
  return [1_000, 2_000, 5_000, 10_000, 30_000][attempt] ?? 60_000;
}

export interface ComputerLinkOptions {
  address: string;
  enginePublicKey: Uint8Array;
  device: KeyPair;
  dial: Dial;
  onState(state: LinkState): void;
  /** An event of the remote contract from the other computer. */
  onEvent(name: string, payload: unknown): void;
  /** Why a connection ended, in a line; the hub names the computer. Left out: nothing is logged (tests). */
  log?(level: 'info' | 'warn', message: string): void;
  /** How long a request (`hello` too) waits for its answer: 30 s; tests pass less. */
  callTimeoutMs?: number;
  now?: () => number;
}

/**
 * The connection to one paired computer: connects, says hello, and reconnects with backoff when it drops. A refused
 * device key ends it (`unpaired`). Requests go through `call` while it is connected.
 */
export class ComputerLink {
  private state: LinkState = { kind: 'connecting' };
  private client: RpcClient<RemoteContract> | null = null;
  private socket: OpenSocket | null = null;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  /** Bumped by each connect, so a connect that was overtaken (an address changed meanwhile) stands down. */
  private generation = 0;

  constructor(private options: ComputerLinkOptions) {}

  get current(): LinkState {
    return this.state;
  }

  start(): void {
    void this.connect();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.generation++;
    this.drop();
  }

  /** Tries again now, from the start of the backoff (Try again, a new address). */
  retryNow(): void {
    if (this.stopped || this.state.kind === 'connected' || this.state.kind === 'connecting') return;
    clearTimeout(this.timer);
    this.attempt = 0;
    void this.connect();
  }

  /** The computer is at a new address: connect there. */
  setAddress(address: string): void {
    this.options = { ...this.options, address };
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.attempt = 0;
    this.drop();
    void this.connect();
  }

  async call(method: string, params: unknown): Promise<unknown> {
    if (!this.client) throw new RpcError('UNAVAILABLE', 'Not connected to this computer');
    return (this.client as unknown as { call(method: string, params: unknown): Promise<unknown> }).call(method, params);
  }

  private set(state: LinkState): void {
    this.state = state;
    this.options.onState(state);
  }

  private drop(): void {
    this.client?.dispose();
    this.client = null;
    this.socket?.close();
    this.socket = null;
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    const generation = ++this.generation;
    const current = () => !this.stopped && generation === this.generation;
    this.set({ kind: 'connecting' });
    // This side closes without a word when the other sends what it can't read: say which, so a loop shows its cause.
    // Kept outside the `try`: a close before `hello` answers ends in the catch, after `hello` waited for its timeout.
    let socket: OpenSocket | null = null;
    let problem: string | null = null;
    let closedWith: number | null = null;
    try {
      const { address, enginePublicKey, device, dial } = this.options;
      const opened = await handshake(dial, address, 'connect', device, enginePublicKey);
      if (!current()) return opened.close();
      socket = opened;
      void opened.closed.then((code) => (closedWith = code));
      const client = createRpcClient<RemoteContract>(
        lineTransport(encryptedStream(opened.frames, opened.session, { onError: (reason) => (problem ??= sentence(reason)) }), { onProtocolError: (reason) => (problem ??= sentence(reason)) }),
        { timeoutMs: this.options.callTimeoutMs ?? 30_000 },
      );
      this.socket = opened;
      this.client = client;
      for (const name of Object.keys(remoteContract.events)) client.on(name as keyof RemoteContract['events'], (payload) => this.options.onEvent(name, payload));
      const hello = await client.call('hello', { client: { version: CLIENT_VERSION, features: CLIENT_FEATURES } });
      if (!current()) return;
      this.attempt = 0;
      // An older Seshboard there says no features.
      // Its name is its own word, kept and shown here: one line, at most the length a name may have.
      this.set({ kind: 'connected', name: oneLine(String(hello.computer.name ?? ''), COMPUTER_NAME_MAX).trim(), version: hello.app.version, features: hello.features ?? [] });
      const since = (this.options.now ?? Date.now)();
      const code = await opened.closed;
      if (!current()) return;
      const why = problem ?? opened.problem?.() ?? null;
      const after = Math.round(((this.options.now ?? Date.now)() - since) / 1000);
      this.options.log?.(why ? 'warn' : 'info', why ? `closed the connection after ${after} s: ${why}` : `the connection closed (${code}) after ${after} s`);
      this.drop();
      if (code === CLOSE.unknownDevice) return this.set({ kind: 'unpaired' });
      this.retry({ kind: 'dropped' });
    } catch (error) {
      if (!current()) return;
      // A refused or unreachable dial is the offline state's message. A handshake this side closed, and anything after
      // it (`hello`), is logged, with what this side or the other did to the socket first.
      if (error instanceof LinkError) {
        if (error.problem) this.options.log?.('warn', `closed the connection during the handshake: ${error.problem}`);
      } else {
        const message = error instanceof Error ? error.message : String(error);
        const why = problem ?? socket?.problem?.() ?? (closedWith !== null ? `it closed (${closedWith})` : null);
        this.options.log?.('warn', `the connection failed before it was ready: ${why ? `${why} (${message})` : message}`);
      }
      this.drop();
      const failure: LinkFailure = error instanceof LinkError ? error.failure : { kind: 'dropped' };
      if (failure.kind === 'closed' && failure.code === CLOSE.unknownDevice) return this.set({ kind: 'unpaired' });
      this.retry(failure);
    }
  }

  private retry(failure: LinkFailure): void {
    if (this.stopped) return;
    const wait = retryDelay(this.attempt++);
    this.set({ kind: 'offline', failure, retryAt: (this.options.now ?? Date.now)() + wait });
    this.timer = setTimeout(() => void this.connect(), wait);
    this.timer.unref?.();
  }
}
