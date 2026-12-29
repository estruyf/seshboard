import { statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tooOldNotice, type LiveStatus, type LogLevel } from '@seshboard/protocol';
import { keepBinary } from '../keptBinary.ts';
import type { DriverStatus, ProviderAdapter, ProviderFiles } from '../provider.ts';
import { createVibeAppServer, VibeServerError, type VibeAppServer, type VibeAppServerOptions } from './vibeAppServer.ts';
import { findVibe, type VibeBinary } from './vibeBinary.ts';
import { vibeSubagentCheck, vibeSessionFiles, vibeSessionsDir, vibeTrashPaths } from './vibeFiles.ts';
import { vibeAccountLabel, vibeKeyRefused } from './vibeAccount.ts';
import { vibeDriver } from './vibeDriver.ts';
import { vibeSessionSource } from './vibeSource.ts';

/** Continues a session in Vibe's own CLI. */
export const VIBE_RESUME = 'vibe --resume {sessionId}';

/** Installs Vibe (Mistral's own instructions). */
export const VIBE_INSTALL = 'uv tool install mistral-vibe';

/** Vibe's data folder: `$VIBE_HOME`, else `~/.vibe`. */
export function vibeHome(env: Record<string, string | undefined>, home: string): string {
  return env.VIBE_HOME || join(home, '.vibe');
}

/** The account is looked at again after this long, and an answer to Settings waits this long for it. */
const ACCOUNT_AGE_MS = 5 * 60_000;
const ACCOUNT_WAIT_MS = 2_500;

const INSTALL = 'Install Mistral Vibe to see its sessions here (`uv tool install mistral-vibe`).';
const NO_APP_SERVER = 'Vibe is installed, but its `vibe-app-server` is missing, so its sessions cannot be read here.';

/** Signed in with Mistral, or sign in with `vibe --setup`; Seshboard never sees the key. */
const SIGN_IN = 'Not signed in to Mistral Vibe. Use Sign in on this profile (it runs `vibe --setup`); Seshboard uses that login.';
const KEY_REFUSED = "Mistral doesn't accept your Vibe login. Use Sign in on this profile (it runs `vibe --setup`).";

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
  /** Moves one of the driver's throwaway sessions to the Trash, by its id (Ask about this session's fork). */
  discard?: (sessionId: string) => Promise<void>;
  /** Ids of the throwaway sessions the account read opens, so no list shows them. */
  ephemeral?: { add(sessionId: string): void; delete(sessionId: string): void };
  log?: (level: LogLevel, message: string) => void;
}

/**
 * What `setup/status` says, as Settings › Profiles shows it. It tells whether there is a key and where it lives (the
 * system's keyring, for one), never the key itself. Reading sessions needs no sign in.
 */
export function vibeAccountStatus(binary: VibeBinary, status: { hasApiKey?: unknown; activeCredentialSource?: unknown }): DriverStatus {
  const source = typeof status.activeCredentialSource === 'string' && status.activeCredentialSource ? status.activeCredentialSource : null;
  const signedIn = status.hasApiKey === true || source !== null;
  return { binary: binary.path, version: binary.version, signedIn, account: source, login: null, problem: signedIn ? null : SIGN_IN, ...(signedIn ? {} : { needsSignIn: true }) };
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
 * its journal files (`logs/session/unified/<id>/journal/`) watched for changes. Its driver runs sessions, each on an
 * app-server connection of its own (`vibeDriver.ts`).
 */
export function vibeProvider({ profileId, vibeHome: home, userHome, shellEnv = async () => process.env, env = process.env, binary, createAppServer: create = createVibeAppServer, discard, ephemeral, log = () => {} }: VibeProviderOptions): ProviderAdapter {
  const lookup = binary ?? (async () => findVibe(await shellEnv(), userHome));
  const cli = keepBinary(lookup, (found) => tooOldNotice('vibe', found.version) !== null);
  // The profile's folder is Vibe's own default (`~/.vibe`, or wherever the user's `VIBE_HOME` points): leave the
  // variable unset, so the CLI and the app-server find it themselves.
  const isDefaultHome = (e: Record<string, string | undefined>) => resolve(home) === resolve(vibeHome(e, userHome));
  const own = isDefaultHome(env);
  const homeEnv: Record<string, string> | undefined = own ? undefined : { VIBE_HOME: home };
  const folder = vibeSessionsDir(home);
  const serverOptions: VibeAppServerOptions = {
    binary: async () => {
      const vibe = await cli.find();
      return vibe?.appServer ? { path: vibe.appServer, version: vibe.version } : null;
    },
    env: async () => {
      const shell = await shellEnv();
      return { ...shell, ...(isDefaultHome(shell) ? {} : { VIBE_HOME: home }) };
    },
  };
  // The reading server (no callback kinds: it only reads) and the running sessions' one, separate so a read never
  // blocks a turn. Made here: no process starts until its first request, and a profile whose sessions are never read
  // starts nothing. Both forget the CLI when Vibe isn't there, so installing it works without restarting Seshboard.
  let readingApp = create(serverOptions);
  const server: VibeAppServer = {
    request: (method, params, options) =>
      readingApp.request(method, params, options).catch((error: unknown) => {
        if (error instanceof VibeServerError && error.code === 'notInstalled') cli.forget();
        throw error;
      }),
    pid: () => readingApp.pid(),
    onNotification: (listener) => readingApp.onNotification(listener),
    handleRequests: (handler) => readingApp.handleRequests(handler),
    onExit: (listener) => readingApp.onExit(listener),
    hold: () => readingApp.hold(),
    dispose: () => readingApp.dispose(),
  };
  /** Whether `vibe` is there, and whether it is signed in (`setup/status`, which needs no open session). */
  const status = async (open?: boolean): Promise<DriverStatus> => {
    const before = cli.kept();
    const vibe = await cli.find().catch(() => null);
    // Found again after an update: the reading process still running is the old one's (a session's own starts fresh).
    if (before && vibe && vibe.version !== before.version) {
      const old = readingApp;
      readingApp = create(serverOptions);
      await old.dispose();
    }
    if (!vibe) return { binary: null, version: null, signedIn: false, account: null, login: null, problem: INSTALL };
    if (!vibe.appServer) return { binary: vibe.path, version: vibe.version, signedIn: false, account: null, login: null, problem: NO_APP_SERVER };
    try {
      const base = vibeAccountStatus(vibe, await server.request('setup/status', {}));
      if (!base.signedIn) {
        driver.forgetAccount();
        return base;
      }
      // Who it is and its plan, for Settings › Profiles. Asking opens a session for a moment, so this waits only so
      // long: `accountPending` then says to ask again.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const wait = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), ACCOUNT_WAIT_MS)));
      // Only while Settings shows the profile: a read starts the config's MCP servers. Otherwise, and when it fails or
      // takes too long, what the last read said stands.
      const late = (await Promise.race([open ? driver.account(ACCOUNT_AGE_MS).catch(() => null) : null, wait])) === 'late';
      clearTimeout(timer);
      const last = driver.lastAccount()?.read;
      const pending = late ? { accountPending: true } : {};
      // Only Settings says so: a start isn't held back by a read from before, the key may be a new one.
      if (open && last && vibeKeyRefused(last)) return { ...base, account: null, problem: KEY_REFUSED, ...pending };
      const who = last && vibeAccountLabel(last);
      // Where the key is kept is what is left when Vibe can't say who it is, so not while it is still asked.
      return { ...base, ...(who ? { account: who.label, login: who.email } : late ? { account: null } : {}), ...pending };
    } catch (error) {
      if (error instanceof VibeServerError && error.code === 'notInstalled') return { binary: null, version: null, signedIn: false, account: null, login: null, problem: INSTALL };
      return { binary: vibe.path, version: vibe.version, signedIn: false, account: null, login: null, problem: (error as Error).message };
    }
  };
  const files = vibeSessionFiles(folder);
  const source = vibeSessionSource(server, { log, changes: () => journalChanges(files), subagent: vibeSubagentCheck(folder) });
  // The running sessions' app-servers, separate from the reading one so a read never blocks a turn: one connection
  // (one process) per running session and per Ask, because Vibe attaches a single session to a connection and starting
  // another shuts the first down. Each declares both callback kinds: without them Vibe refuses to deliver its approval
  // and question cards. No process starts until a session's first request; a request forgets the CLI too, so an
  // uninstalled Vibe is looked up again.
  const connect = (): VibeAppServer => {
    const app = create({ ...serverOptions, capabilities: { callbackKinds: ['approval', 'user_input'] } });
    return {
      request: (method, params, options) =>
        app.request(method, params, options).catch((error: unknown) => {
          if (error instanceof VibeServerError && error.code === 'notInstalled') cli.forget();
          throw error;
        }),
      pid: () => app.pid(),
      onNotification: (listener) => app.onNotification(listener),
      handleRequests: (handler) => app.handleRequests(handler),
      onExit: (listener) => app.onExit(listener),
      hold: () => app.hold(),
      dispose: () => app.dispose(),
    };
  };
  const driver = vibeDriver({ server, connect, status, home, ...(discard ? { discard } : {}), ...(ephemeral ? { ephemeral } : {}), log });
  /**
   * The sessions another process holds (a Vibe CLI window, another app), by the pid of the holder: Vibe's own lease, not
   * a file. Seshboard's own sessions are left out, whichever of its processes holds them.
   */
  const heldElsewhere = async (): Promise<Map<string, number>> => {
    const { held } = await server.request('session/lease/subscribe', {});
    const mine = driver.sessions();
    const own = server.pid();
    return new Map(held.flatMap((h) => (h.leaseHolder && !mine.has(h.sessionId) && h.leaseHolder.processId !== own ? [[h.sessionId, h.leaseHolder.processId ?? 0] as const] : [])));
  };
  /** A turn under way is working, one waiting on an approval or a question needs you, anything else is between turns. */
  const LIVE: Record<string, LiveStatus> = { running: 'running', blocked: 'needs-you' };
  /** The leases are looked at this often at most, and only while something could be open: the reading server runs, or a journal was written lately. */
  const LIVE_EVERY_MS = 8_000;
  const LIVE_ACTIVE_MS = 5 * 60_000;
  let lastLive: { at: number; open: Array<{ sessionId: string; pid: number; status: LiveStatus; updatedAt: number | null }> } = { at: 0, open: [] };
  const wroteLately = (ids: readonly string[]) => {
    const known = files.files();
    return ids.some((id) => {
      const path = known.get(id);
      const stat = path ? statSync(path, { throwIfNoEntry: false }) : undefined;
      return !!stat && Date.now() - stat.mtimeMs < LIVE_ACTIVE_MS;
    });
  };
  return {
    id: 'vibe',
    profileId,
    home,
    ...(homeEnv ? { homeEnv } : {}),
    folder,
    files,
    source,
    driver,
    resumeCommand: VIBE_RESUME,
    signInCommand: 'vibe --setup',
    status,
    // Seshboard's own attachments (a running session's app-server): Vibe keeps no locks, so an open `vibe` CLI window
    // cannot be seen, and delete there is the person's to close first.
    inUse: async (sessionId) => driver.sessions().has(sessionId) || (await heldElsewhere().catch(() => new Map<string, number>())).has(sessionId),
    // Sessions a Vibe CLI window (or another process) has open, working or waiting for you or between turns, from
    // Vibe's leases and the status `session/list` gives. A Vibe nobody uses stays stopped: the server is not started
    // for this unless a journal was written in the last minutes (a turn in the CLI writes as it goes).
    live: async (sessionIds) => {
      if (!sessionIds.length) return [];
      if (Date.now() - lastLive.at < LIVE_EVERY_MS) return lastLive.open.filter((o) => sessionIds.includes(o.sessionId));
      if (server.pid() === null && !wroteLately(sessionIds)) return [];
      const at = Date.now();
      try {
        const held = await heldElsewhere();
        const open = sessionIds.filter((id) => held.has(id));
        const listed = open.length ? (await server.request('session/list', { sessionIds: open, limit: 500 })).items : [];
        // Only what a process holds: a server that ignores `sessionIds` would otherwise list sessions nobody has open.
        lastLive = { at, open: listed.filter((item) => held.has(item.id)).map((item) => ({ sessionId: item.id, pid: held.get(item.id) ?? 0, status: LIVE[item.status?.type ?? ''] ?? 'idle', updatedAt: item.updatedAt ?? null })) };
      } catch (error) {
        // A server that fails keeps the last answer for a moment; the list says why when it fails too.
        log('warn', `Vibe's open sessions: ${(error as Error).message}`);
        lastLive = { ...lastLive, at };
      }
      return lastLive.open.filter((o) => sessionIds.includes(o.sessionId));
    },
    // Its folder under `logs/session/unified/` to the Trash, in main, behind the guard; never Vibe's `session/delete`,
    // which deletes for good.
    trashPaths: (sessionId) => vibeTrashPaths(home, sessionId),
    // Each running session has a process of its own: only the reading one is kept.
    environmentChanged() {
      cli.forget();
      return readingApp.environmentChanged?.();
    },
    dispose: async () => {
      await Promise.all([server.dispose(), driver.dispose()]);
    },
  };
}
