import { createServer, type Server, type Socket } from 'node:net';
import { pipeline, type Duplex } from 'node:stream';
import { keptPort, localPreviewUrl, RpcError, type ForwardedServer, type SessionServer } from '@seshboard/protocol';
import { connectLocal, portOf } from './sessionServers.ts';

export interface PortForwardsOptions {
  /** A session's servers on that computer. Rejects with that computer's reason. */
  list(computerId: string, sessionId: string): Promise<SessionServer[]>;
  /** A connection to one of them. */
  open(computerId: string, sessionId: string, port: number): Promise<Duplex>;
  log(level: 'info' | 'warn', message: string): void;
  /** That computer's name, for the log. */
  nameOf?(computerId: string): string;
  /** A port this computer needs itself (Remote's own, also while Remote is off): never opened for a server there. */
  ownPort?(): number | null;
  /** How often a forwarded session's servers are read again (default 5 s). */
  pollMs?: number;
  /** How long the ports stay open while that computer can't be reached (default a minute). */
  awayMs?: number;
  /** How long a server here gets to say it has a port (default `ANSWER_MS`). */
  answerMs?: number;
}

/** One server's port on this computer. */
export interface LocalPort {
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
  /** Lists asked for and the newest one applied: an older answer that comes in last doesn't close a newer server's port. */
  asked: number;
  applied: number;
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
    const asked = forward ? ++forward.asked : 0;
    // A port opens only for what the window shows: a local address, on the port it names, once.
    const servers = shown(await this.read(computerId, sessionId, forward));
    // Not when it went on under another id meanwhile (the old one has none any more), nor for an older list.
    if (forward?.sessionId === sessionId && asked > forward.applied) {
      forward.applied = asked;
      await this.match(forward, servers);
    }
    return servers.map((server) => {
      const local = forward?.ports.get(server.port)?.port ?? null;
      return { ...server, localUrl: local === null ? null : withPort(server.url, local) };
    });
  }

  /** Forwards every server of a session, now and as they come and go. */
  async forward(computerId: string, sessionId: string): Promise<ForwardedServer[]> {
    const key = keyOf(computerId, sessionId);
    if (this.forwards.has(key)) return this.servers(computerId, sessionId);
    const forward: Forward = { computerId, sessionId, ports: new Map(), heard: Date.now(), work: Promise.resolve(), polling: false, cut: false, asked: 0, applied: 0 };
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
    // The moved one keeps its ports: the tabs that follow it use them.
    const there = this.forwards.get(keyOf(computerId, to));
    if (there && there !== forward) this.drop(there);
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
    // One step that fails doesn't stop the ones after it.
    return (forward.work = forward.work.catch(() => {}).then(async () => {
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
          // A port for the system or a well-known service, one this computer needs, or one another forward has here: any other instead.
          const local = await openPort(keptPort(port) || port === this.options.ownPort?.() || this.holds(port) ? 0 : port, () => this.options.open(forward.computerId, forward.sessionId, port), this.options.answerMs ?? ANSWER_MS);
          // Ended while it opened.
          if (!this.active(forward)) return local.close();
          forward.ports.set(port, local);
          this.options.log('info', `Other computers: opened port ${local.port} here for port ${port} of session ${forward.sessionId} on ${this.options.nameOf?.(forward.computerId) ?? forward.computerId}`);
        } catch (error) {
          this.options.log('warn', `Other computers: couldn't open a port here for port ${port} there: ${(error as Error).message}`);
        }
      }
    }));
  }

  /** A port here that a forward listens on already. */
  private holds(port: number): boolean {
    for (const forward of this.forwards.values()) for (const local of forward.ports.values()) if (local.port === port) return true;
    return false;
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

/** The servers a window can open: a local address (as `localPreviewUrl` puts it) on the port it names, one per port. */
function shown(servers: readonly SessionServer[]): SessionServer[] {
  const ports = new Set<number>();
  return servers.flatMap((server) => {
    const url = localPreviewUrl(server.url);
    if (!url || portOf(url) !== server.port || ports.has(server.port)) return [];
    ports.add(server.port);
    return [{ ...server, url }];
  });
}

function withPort(url: string, port: number): string {
  const local = new URL(url);
  local.port = String(port);
  return local.href;
}

/**
 * A port on this computer whose connections go to `open`: `wanted` when it is free, so a page that calls its API by
 * port finds it, else any (`0` is any). On `127.0.0.1` and `::1` both, since `localhost` can be either.
 */
export async function openPort(wanted: number, open: () => Promise<Duplex>, answerMs: number = ANSWER_MS): Promise<LocalPort> {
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
  if (wanted && !(await answers(wanted, answerMs))) {
    try {
      return await listen(wanted);
    } catch {
      // Taken meanwhile, or a port only an administrator may open.
    }
  }
  // A free port of `127.0.0.1` can be taken on `::1`.
  return listen(0).catch(() => listen(0));
}

/** How long a server here gets to answer: on loopback it does at once, and Windows takes 2 seconds to say no. */
const ANSWER_MS = 500;

/** Whether a server here has `port`. A try that takes too long is called off, or it would reach the port this one opens next. */
const answers = (port: number, ms: number) =>
  connectLocal(port, 'http://localhost', AbortSignal.timeout(ms)).then(
    (socket) => (socket.destroy(), true),
    () => false,
  );

function listenOn(port: number, host: string, accept: (socket: Socket) => void): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer({ allowHalfOpen: true, noDelay: true }, accept);
    server.once('error', reject);
    server.listen({ port, host, exclusive: true }, () => {
      // Later errors (too many open files) mustn't land on a promise that settled.
      server.off('error', reject).on('error', () => {});
      resolve(server);
    });
  });
}
