import type { AppStateStore } from '../db/appState.ts';
import type { LogLevel } from '@seshboard/protocol';
import { userShell } from './shell.ts';
import { processEnv, resolveShellEnv, type ShellEnv } from './shellEnv.ts';

const PATH_KEY = 'shell.path';

/** How long to wait before each new try, after the login shell could not be read. */
const RETRY_DELAYS_MS = [1_000, 30_000, 120_000];
/** A retry holds nothing up, so it may take longer than the first read. */
const RETRY_TIMEOUT_MS = 30_000;

export interface ShellEnvironmentOptions {
  /** Waits before each retry; empty for none. */
  retryDelaysMs?: readonly number[];
  log?: (level: LogLevel, message: string) => void;
}

/**
 * The user's login-shell environment. Reading it takes ~0.5 s, so the PATH
 * from the previous launch is kept in the cache for things that only need to
 * find binaries (like `claude --version`). Only PATH is cached: shell
 * profiles often export secrets, and those must not be copied to disk.
 * Sessions always wait for the fresh, full environment.
 *
 * Right after the computer starts, the shell can be too slow to answer. Then the
 * PATH from the previous launch stands in (without it `gh` and the like are "not
 * installed"), and the shell is read again in the background.
 */
export class ShellEnvironment {
  private settled: ShellEnv | null = null;
  private readonly cachedPath: string | null;
  private current: Promise<ShellEnv>;
  private readonly retryDelaysMs: readonly number[];
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  /** The engine's own environment, taken at startup for the retries too (see `resolveShellEnv`). */
  private readonly base = processEnv();

  constructor(
    private readonly store: AppStateStore,
    private readonly resolve: (timeoutMs?: number, base?: Record<string, string>) => Promise<ShellEnv> = resolveShellEnv,
    private readonly options: ShellEnvironmentOptions = {},
  ) {
    const cached = store.get(PATH_KEY);
    this.cachedPath = typeof cached === 'string' && cached ? cached : null;
    this.retryDelaysMs = options.retryDelaysMs ?? RETRY_DELAYS_MS;
    this.current = resolve(undefined, this.base).then((env) => {
      if (env.resolved) return this.settle(env);
      this.retry(0);
      return (this.settled = this.cachedPath ? { ...env, env: { ...env.env, PATH: this.cachedPath } } : env);
    });
  }

  /** The environment once the shell was read, or what stands in for it. Read it again for each use: a retry can replace it. */
  get ready(): Promise<ShellEnv> {
    return this.current;
  }

  private settle(env: ShellEnv): ShellEnv {
    this.settled = env;
    const path = env.env.PATH;
    if (!this.closed && path && path !== this.cachedPath) this.store.set(PATH_KEY, path);
    return env;
  }

  private retry(attempt: number): void {
    const delay = this.retryDelaysMs[attempt];
    if (this.closed || delay === undefined) return;
    if (attempt === 0) this.options.log?.('warn', `Shell environment: the login shell did not answer, using ${this.cachedPath ? 'the PATH from last time' : "the app's own environment"} and trying again`);
    this.retryTimer = setTimeout(() => {
      void this.resolve(RETRY_TIMEOUT_MS, this.base).then((env) => {
        if (this.closed) return;
        if (!env.resolved) return this.retry(attempt + 1);
        this.current = Promise.resolve(this.settle(env));
        this.options.log?.('info', `Shell environment: read after ${attempt + 1} ${attempt === 0 ? 'retry' : 'retries'}`);
      });
    }, delay);
    this.retryTimer.unref();
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.retryTimer);
  }

  /** An environment good enough to find binaries, without waiting when a cached PATH exists. */
  async forLookup(): Promise<Record<string, string>> {
    if (this.settled) return this.settled.env;
    if (this.cachedPath) return { ...processEnv(), PATH: this.cachedPath };
    return (await this.ready).env;
  }

  /** What to show in diagnostics right now. */
  async describe(): Promise<{ shell: string; resolved: boolean; cached: boolean; durationMs: number }> {
    if (!this.settled && this.cachedPath) {
      return { shell: userShell(processEnv()).file, resolved: true, cached: true, durationMs: 0 };
    }
    const env = this.settled ?? (await this.ready);
    return { shell: env.shell, resolved: env.resolved, cached: false, durationMs: env.durationMs };
  }
}
