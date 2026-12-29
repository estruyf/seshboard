import { existsSync } from 'node:fs';
import { PROVIDER_NAMES, tooOldNotice, tooOldProblem, type LogLevel, type OptionalProvider, type ProviderDetection, type ProviderInfo } from '@seshboard/protocol';
import type { ProviderProfile } from '../profiles/profileStore.ts';
import { disposeProvider, providerStatus, type DriverStatus, type ProviderAdapter } from './provider.ts';
import { COPILOT_MODES, type CreateCopilotClient } from './copilot/copilotDriver.ts';
import { COPILOT_INSTALL, COPILOT_RESUME, copilotProvider } from './copilot/copilotProvider.ts';
import { copilotHome } from './copilot/copilotSource.ts';
import { findCopilot } from './copilot/copilotBinary.ts';
import { copilotUpdater, type CopilotVersionCommand } from './copilot/copilotUpdate.ts';
import type { AppServer, AppServerOptions, CodexBinary } from './codex/appServer.ts';
import { CODEX_MODES } from './codex/codexModes.ts';
import { CODEX_INSTALL, CODEX_RESUME, codexHome, codexProvider } from './codex/codexProvider.ts';
import { findCodex } from './codex/codexBinary.ts';
import { codexUpdater, type CodexLatestVersion } from './codex/codexUpdate.ts';
import type { ProviderUpdaterDeps } from './providerUpdates.ts';
import { AGY_MODES } from './antigravity/agyModes.ts';
import { AGY_RESUME, agyHome, agyInstall, agyProvider } from './antigravity/agyProvider.ts';
import { findAgy, type AgyBinary } from './antigravity/agyBinary.ts';
import { agyUpdater, type AgyLatestVersion } from './antigravity/agyUpdate.ts';
import type { AcpConnection, AcpConnectionOptions } from './acp/acpConnection.ts';
import { vibeTrashPaths } from './vibe/vibeFiles.ts';
import { VIBE_INSTALL, VIBE_RESUME, vibeHome, vibeProvider } from './vibe/vibeProvider.ts';
import { VIBE_MODES } from './vibe/vibeModes.ts';
import type { VibeAppServer, VibeAppServerOptions } from './vibe/vibeAppServer.ts';
import { findVibe, type VibeBinary } from './vibe/vibeBinary.ts';
import { vibeUpdater, type VibeLatestVersion } from './vibe/vibeUpdate.ts';
import type { ForkRecord } from './providerForks.ts';

export interface ProviderOptions {
  env: NodeJS.ProcessEnv;
  /** The user's home folder. */
  home: string;
  /** The login shell's environment, which providers' CLIs run with (their own config and login are found through it). */
  shellEnv: () => Promise<Record<string, string | undefined>>;
  /** A fake Copilot SDK and `copilot` (tests), and what its `copilot version` says (the demo). */
  copilot?: { createClient?: CreateCopilotClient; binary?: () => Promise<{ path: string; args?: string[]; version: string | null } | null>; version?: CopilotVersionCommand };
  /** A fake `codex` and `codex app-server` (tests and the demo), and the newest version its update check finds (the demo). */
  codex?: { binary?: () => Promise<CodexBinary | null>; createAppServer?: (options: AppServerOptions) => AppServer; latestVersion?: CodexLatestVersion };
  /** A fake `agy` and `agy acp` (tests and the demo), and the newest version its update check finds (the demo). */
  antigravity?: { binary?: () => Promise<AgyBinary | null>; createConnection?: (options: AcpConnectionOptions) => AcpConnection; readUsage?: () => Promise<unknown>; latestVersion?: AgyLatestVersion };
  /** A fake `vibe` and `vibe-app-server` (tests and the demo), and the newest version its update check finds (the demo). */
  vibe?: { binary?: () => Promise<VibeBinary | null>; createAppServer?: (options: VibeAppServerOptions) => VibeAppServer; latestVersion?: VibeLatestVersion };
  /** Moves a provider's own throwaway files to the Trash (Antigravity's Ask session), checked by main with its folder. */
  discard?: (provider: OptionalProvider, home: string, paths: string[]) => Promise<void>;
  /** Ids of throwaway sessions a provider opens for itself (Vibe's account read), kept out of every list. */
  ephemeral?: { add(sessionId: string): void; delete(sessionId: string): void };
  /** Where a provider says what went wrong while it reads (a Codex that won't start). */
  log?: (level: LogLevel, message: string) => void;
  /** Where each profile's forks made here are kept (`provider_forks`); in memory when left out. */
  forks?: (profileId: string) => ForkRecord;
  /** A session's details changed without a file the watcher sees (a Codex thread's new name): read it again. */
  onSessionChanged?: (sessionId: string) => void;
}

/** The update check of a provider's CLI (Settings › About), for a provider with a profile. Null for one without it yet. */
export function createProviderUpdater(provider: OptionalProvider, { env, home, shellEnv, copilot = {}, codex = {}, antigravity = {}, vibe = {} }: ProviderOptions, deps: ProviderUpdaterDeps) {
  const stringEnv = async () => Object.fromEntries(Object.entries(await shellEnv()).filter((e): e is [string, string] => typeof e[1] === 'string'));
  switch (provider) {
    case 'copilot':
      return copilotUpdater({
        ...deps,
        // Found again on each check: an update can move it, and installing it works without restarting Seshboard.
        binary: copilot.binary ?? (async () => findCopilot(await shellEnv(), home)),
        env: stringEnv,
        ...(copilot.version ? { version: copilot.version } : {}),
      });
    case 'codex':
      return codexUpdater({
        ...deps,
        binary: codex.binary ?? (async () => findCodex(await shellEnv(), home)),
        // Codex's own folder, whose config may turn its update check off; a profile's folder is its own login.
        codexHome: codexHome(env, home),
        env: stringEnv,
        ...(codex.latestVersion ? { latest: codex.latestVersion } : {}),
      });
    case 'antigravity':
      return agyUpdater({
        ...deps,
        binary: antigravity.binary ?? (async () => findAgy(await shellEnv(), home)),
        env: stringEnv,
        ...(antigravity.latestVersion ? { latest: antigravity.latestVersion } : {}),
      });
    case 'vibe':
      return vibeUpdater({
        ...deps,
        binary: vibe.binary ?? (async () => findVibe(await shellEnv(), home)),
        env: stringEnv,
        home,
        ...(vibe.latestVersion ? { latest: vibe.latestVersion } : {}),
      });
  }
}

/**
 * Every provider Seshboard supports besides Claude Code, in the order Add profile lists them: what each is, for
 * Settings and the message box. Adding a provider is a line here and one in `createProvider`.
 */
export function providerCatalog({ env, home }: Pick<ProviderOptions, 'env' | 'home'>): ProviderInfo[] {
  return [
    {
      id: 'copilot',
      name: PROVIDER_NAMES.copilot,
      defaultFolder: copilotHome(env, home),
      resumeCommand: COPILOT_RESUME,
      canStart: true,
      modes: COPILOT_MODES,
      installCommand: COPILOT_INSTALL,
      // Through Copilot's own APIs (fork, rewind, rename, Ask) and its folder (delete, to the Trash); the queue,
      // schedules and triggers start it like New session does, in a worktree or on a branch Seshboard makes. A pipeline's
      // step picks Copilot itself, and a run started on a Copilot profile runs its steps there (`withRunChoices`).
      supports: ['fork', 'rewind', 'rename', 'delete', 'effort', 'ask', 'pipeline', 'later', 'schedule', 'trigger', 'worktree', 'branch'],
    },
    {
      id: 'codex',
      name: PROVIDER_NAMES.codex,
      defaultFolder: codexHome(env, home),
      resumeCommand: CODEX_RESUME,
      // Read and run through the profile's `codex app-server` (#276).
      canStart: true,
      modes: CODEX_MODES,
      installCommand: CODEX_INSTALL,
      // Renamed with `thread/name/set`; forked with `thread/fork`; Ask about this session in a throwaway, read-only fork;
      // its rollout file goes to the Trash; effort per turn; the queue, schedules and triggers start it like New session
      // does, in a worktree or on a branch Seshboard makes; a pipeline run moves to it when you pick it (`pipeline`: its read-only steps run in the read-only sandbox). No rewind: `thread/revert` takes back the conversation, not the files.
      supports: ['fork', 'rename', 'delete', 'effort', 'ask', 'pipeline', 'worktree', 'branch', 'later', 'schedule', 'trigger'],
    },
    {
      id: 'antigravity',
      name: PROVIDER_NAMES.antigravity,
      defaultFolder: agyHome(home),
      resumeCommand: AGY_RESUME,
      // Read and run through the profile's `agy acp` (#272).
      canStart: true,
      modes: AGY_MODES,
      installCommand: agyInstall(),
      // Its folder to the Trash for delete; the thinking level as effort; Fork (also Edit and resend) through
      // `session/fork` after a turn (agy 1.5.28 and later); Ask in a throwaway fork; the queue, schedules and
      // triggers start it like New session does, in a worktree or on a branch Seshboard makes. `agy acp` has no rename
      // or rewind.
      supports: ['fork', 'delete', 'effort', 'ask', 'pipeline', 'worktree', 'branch', 'later', 'schedule', 'trigger'],
    },
    {
      id: 'vibe',
      name: PROVIDER_NAMES.vibe,
      defaultFolder: vibeHome(env, home),
      resumeCommand: VIBE_RESUME,
      installCommand: VIBE_INSTALL,
      // Read and run through the profile's `vibe-app-server` (`vibeDriver.ts`): sessions start and continue there, its
      // approval and question callbacks as Seshboard's cards. Rename names the session in Vibe's own list, Fork (also
      // Edit and resend) copies a session at one of its messages keeping that message's whole turn, Rewind drops it and
      // everything after and restores the files (which Codex cannot), Delete moves its folder under
      // `logs/session/unified/` to the Trash (never Vibe's own delete, which removes it for good), the thinking level
      // goes on `session/start` and a running session's `config/model/write`, Ask about this session asks a
      // throwaway fork behind a read-only policy, which goes to the Trash after, and a worktree or a branch is
      // Seshboard's own git step at start: the session starts in the folder it made (`agentConfig.cwd`). Start later,
      // a schedule and a trigger go through the same start as New session, so they need nothing of Vibe's own.
      canStart: true,
      modes: VIBE_MODES,
      supports: ['rename', 'fork', 'rewind', 'delete', 'effort', 'ask', 'pipeline', 'worktree', 'branch', 'later', 'schedule', 'trigger'],
    },
  ];
}

/**
 * A provider's CLI on this computer, for its own folder, without a profile of it: the same status check a profile's
 * runtime makes (`copilot` started headless, or `codex app-server`, to ask about its login), then stopped. Nothing is read but its folder's
 * session list.
 */
export async function detectProvider(info: ProviderInfo, options: ProviderOptions): Promise<ProviderDetection> {
  const adapter = createProvider({ id: `detect-${info.id}`, provider: info.id, home: info.defaultFolder }, options);
  try {
    const status = await providerStatus(adapter);
    return {
      id: info.id,
      installed: !!status?.binary,
      version: status?.version ?? null,
      folder: info.defaultFolder,
      folderExists: existsSync(info.defaultFolder),
      sessions: adapter.files.files().size,
      signedIn: status?.signedIn ?? false,
      login: status?.login ?? null,
    };
  } finally {
    await disposeProvider(adapter);
  }
}

/**
 * The adapter for one provider profile: its folder, its runtime and its login. Its CLI is the user's own, so a version
 * older than Seshboard needs (`MIN_AGENT_VERSIONS`) shows as the status's `problem`, and a session start is refused with it.
 */
export function createProvider(profile: ProviderProfile, options: ProviderOptions): ProviderAdapter {
  return refuseOldCli(createAdapter(profile, options));
}

/** The status with a too old CLI as its problem (before a sign in, which wouldn't help), and starts refused while it is. */
function refuseOldCli(adapter: ProviderAdapter): ProviderAdapter {
  const checked = (status: DriverStatus): DriverStatus => {
    const problem = tooOldProblem(adapter.id, status.version);
    return problem ? { ...status, problem, needsSignIn: false } : status;
  };
  const { driver } = adapter;
  if (driver) {
    const status = driver.status.bind(driver);
    const start = driver.start.bind(driver);
    // What the last status said, so a start doesn't ask the CLI again; a CLI found too old is asked again (it may have been updated).
    let known: DriverStatus | null = null;
    /** Counts the environments: a status asked before a change says nothing about the CLI found after it. */
    let environment = 0;
    const read = async (open?: boolean) => {
      const askedIn = environment;
      const found = checked(await status(open));
      if (environment === askedIn) known = found;
      return found;
    };
    driver.status = read;
    driver.start = async (config, events) => {
      const found = known ?? (await read().catch(() => null));
      const current = found && tooOldNotice(adapter.id, found.version) ? await read().catch(() => found) : found;
      const notice = current && tooOldProblem(adapter.id, current.version);
      if (notice) throw new Error(notice);
      return start(config, events);
    };
    const environmentChanged = adapter.environmentChanged?.bind(adapter);
    adapter.environmentChanged = () => {
      environment++;
      known = null;
      return environmentChanged?.();
    };
  }
  if (adapter.status) {
    const status = adapter.status.bind(adapter);
    adapter.status = async () => checked(await status());
  }
  return adapter;
}

function createAdapter(profile: ProviderProfile, { env, home, shellEnv, copilot = {}, codex = {}, antigravity = {}, vibe = {}, log, forks, onSessionChanged, discard, ephemeral }: ProviderOptions): ProviderAdapter {
  const kind: OptionalProvider = profile.provider;
  switch (kind) {
    case 'copilot':
      return copilotProvider({ profileId: profile.id, copilotHome: profile.home, userHome: home, shellEnv, ...copilot });
    case 'codex':
      return codexProvider({ profileId: profile.id, codexHome: profile.home, userHome: home, shellEnv, ...codex, ...(log ? { log } : {}), ...(forks ? { forks: forks(profile.id) } : {}), ...(onSessionChanged ? { onSessionChanged } : {}) });
    case 'antigravity':
      return agyProvider({
        profileId: profile.id,
        geminiDir: profile.home,
        userHome: home,
        shellEnv,
        ...antigravity,
        ...(log ? { log } : {}),
        ...(onSessionChanged ? { onSessionChanged } : {}),
        ...(discard ? { discard: (paths: string[]) => discard('antigravity', profile.home, paths) } : {}),
      });
    case 'vibe':
      return vibeProvider({
        profileId: profile.id,
        vibeHome: profile.home,
        userHome: home,
        shellEnv,
        env,
        ...vibe,
        ...(log ? { log } : {}),
        ...(ephemeral ? { ephemeral } : {}),
        // Ask about this session's throwaway fork is a session of its own on disk: to the Trash after.
        ...(discard ? { discard: (sessionId: string) => discard('vibe', profile.home, vibeTrashPaths(profile.home, sessionId)) } : {}),
      });
  }
}
