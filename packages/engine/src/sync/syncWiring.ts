import { readdirSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { RpcError, SYNC_GROUPS, type Contract, type Handlers, type SyncGroup, type SyncWhatInfo } from '@seshboard/protocol';
import { LOCK_DIR } from '../providers/codex/codexInUse.ts';
import type { ProfileStore } from '../profiles/profileStore.ts';
import type { SettingsStores } from '../settings/settingsTransfer.ts';
import type { GhCommand } from '../git/pullRequest.ts';
import { PERSONAL_MEMORY, projectMemoryPrefix, toolPrefix } from './itemIds.ts';
import { CLAUDE_ENTRIES, CODEX_ENTRIES, COPILOT_ENTRIES, ToolFilesSource, type ItemSource } from './itemSources.ts';
import { MemoryFolderSource } from './memoryItems.ts';
import { ProjectLinker } from './projectLinker.ts';
import { SecretVault, memoryBridge, type SyncSecretBridge } from './secretVault.ts';
import { SeshboardSource } from './seshboardItems.ts';
import { SyncService } from './syncService.ts';
import { SyncStateStore } from './syncState.ts';

/** What the engine gives sync: its stores and folders. Keeps the wiring out of engine.ts. */
export interface SyncDeps {
  dataDir: string;
  db: DatabaseSync;
  home: string;
  profiles: ProfileStore;
  /** The personal memory folder, and a project's own memory folder (its profile's), as the Memory tab uses them. */
  personalMemoryDir(): string;
  projectMemoryDir(root: string): string | null;
  /** Folders this device knows: its projects and the folders of its sessions. */
  knownFolders(): string[];
  settingsStores: SettingsStores;
  appVersion: string;
  secrets?: SyncSecretBridge;
  gh: GhCommand | null;
  env(): Promise<Record<string, string>>;
  log(level: 'debug' | 'info' | 'warn' | 'error', message: string): void;
  broadcast: {
    changed(status: ReturnType<SyncService['status']>): void;
    applied(summary: Parameters<ConstructorParameters<typeof SyncService>[0]['applied']>[0]): void;
    appSettings(change: { preferences: Record<string, unknown> | null; themes: unknown[] | null }): void;
    /** Projects, actions, schedules or triggers came in: views read them again. */
    settingsChanged(): void;
  };
  /** Seshboard can't be asked whether a session of this profile runs, so Codex says: its thread locks. */
  codexBusy?(home: string): boolean;
}

/** The group an item prefix belongs to (What to sync). */
const groupOf = (prefix: string): SyncGroup => {
  if (prefix.startsWith('claude/')) return 'claude';
  if (prefix.startsWith('codex/')) return 'codex';
  if (prefix.startsWith('copilot/')) return 'copilot';
  if (prefix.startsWith('project-memory/')) return 'projectMemory';
  if (prefix.startsWith('memory/')) return 'memory';
  return 'seshboard';
};

/** A Codex thread is open while its writer lock file is there (see codexInUse.ts): its memories must not change then. */
const codexLocked = (home: string) => {
  try {
    return readdirSync(join(home, LOCK_DIR)).some((name) => name.endsWith('.lock'));
  } catch {
    return false;
  }
};

/** This computer's name without `.local`, for its first device name. */
const computerName = () => hostname().replace(/\.local$/i, '') || 'This computer';

export function createSync(deps: SyncDeps) {
  const state = new SyncStateStore(deps.db);
  const vault = new SecretVault(deps.secrets ?? memoryBridge());
  const linker = new ProjectLinker({ state, knownFolders: deps.knownFolders });
  const removedDir = join(deps.dataDir, 'sync', 'removed');

  /** Each profile's "Sync as" name: what What to sync set, else the profile's own name; null leaves it out. */
  const syncAsOf = (id: string, name: string): string | null => {
    const chosen = state.what().profiles;
    return id in chosen ? (chosen[id] ?? null) : name;
  };

  const seshboard = new SeshboardSource({
    stores: deps.settingsStores,
    projects: linker,
    appSettings: () => state.appSettings(),
    applyAppSettings: (change) => {
      const current = state.appSettings() ?? { preferences: {}, themes: [], at: 0 };
      // Kept as this device's own at once, so the next read doesn't send the old ones back.
      state.setAppSettings({ preferences: change.preferences ?? current.preferences, themes: change.themes ?? current.themes, at: Date.now() });
      deps.broadcast.appSettings({ preferences: (change.preferences as Record<string, unknown> | undefined) ?? null, themes: change.themes ?? null });
    },
    appVersion: deps.appVersion,
    changed: () => deps.broadcast.settingsChanged(),
  });

  const sources = (all: boolean): ItemSource[] => {
    const what = state.what();
    const on = (group: SyncGroup) => all || what.groups[group];
    const out: ItemSource[] = [];
    const taken = new Set<string>();
    for (const entry of deps.profiles.exportEntries()) {
      const tool = entry.provider;
      if (tool === 'antigravity' || !on(tool)) continue;
      const syncAs = syncAsOf(entry.id, entry.name);
      if (!syncAs) continue;
      const prefix = toolPrefix(tool, syncAs);
      // Two profiles of one tool with the same name: the first one syncs (What to sync refuses this).
      if (taken.has(prefix)) continue;
      taken.add(prefix);
      const home = tool === 'claude' ? deps.profiles.runtime(entry.id).configDir : entry.dir;
      if (!home) continue;
      out.push(
        new ToolFilesSource({
          prefix,
          provider: tool,
          profileId: entry.id,
          home,
          entries: tool === 'claude' ? CLAUDE_ENTRIES : tool === 'codex' ? CODEX_ENTRIES : COPILOT_ENTRIES,
          vault,
          removedDir,
          marketplaces: tool === 'claude',
          ...(tool === 'codex' ? { busy: async () => (deps.codexBusy ?? codexLocked)(home) } : {}),
        }),
      );
    }
    if (on('memory')) out.push(new MemoryFolderSource({ prefix: PERSONAL_MEMORY, dir: () => deps.personalMemoryDir(), personal: true, home: deps.home, removedDir }));
    if (on('projectMemory')) {
      for (const [projectId, root] of linker.linked()) out.push(new MemoryFolderSource({ prefix: projectMemoryPrefix(projectId), dir: () => deps.projectMemoryDir(root), personal: false, home: deps.home, removedDir }));
    }
    if (on('seshboard')) out.push(seshboard);
    return out;
  };

  const service = new SyncService({
    dataDir: deps.dataDir,
    state,
    linker,
    vault,
    sources: () => sources(false),
    allSources: () => sources(true),
    appVersion: deps.appVersion,
    defaultDeviceName: computerName(),
    log: deps.log,
    changed: deps.broadcast.changed,
    applied: deps.broadcast.applied,
    gh: deps.gh,
    env: deps.env,
  });

  const whatInfo = async (): Promise<SyncWhatInfo> => {
    const what = state.what();
    const counts = await service.counts();
    const groups = SYNC_GROUPS.map((group) => {
      let items = 0;
      let bytes = 0;
      let held = 0;
      for (const [prefix, c] of counts) {
        if (groupOf(prefix) !== group) continue;
        items += c.items;
        bytes += c.bytes;
        held += c.held;
      }
      return { group, enabled: what.groups[group], items, bytes, held };
    });
    const profiles = deps.profiles.exportEntries().map((e) => ({ profileId: e.id, provider: e.provider, name: e.name, syncAs: e.provider === 'antigravity' ? null : syncAsOf(e.id, e.name) }));
    return { groups, profiles };
  };

  const handlers: Pick<
    Handlers<Contract>,
    | 'sync.status'
    | 'sync.checkFolder'
    | 'sync.checkGit'
    | 'sync.preview'
    | 'sync.setUp'
    | 'sync.now'
    | 'sync.turnOff'
    | 'sync.unlock'
    | 'sync.changePassphrase'
    | 'sync.devices'
    | 'sync.renameDevice'
    | 'sync.projects'
    | 'sync.linkProject'
    | 'sync.unlinkProject'
    | 'sync.keepProjectHere'
    | 'sync.syncWithoutRemote'
    | 'sync.activity'
    | 'sync.history'
    | 'sync.restore'
    | 'sync.what'
    | 'sync.setWhat'
    | 'sync.setAppSettings'
  > = {
    'sync.status': () => service.status(),
    'sync.checkFolder': ({ path }) => service.checkFolder(path),
    'sync.checkGit': ({ url }) => service.checkGit(url),
    'sync.preview': ({ backend, unlock }) => service.preview(backend, unlock),
    'sync.setUp': (params) => service.setUp({ backend: params.backend, mode: params.mode, encryption: params.encryption, unlock: params.unlock, ...(params.deviceName ? { deviceName: params.deviceName } : {}) }),
    'sync.now': async () => {
      await service.syncNow('now');
      return {};
    },
    'sync.turnOff': () => service.turnOff(),
    'sync.unlock': ({ unlock }) => service.unlock(unlock),
    'sync.changePassphrase': async ({ current, next }) => {
      await service.changePassphrase(current, next);
      return {};
    },
    'sync.devices': () => ({ devices: service.devices() }),
    'sync.renameDevice': ({ name }) => {
      service.renameDevice(name);
      return {};
    },
    'sync.projects': () => ({ projects: service.projects() }),
    'sync.linkProject': ({ projectId, path }) => {
      linker.link(projectId, path);
      service.queue('link', 0);
      return {};
    },
    'sync.unlinkProject': ({ projectId }) => {
      linker.unlink(projectId);
      service.queue('link', 0);
      return {};
    },
    'sync.keepProjectHere': ({ projectId, path }) => {
      linker.keepHere(projectId, path);
      service.queue('link', 0);
      return {};
    },
    'sync.syncWithoutRemote': ({ path }) => {
      const projectId = linker.syncWithoutRemote(path);
      service.queue('link', 0);
      return { projectId };
    },
    'sync.activity': ({ limit }) => ({ entries: service.activity(limit) }),
    'sync.history': ({ itemId }) => ({ versions: service.history(itemId) }),
    'sync.restore': async ({ itemId, version }) => {
      await service.restore(itemId, version);
      return {};
    },
    'sync.what': () => whatInfo(),
    'sync.setWhat': async ({ groups, profiles }) => {
      const what = state.what();
      const next = { groups: { ...what.groups, ...groups }, profiles: { ...what.profiles, ...profiles } };
      // One name per tool: two profiles syncing as one would write each other's files.
      const entries = deps.profiles.exportEntries();
      const seen = new Map<string, string>();
      for (const e of entries) {
        const name = e.id in next.profiles ? next.profiles[e.id] : e.name;
        if (!name) continue;
        const key = `${e.provider}\0${name.trim().toLowerCase()}`;
        if (seen.has(key)) throw new RpcError('INVALID', `${seen.get(key)} and ${e.name} both sync as “${name}”. Give one of them another name.`);
        seen.set(key, e.name);
      }
      state.setWhat(next);
      service.queue('what', 0);
      return whatInfo();
    },
    'sync.setAppSettings': ({ preferences, themes }) => {
      const current = state.appSettings();
      if (!current || JSON.stringify(current.preferences) !== JSON.stringify(preferences) || JSON.stringify(current.themes) !== JSON.stringify(themes)) {
        state.setAppSettings({ preferences, themes, at: Date.now() });
        service.queue('preferences');
      }
      return {};
    },
  };

  return { service, handlers, state };
}

/** Broadcast events after which a sync runs a moment later: Seshboard saved something that syncs. */
export const SYNC_AFTER_EVENTS: ReadonlySet<string> = new Set(['memory.changed', 'actions.changed', 'profiles.changed', 'schedules.changed', 'triggers.changed', 'pipelines.changed', 'projects.changed']);
