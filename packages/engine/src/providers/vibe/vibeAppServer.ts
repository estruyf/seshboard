import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { needsCmd, viaCmd } from '../../system/windowsCommand.ts';
import type { InitializeParams, Methods } from './vibeProtocol.ts';

/** Where `vibe-app-server` is, and its version (its `vibe`'s). */
export interface VibeBinary {
  path: string;
  version: string | null;
  /** What goes before anything else on its command line (tests run a fake script with `node`). */
  args?: string[];
}

export interface VibeAppServerOptions {
  /** Found again until found: installing Vibe works without restarting Seshboard. Null when it isn't installed. */
  binary: () => Promise<VibeBinary | null>;
  /** The environment `vibe-app-server` runs with, `VIBE_HOME` set to the profile's folder (unset for the default one). */
  env: () => Promise<Record<string, string | undefined>>;
  /** Stops the process after this long without a request (it is started again on the next one). */
  idleMs?: number;
  /** How long one request may take before it fails. */
  timeoutMs?: number;
  /** Seshboard's version, sent in `initialize`'s `clientInfo`. */
  clientVersion?: string;
  /** How long a stopped process gets to end before it is killed outright (tests shorten it). */
  killGraceMs?: number;
}

/**
 * One `vibe-app-server` for one profile, spoken to over JSON-RPC 2.0 on stdio (one JSON object per line). Started on
 * the first request, with `initialize` (`clientInfo.name: 'seshboard'`) and the `initialized` notification, and
 * stopped when idle. A crash fails the requests in flight and the next request starts it again.
 */
export interface VibeAppServer {
  request<M extends keyof Methods>(method: M, params: Methods[M]['params']): Promise<Methods[M]['result']>;
  /** The process's pid while it runs. */
  pid(): number | null;
  dispose(): Promise<void>;
}

/**
 * Why a request failed: Vibe isn't installed, it didn't answer in time, the process ended, Vibe answered with an
 * error (`rpcCode` is its JSON-RPC code), or the server was disposed.
 */
export class VibeServerError extends Error {
  constructor(
    message: string,
    readonly code: 'notInstalled' | 'timeout' | 'exited' | 'rpc' | 'disposed',
    readonly rpcCode?: number,
  ) {
    super(message);
    this.name = 'VibeServerError';
  }
}

const disposedError = () => new VibeServerError('Vibe app-server was disposed.', 'disposed');

const DEFAULT_IDLE_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 30_000;
/** How much of stderr is kept for the message when the process ends. */
const STDERR_TAIL = 4096;
/** How long a stopped process gets to end before it is killed outright. */
const KILL_GRACE_MS = 2000;
/** Timeouts in a row after which a process that still has requests waiting is taken as stuck. */
const STUCK_AFTER_TIMEOUTS = 2;

interface Pending {
  method: string;
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

interface Running {
  child: ChildProcessWithoutNullStreams;
  pending: Map<number, Pending>;
  stderr: string;
  exited: boolean;
  timeouts: number;
  killTimer: NodeJS.Timeout | null;
  done: Promise<void>;
}

const stripAnsi = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, '');

export function createVibeAppServer(options: VibeAppServerOptions): VibeAppServer {
  const idleMs = options.idleMs ?? DEFAULT_IDLE_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const killGraceMs = options.killGraceMs ?? KILL_GRACE_MS;
  let nextId = 1;
  let disposed = false;
  /** The process requests go to, once it answered `initialize`; null while none runs. */
  let ready: Promise<Running> | null = null;
  /** The newest process, from its spawn on: its exit is the one that clears `ready`. */
  let latest: Running | null = null;
  /** Requests waiting for the process or its answer: the idle timer only runs at zero. */
  let inFlight = 0;
  let idleTimer: NodeJS.Timeout | null = null;

  const clearIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
  };

  const scheduleIdle = () => {
    clearIdle();
    // Past setTimeout's limit (about 24 days) it would fire at once: that long means never.
    if (disposed || !latest || latest.pending.size > 0 || !(idleMs <= 0x7fffffff)) return;
    const running = latest;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (latest === running && running.pending.size === 0) stop(running);
    }, idleMs);
    idleTimer.unref();
  };

  /** Forgets the process (the next request starts another) and ends it. */
  const stop = (running: Running, reason?: () => Error) => {
    if (latest === running) {
      latest = null;
      ready = null;
    }
    // Stopped for being stuck: what still waits fails now, not when the process is gone (it may take the grace period).
    if (reason) failAll(running, reason);
    end(running);
  };

  /** Asks the process to end (Vibe ends when its stdin closes), and kills it if it hasn't after a grace period. */
  const end = (running: Running) => {
    if (running.exited || running.killTimer) return;
    try {
      running.child.stdin.end();
    } catch {}
    try {
      running.child.kill();
    } catch {}
    running.killTimer = setTimeout(() => {
      try {
        running.child.kill('SIGKILL');
      } catch {}
    }, killGraceMs);
    running.killTimer.unref();
  };

  const failAll = (running: Running, error: () => Error) => {
    for (const [id, entry] of running.pending) {
      clearTimeout(entry.timer);
      running.pending.delete(id);
      entry.reject(error());
    }
  };

  const write = (running: Running, message: object) => {
    if (running.exited) return;
    try {
      running.child.stdin.write(`${JSON.stringify(message)}\n`);
    } catch {}
  };

  const send = (running: Running, method: string, params: unknown): Promise<unknown> =>
    new Promise((resolve, reject) => {
      if (running.exited) {
        reject(exitError(running));
        return;
      }
      const id = nextId++;
      const timer = setTimeout(() => {
        running.pending.delete(id);
        reject(new VibeServerError(`Vibe didn't answer ${method} within ${Math.round(timeoutMs / 1000)}s.`, 'timeout'));
        // A process that answers nothing would make every later request wait out its timeout too: with nothing else
        // waiting, or after timeouts in a row with no word from it between, it is stopped and the next request starts
        // a fresh one.
        running.timeouts++;
        if (running.pending.size === 0 || running.timeouts >= STUCK_AFTER_TIMEOUTS) {
          stop(running, () => new VibeServerError('Vibe app-server stopped answering and was stopped.', 'exited'));
        }
      }, timeoutMs);
      running.pending.set(id, { method, resolve, reject, timer });
      write(running, { jsonrpc: '2.0', id, method, params });
    });

  const onMessage = (running: Running, line: string) => {
    let message: { id?: unknown; result?: unknown; error?: { code?: unknown; message?: unknown } };
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (!message || typeof message !== 'object') return;
    // Any word from it means it isn't stuck.
    running.timeouts = 0;
    if (typeof message.id !== 'number') return;
    const entry = running.pending.get(message.id);
    if (!entry) return;
    running.pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.error) {
      const text = typeof message.error.message === 'string' ? message.error.message : 'unknown error';
      entry.reject(new VibeServerError(`Vibe ${entry.method}: ${text}`, 'rpc', typeof message.error.code === 'number' ? message.error.code : undefined));
    } else {
      entry.resolve(message.result);
    }
  };

  const exitError = (running: Running) => {
    const tail = stripAnsi(running.stderr).trim().split('\n').slice(-3).join('\n');
    return new VibeServerError(`Vibe app-server stopped.${tail ? `\n${tail}` : ''}`, 'exited');
  };

  const launch = async (): Promise<Running> => {
    const binary = await options.binary();
    if (!binary) throw new VibeServerError("Vibe isn't installed.", 'notInstalled');
    const env = await options.env();
    if (disposed) throw disposedError();
    const args = [...(binary.args ?? [])];
    const command = process.platform === 'win32' && needsCmd(binary.path) ? { ...viaCmd(binary.path, args, env), verbatim: true } : { command: binary.path, args, verbatim: false };
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(command.command, command.args, { env: env as NodeJS.ProcessEnv, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, windowsVerbatimArguments: command.verbatim });
    } catch (error) {
      throw notStarted(error);
    }
    let markDone: () => void = () => {};
    const running: Running = {
      child,
      pending: new Map(),
      stderr: '',
      exited: false,
      timeouts: 0,
      killTimer: null,
      done: new Promise((resolve) => (markDone = resolve)),
    };
    latest = running;

    let spawnError: Error | null = null;
    child.on('error', (error) => {
      // ENOENT and EACCES arrive here, asynchronously; 'close' may not follow, so this ends the process's life too.
      spawnError = notStarted(error);
      finish();
    });
    const finish = () => {
      if (running.exited) return;
      running.exited = true;
      if (running.killTimer) clearTimeout(running.killTimer);
      if (latest === running) {
        latest = null;
        ready = null;
        clearIdle();
      }
      failAll(running, () => spawnError ?? (disposed ? disposedError() : exitError(running)));
      markDone();
    };
    child.on('close', finish);
    child.stdin.on('error', () => {});
    child.stdout.on('error', () => {});
    child.stderr.on('error', () => {});
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      running.stderr = (running.stderr + chunk).slice(-STDERR_TAIL);
    });
    child.stdout.setEncoding('utf8');
    // The start of a line that hasn't ended yet, in pieces: a long answer (a big session's history) comes in many
    // chunks, and only each new chunk is searched for its end.
    let partial: string[] = [];
    child.stdout.on('data', (chunk: string) => {
      let from = 0;
      let newline: number;
      while ((newline = chunk.indexOf('\n', from)) >= 0) {
        const piece = chunk.slice(from, newline);
        const line = (partial.length ? partial.join('') + piece : piece).trim();
        partial = [];
        from = newline + 1;
        if (!line) continue;
        try {
          onMessage(running, line);
        } catch {}
      }
      if (from < chunk.length) partial.push(chunk.slice(from));
    });

    try {
      const init: InitializeParams = { clientInfo: { name: 'seshboard', version: options.clientVersion ?? '0' } };
      await send(running, 'initialize', init);
      write(running, { jsonrpc: '2.0', method: 'initialized', params: {} });
    } catch (error) {
      // One that won't start properly is ended, so the next request starts afresh.
      stop(running);
      throw error;
    }
    return running;
  };

  const notStarted = (error: unknown) => {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === 'ENOENT') return new VibeServerError("Vibe isn't installed.", 'notInstalled');
    return new VibeServerError(`Couldn't start Vibe: ${error instanceof Error ? error.message : String(error)}`, 'exited');
  };

  const started = (): Promise<Running> => {
    if (disposed) return Promise.reject(disposedError());
    if (!ready) {
      const starting = launch().catch((error: unknown) => {
        if (ready === starting) ready = null;
        throw error;
      });
      ready = starting;
    }
    return ready;
  };

  return {
    async request(method, params) {
      inFlight++;
      clearIdle();
      try {
        const running = await started();
        // Disposed while the start's answer was on its way.
        if (disposed) throw disposedError();
        return (await send(running, method, params)) as never;
      } finally {
        inFlight--;
        scheduleIdle();
      }
    },
    pid() {
      return latest && !latest.exited ? (latest.child.pid ?? null) : null;
    },
    async dispose() {
      disposed = true;
      clearIdle();
      const starting = ready;
      ready = null;
      // A start still under way is waited for, so its process is ended too.
      const running = latest ?? (await starting?.catch(() => null)) ?? null;
      latest = null;
      if (!running || running.exited) return;
      failAll(running, () => disposedError());
      end(running);
      await running.done;
    },
  };
}
