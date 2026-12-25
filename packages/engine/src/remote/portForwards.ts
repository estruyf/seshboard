import { createServer, type Server, type Socket } from 'node:net';
import { pipeline, type Duplex } from 'node:stream';
import { localPreviewUrl, RpcError, type ForwardedServer, type SessionServer } from '@seshboard/protocol';
import { connectLocal } from './sessionServers.ts';

export interface PortForwardsOptions {
  /** A session's servers on that computer. Rejects with that computer's reason. */
  list(computerId: string, sessionId: string): Promise<SessionServer[]>;
  /** A connection to one of them. */
  open(computerId: string, sessionId: string, port: number): Promise<Duplex>;
  log(level: 'info' | 'warn', message: string): void;
  /** A port this computer needs itself (Remote's own, also while Remote is off): never opened for a server there. */
  ownPort?(): number | null;
  /** How often a forwarded session's servers are read again (default 5 s). */
  pollMs?: number;
  /** How long the ports stay open while that computer can't be reached (default a minute). */
  awayMs?: number;
}

/** One server's port on this computer. */
interface LocalPort {
  port: number;
  close(): void;
}

interface Forward {
  computerId: string;
  sessionId: string;
  /** By the port the server has there. */
  ports: Map<number, LocalPort>;
  /** When that computer last said which servers run. */
  heard: number;
  /** The change to `ports` going on, so the next one waits for it. */
  work: Promise<void>;
  /** Being read again: a slow connection doesn't pile them up. */
  polling: boolean;
  /** It runs more servers than `MAX_PORTS`, and the log said so. */
  cut: boolean;
}

/** The most ports one session gets here: that computer says which servers run, so a wrong or hostile list can't take them all. */
export const MAX_PORTS = 32;

/** That computer said no for good: the session left its list, or this computer lost Full access or its pairing. */
const ENDED = new Set(['NOT_FOUND', 'FORBIDDEN']);

/**
 * The dev servers of sessions on other computers, on this one's `localhost` (#551). Forwarding a session opens a port
 * for each server it runs, also those it starts later, since a page often calls an API on another port. A port closes
 * with its server; the session's forwarding ends when that computer says so.
 */
export class PortForwards {
  private readonly forwards = new Map<string, Forward>();
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly options: PortForwardsOptions) {}

  /** A session's servers, with where each one is on this computer when they are forwarded. */
  async servers(computerId: string, sessionId: string): Promise<ForwardedServer[]> {
    const forward = this.forwards.get(keyOf(computerId, sessionId));
    const servers = await this.read(computerId, sessionId, forward);
    // Not when it went on under another id meanwhile: the old one has none any more.
    if (forward?.sessionId === sessionId) await this.match(forward, servers);
    return servers.flatMap((server) => {
      const local = forward?.ports.get(server.port)?.port ?? null;
      const url = localPreviewUrl(server.url);
      return url ? [{ ...server, url, localUrl: local === null ? null : withPort(url, local) }] : [];
    });
  }

  /** Forwards every server of a session, now and as they come and go. */
  async forward(computerId: string, sessionId: string): Promise<ForwardedServer[]> {
    const key = keyOf(computerId, sessionId);
    if (this.forwards.has(key)) return this.servers(computerId, sessionId);
    const forward: Forward = { computerId, sessionId, ports: new Map(), heard: Date.now(), work: Promise.resolve(), polling: false, cut: false };
    this.forwards.set(key, forward);
    this.timer ??= setInterval(() => this.poll(), this.options.pollMs ?? 5_000);
    this.timer.unref?.();
    try {
      return await this.servers(computerId, sessionId);
    } catch (error) {
      // It never started: the window says why, and nothing goes on asking.
      this.drop(forward);
      throw error;
    }
  }

  /** Ends one session's forwarding, for a port you need yourself. A link to a server of it starts it again. */
  unforward(computerId: string, sessionId: string): void {
    const forward = this.forwards.get(keyOf(computerId, sessionId));
    if (forward) this.drop(forward);
  }

  /** A session there went on under another id (/clear), and its servers with it: the ports stay open. */
  move(computerId: string, from: string, to: string): void {
    const forward = this.forwards.get(keyOf(computerId, from));
    if (!forward) return;
    if (this.forwards.has(keyOf(computerId, to))) return this.drop(forward);
    this.forwards.delete(keyOf(computerId, from));
    forward.sessionId = to;
    this.forwards.set(keyOf(computerId, to), forward);
  }

  /** Ends the forwarding of a computer's sessions: it was removed here, or took Full access back. */
  end(computerId: string): void {
    for (const forward of [...this.forwards.values()]) if (forward.computerId === computerId) this.drop(forward);
  }

  stop(): void {
    for (const forward of [...this.forwards.values()]) this.drop(forward);
  }

  private poll(): void {
    for (const forward of this.forwards.values()) {
      if (forward.polling) continue;
      forward.polling = true;
      void this.servers(forward.computerId, forward.sessionId)
        .catch(() => {})
        .finally(() => (forward.polling = false));
    }
  }

  /** Asks that computer. A forwarded session ends when it says no, and loses its ports when it stays away. */
  private async read(computerId: string, sessionId: string, forward: Forward | undefined): Promise<SessionServer[]> {
    try {
      const servers = await this.options.list(computerId, sessionId);
      if (forward) forward.heard = Date.now();
      return servers;
    } catch (error) {
      if (forward?.sessionId !== sessionId) throw error;
      if (error instanceof RpcError && ENDED.has(error.code)) this.drop(forward);
      else if (Date.now() - forward.heard >= (this.options.awayMs ?? 60_000)) await this.match(forward, []);
      throw error;
    }
  }

  /** Opens and closes ports until they are `servers`. */
  private match(forward: Forward, servers: readonly SessionServer[]): Promise<void> {
    return (forward.work = forward.work.then(async () => {
      for (const [port, local] of forward.ports) {
        if (servers.some((s) => s.port === port)) continue;
        forward.ports.delete(port);
        local.close();
      }
      for (const { port } of servers) {
        if (forward.ports.has(port) || !this.active(forward)) continue;
        if (forward.ports.size >= MAX_PORTS) {
          if (!forward.cut) this.options.log('warn', `Other computers: a session there says it runs ${servers.length} servers. Only ${MAX_PORTS} are opened here`);
          forward.cut = true;
          break;
        }
        try {
          // A port for the system, or one this computer needs: any other instead.
          const local = await openPort(port < 1024 || port === this.options.ownPort?.() ? 0 : port, () => this.options.open(forward.computerId, forward.sessionId, port));
          // Ended while it opened.
          if (!this.active(forward)) return local.close();
          forward.ports.set(port, local);
        } catch (error) {
          this.options.log('warn', `Other computers: couldn't open a port here for port ${port} there: ${(error as Error).message}`);
        }
      }
    }));
  }

  private active(forward: Forward): boolean {
    return this.forwards.get(keyOf(forward.computerId, forward.sessionId)) === forward;
  }

  private drop(forward: Forward): void {
    if (!this.active(forward)) return;
    this.forwards.delete(keyOf(forward.computerId, forward.sessionId));
    for (const local of forward.ports.values()) local.close();
    forward.ports.clear();
    if (this.forwards.size) return;
    clearInterval(this.timer);
    this.timer = undefined;
  }
}

const keyOf = (computerId: string, sessionId: string) => `${computerId}\n${sessionId}`;

function withPort(url: string, port: number): string {
  const local = new URL(url);
  local.port = String(port);
  return local.href;
}

/**
 * A port on this computer whose connections go to `open`: `wanted` when it is free, so a page that calls its API by
 * port finds it, else any (`0` is any). On `127.0.0.1` and `::1` both, since `localhost` can be either.
 */
async function openPort(wanted: number, open: () => Promise<Duplex>): Promise<LocalPort> {
  const sockets = new Set<Socket>();
  const accept = (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    // Before the pipeline has it: a browser that gives up mustn't take the engine down.
    socket.on('error', () => {});
    open().then(
      (stream) => (socket.destroyed ? void stream.destroy() : pipeline(socket, stream, socket, () => {})),
      () => socket.destroy(),
    );
  };
  const listening = (port: number, servers: Server[]): LocalPort => ({
    port,
    close() {
      for (const server of servers) server.close();
      for (const socket of sockets) socket.destroy();
    },
  });
  const listen = async (port: number): Promise<LocalPort> => {
    const four = await listenOn(port, '127.0.0.1', accept);
    const chosen = (four.address() as { port: number }).port;
    try {
      return listening(chosen, [four, await listenOn(chosen, '::1', accept)]);
    } catch (error) {
      // A computer without IPv6 has only the one.
      if (['EADDRNOTAVAIL', 'EAFNOSUPPORT'].includes((error as NodeJS.ErrnoException).code ?? '')) return listening(chosen, [four]);
      four.close();
      throw error;
    }
  };
  // Asked first: a server on every address (`0.0.0.0`) doesn't stop a second one on `127.0.0.1` on a Mac, which would hide it.
  if (wanted && !(await answers(wanted))) {
    try {
      return await listen(wanted);
    } catch {
      // Taken meanwhile, or a port only an administrator may open.
    }
  }
  // A free port of `127.0.0.1` can be taken on `::1`.
  return listen(0).catch(() => listen(0));
}

const answers = (port: number) =>
  connectLocal(port, 'http://localhost').then(
    (socket) => (socket.destroy(), true),
    () => false,
  );

function listenOn(port: number, host: string, accept: (socket: Socket) => void): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer({ allowHalfOpen: true, noDelay: true }, accept);
    server.once('error', reject);
    server.listen({ port, host, exclusive: true }, () => resolve(server));
  });
}
