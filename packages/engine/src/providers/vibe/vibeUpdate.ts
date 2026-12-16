import { accessSync, constants } from 'node:fs';
import { posix, win32 } from 'node:path';
import type { LogLevel, ProviderUpdateState } from '@seshboard/protocol';
import type { AppStateStore } from '../../db/appState.ts';
import type { ClaudeInstallInfo } from '../../system/claudeInstall.ts';
import { initialClaudeUpdateState, type FoundInstall } from '../../system/claudeUpdateState.ts';
import { ToolUpdater, type RunCommand } from '../../system/toolUpdater.ts';
import type { VibeBinary } from './vibeBinary.ts';

/** The name About and the toasts give it. */
export const VIBE_CLI = 'Mistral Vibe';

/** The newest `mistral-vibe` on PyPI, where `uv tool install mistral-vibe` installs from. */
const PYPI_URL = 'https://pypi.org/pypi/mistral-vibe/json';
const FETCH_TIMEOUT_MS = 15_000;

/** Where `uv` may be, in order: PATH first, then `~/.local/bin`, where `uv tool install` puts its scripts too. */
export function uvCandidates(env: Record<string, string | undefined>, home: string, platform: NodeJS.Platform = process.platform): string[] {
  const { delimiter, join } = platform === 'win32' ? win32 : posix;
  const exe = platform === 'win32' ? 'uv.exe' : 'uv';
  const dirs = (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean);
  return [...new Set([...dirs.map((dir) => join(dir, exe)), join(home, '.local', 'bin', exe)])];
}

const isExecutable = (path: string) => {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/**
 * How `vibe` was installed: `uv tool install mistral-vibe`, whatever the platform, so `uv tool upgrade mistral-vibe`
 * updates it. `uv` is found where `vibe` is (PATH, then `~/.local/bin`, which the engine's PATH may not have); when it
 * isn't there, only the command to type is known.
 */
export function detectVibeInstall(env: Record<string, string | undefined>, home: string, platform: NodeJS.Platform = process.platform): ClaudeInstallInfo {
  const uv = uvCandidates(env, home, platform).find(isExecutable) ?? null;
  return {
    method: 'native',
    cask: null,
    command: 'uv tool upgrade mistral-vibe',
    run: uv ? { file: uv, args: ['tool', 'upgrade', 'mistral-vibe'] } : null,
    ...(uv ? {} : { failureHint: 'uv wasn’t found on the PATH or in ~/.local/bin; add it and try again.' }),
  };
}

/** The newest version for an install (the demo and tests answer for it). */
export type VibeLatestVersion = (method: ClaudeInstallInfo['method']) => Promise<string>;

const getJson = async (url: string): Promise<unknown> => {
  const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
  return response.json();
};

/** PyPI's newest `mistral-vibe`. */
export const fetchVibeLatest: VibeLatestVersion = async () => {
  const version = ((await getJson(PYPI_URL)) as { info?: { version?: unknown } }).info?.version;
  if (typeof version !== 'string' || !version) throw new Error('PyPI didn’t say the latest mistral-vibe');
  return version;
};

export interface VibeUpdaterOptions {
  store: AppStateStore;
  /** The user's `vibe`, found again on each check (null: not installed). */
  binary: () => Promise<VibeBinary | null>;
  /** The user's home folder, where `~/.local/bin/uv` is looked for. */
  home: string;
  env: () => Promise<Record<string, string>>;
  ready: Promise<unknown>;
  onChange: (state: ProviderUpdateState) => void;
  log: (level: LogLevel, message: string) => void;
  /** Asks the network unless a test or the demo answers. */
  latest?: VibeLatestVersion;
  allowUpdate?: boolean;
  run?: RunCommand;
  now?: () => number;
}

/** Mistral Vibe's check: the newest `mistral-vibe` on PyPI, updated with `uv tool upgrade mistral-vibe`. */
export function vibeUpdater(options: VibeUpdaterOptions): ToolUpdater<ProviderUpdateState> {
  const find = async (): Promise<FoundInstall<string | null> | null> => {
    const found = await options.binary();
    if (!found) return null;
    return { path: found.path, version: found.version, info: detectVibeInstall(await options.env(), options.home), channel: null, override: false, quiet: false };
  };
  return new ToolUpdater<ProviderUpdateState>({
    store: options.store,
    name: VIBE_CLI,
    keys: { enabled: 'providerUpdate.vibe.enabled', dismissed: 'providerUpdate.vibe.dismissed' },
    initial: (o) => ({ ...initialClaudeUpdateState(o), provider: 'vibe', name: VIBE_CLI, channel: null }),
    find,
    latest: () => (options.latest ?? fetchVibeLatest)('native'),
    env: options.env,
    ready: options.ready,
    onChange: options.onChange,
    log: options.log,
    ...(options.allowUpdate !== undefined ? { allowUpdate: options.allowUpdate } : {}),
    ...(options.run ? { run: options.run } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
}
