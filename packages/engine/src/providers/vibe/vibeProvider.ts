import { statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { LogLevel } from '@seshboard/protocol';
import type { DriverStatus, ProviderAdapter, ProviderFiles } from '../provider.ts';
import { createVibeAppServer, VibeServerError, type VibeAppServer, type VibeAppServerOptions } from './vibeAppServer.ts';
import { findVibe, type VibeBinary } from './vibeBinary.ts';
import { vibeSessionFiles, vibeSessionsDir } from './vibeFiles.ts';
import { vibeSessionSource } from './vibeSource.ts';

/** Continues a session in Vibe's own CLI. */
export const VIBE_RESUME = 'vibe --resume {sessionId}';

/** Installs Vibe (Mistral's own instructions). */
export const VIBE_INSTALL = 'uv tool install mistral-vibe';

/** Vibe's data folder: `$VIBE_HOME`, else `~/.vibe`. */
export function vibeHome(env: Record<string, string | undefined>, home: string): string {
  return env.VIBE_HOME || join(home, '.vibe');
}

const INSTALL = 'Install Mistral Vibe to see its sessions here (`uv tool install mistral-vibe`).';
const NO_APP_SERVER = 'Vibe is installed, but its `vibe-app-server` is missing, so its sessions cannot be read here.';

/** Signed in with Mistral, or sign in with `vibe --setup`; Seshboard never sees the key. */
const SIGN_IN = 'Not signed in to Mistral Vibe. Use Sign in on this profile (it runs `vibe --setup`); Seshboard uses that login.';

export interface VibeProviderOptions {
  /** The Vibe profile this is (Settings › Profiles). */
  profileId: string;
  /** The profile's `VIBE_HOME`: its sessions and its login. */
  vibeHome: string;
  /** The user's home folder, where `uv tool install` puts the CLI. */
  userHome: string;
  /** The login shell's environment, for finding and running `vibe`. Without it, the process's own. */
  shellEnv?: () => Promise<Record<string, string | undefined>>;
  /** The environment the profile's folder counts as the default in (the engine's `process.env`). */
  env?: Record<string, string | undefined>;
  /** Where `vibe` is (tests and the demo); found on PATH and in `~/.local/bin` otherwise. */
  binary?: () => Promise<VibeBinary | null>;
  /** A fake `vibe-app-server` (tests and the demo). */
  createAppServer?: (options: VibeAppServerOptions) => VibeAppServer;
  log?: (level: LogLevel, message: string) => void;
}

/**
 * What `setup/status` says, as Settings › Profiles shows it. It tells whether there is a key and where it lives (the
 * system's keyring, for one), never the key itself. Reading sessions needs no sign in.
 */
export function vibeAccountStatus(binary: VibeBinary, status: { hasApiKey?: unknown; activeCredentialSource?: unknown }): DriverStatus {
  const source = typeof status.activeCredentialSource === 'string' && status.activeCredentialSource ? status.activeCredentialSource : null;
  const signedIn = status.hasApiKey === true || source !== null;
  return { binary: binary.path, version: binary.version, signedIn, account: source, login: null, problem: signedIn ? null : SIGN_IN };
}

/** The journal files as they are now: each one's path, size and time. An unchanged answer means an unchanged list. */
function journalChanges(files: ProviderFiles): string {
  const parts: string[] = [];
  for (const path of [...files.files().values()].sort()) {
    const stat = statSync(path, { throwIfNoEntry: false });
    parts.push(`${path}\0${stat?.size ?? -1}\0${stat?.mtimeMs ?? -1}`);
  }
  return parts.join('\n');
}

/**
 * One Mistral Vibe profile: its sessions listed and read through one `vibe-app-server` (`vibeSource.ts`), started
 * with the profile's own `VIBE_HOME` (unset for the default folder) on the first request and stopped when idle, and
 * its journal files (`logs/session/unified/<id>/journal/`) watched for changes. Read-only: Vibe's sessions are listed
 * and read, and continued in its own CLI with `vibe --resume <id>`.
 */
export function vibeProvider({ profileId, vibeHome: home, userHome, shellEnv = async () => process.env, env = process.env, binary, createAppServer: create = createVibeAppServer, log = () => {} }: VibeProviderOptions): ProviderAdapter {
  const lookup = binary ?? (async () => findVibe(await shellEnv(), userHome));
  // Kept once found (`vibe --version` is a process of its own), and looked up again when it isn't there any more:
  // until found, each time, so installing Vibe works without restarting Seshboard.
  let found: VibeBinary | null = null;
  const findBinary = async () => (found ??= await lookup());
  // The profile's folder is Vibe's own default (`~/.vibe`, or wherever the user's `VIBE_HOME` points): leave the
  // variable unset, so the CLI and the app-server find it themselves.
  const isDefaultHome = (e: Record<string, string | undefined>) => resolve(home) === resolve(vibeHome(e, userHome));
  const own = isDefaultHome(env);
  const homeEnv: Record<string, string> | undefined = own ? undefined : { VIBE_HOME: home };
  const folder = vibeSessionsDir(home);
  // Made on the first request: a profile whose sessions are never read starts nothing.
  let made: VibeAppServer | undefined;
  let disposed = false;
  const serverOptions: VibeAppServerOptions = {
    binary: async () => {
      const vibe = await findBinary();
      return vibe?.appServer ? { path: vibe.appServer, version: vibe.version } : null;
    },
    env: async () => {
      const shell = await shellEnv();
      return { ...shell, ...(isDefaultHome(shell) ? {} : { VIBE_HOME: home }) };
    },
  };
  const real = () => (made ??= create(serverOptions));
  const server: VibeAppServer = {
    async request(method, params) {
      // Gone with its profile (or the app quits): nothing starts a server again that nobody would stop.
      if (disposed) throw new VibeServerError('Vibe app-server was disposed.', 'disposed');
      try {
        return await real().request(method, params);
      } catch (error) {
        if (error instanceof VibeServerError && error.code === 'notInstalled') found = null;
        throw error;
      }
    },
    pid: () => (disposed ? null : (made?.pid() ?? null)),
    dispose: async () => {
      disposed = true;
      const running = made;
      made = undefined;
      await running?.dispose();
    },
  };
  /** Whether `vibe` is there, and whether it is signed in (`setup/status`, which needs no open session). */
  const status = async (): Promise<DriverStatus> => {
    const vibe = await findBinary().catch(() => null);
    if (!vibe) return { binary: null, version: null, signedIn: false, account: null, login: null, problem: INSTALL };
    if (!vibe.appServer) return { binary: vibe.path, version: vibe.version, signedIn: false, account: null, login: null, problem: NO_APP_SERVER };
    try {
      return vibeAccountStatus(vibe, await server.request('setup/status', {}));
    } catch (error) {
      if (error instanceof VibeServerError && error.code === 'notInstalled') return { binary: null, version: null, signedIn: false, account: null, login: null, problem: INSTALL };
      return { binary: vibe.path, version: vibe.version, signedIn: false, account: null, login: null, problem: (error as Error).message };
    }
  };
  const files = vibeSessionFiles(folder);
  const source = vibeSessionSource(server, { log, changes: () => journalChanges(files) });
  return {
    id: 'vibe',
    profileId,
    home,
    ...(homeEnv ? { homeEnv } : {}),
    folder,
    files,
    source,
    resumeCommand: VIBE_RESUME,
    signInCommand: 'vibe --setup',
    status,
    dispose: () => server.dispose(),
  };
}
