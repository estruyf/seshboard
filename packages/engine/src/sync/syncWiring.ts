import { readdirSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { RpcError, SYNC_GROUPS, type Contract, type Handlers, type SyncGroup, type SyncLinesInfo, type SyncWhatInfo } from '@seshboard/protocol';
import { LOCK_DIR } from '../providers/codex/codexInUse.ts';
import type { ProfileStore } from '../profiles/profileStore.ts';
import type { SettingsStores } from '../settings/settingsTransfer.ts';
import type { GhCommand } from '../git/pullRequest.ts';
import { PERSONAL_MEMORY, projectMemoryPrefix, toolPrefix } from './itemIds.ts';
import { CLAUDE_ENTRIES, CODEX_ENTRIES, COPILOT_ENTRIES, ToolFilesSource, type ItemSource } from './itemSources.ts';
import { MemoryFolderSource } from './memoryItems.ts';
import { folderForProject, ProjectLinker } from './projectLinker.ts';
import { SecretVault, memoryBridge, type SyncSecretBridge } from './secretVault.ts';
import { CanvasSource } from './canvasItems.ts';
import { PERSONA_ITEMS, PersonaSource } from './personaItems.ts';
import { ProfileMatches } from './profileMatches.ts';
import { SeshboardSource } from './seshboardItems.ts';
import { SHARED_SCHEDULE, SharedSchedules } from './sharedSchedules.ts';
import { lineMode, lineModes, SESHBOARD_PARTS, SYNC_LINES, withLineModes } from './syncLines.ts';
import type { SchedulePlaces } from '../schedules/schedulePlaces.ts';
import { SyncService, type SyncServiceOptions } from './syncService.ts';
import { SyncStateStore } from './syncState.ts';

/** What the engine gives sync: its stores and folders. Keeps the wiring out of engine.ts. */
export interface SyncDeps {
  dataDir: string;
  /** Seshboard's own folder in the home folder (`~/.seshboard`): the sync's clone is its `sync` folder. */
  seshboardHome: string;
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
  /** Which computer runs each schedule, and what to do when that changes (the windows, the timer). */
  schedulePlaces: SchedulePlaces;
  schedulePlacesChanged(): void;
  /** Takes a synced file off this device: main's Trash, checked by its sync scope. */
  trash: import('./itemSources.ts').SyncTrash;
  /** Seshboard can't be asked whether a session of this profile runs, so Codex says: its thread locks. */
  codexBusy?(home: string): boolean;
  /** Your canvases folder now (Settings › Canvases), or null; and the canvas lists to read again after a change. */
  canvasesFolder?(): string | null;
  canvasesChanged?(folder: string): void;
  /** Tests drive the syncs themselves. */
  service?: Partial<Pick<SyncServiceOptions, 'manual' | 'scryptCost' | 'now' | 'platform' | 'defaultDeviceName' | 'git'>>;
}

/** The group an item prefix belongs to (What to sync). */
const groupOf = (prefix: string): SyncGroup => {
  if (prefix.startsWith('claude/')) return 'claude';
  if (prefix.startsWith('codex/')) return 'codex';
  if (prefix.startsWith('copilot/')) return 'copilot';
  if (prefix.startsWith('project-memory/')) return 'projectMemory';
  if (prefix.startsWith('memory/')) return 'memory';
  if (prefix.startsWith('canvas/')) return 'canvases';
  return 'seshboard';
};

/** The AI tools' groups, each with the provider of the profiles it syncs. */
const TOOL_GROUPS: Partial<Record<SyncGroup, string>> = { claude: 'claude', codex: 'codex', copilot: 'copilot' };

/** Whether What to sync shows a group: a tool's only while a profile of that tool is set up here. Pure. */
export function toolShown(group: SyncGroup, providers: ReadonlySet<string>): boolean {
  const provider = TOOL_GROUPS[group];
  return provider === undefined || providers.has(provider);
}

/**
 * The kind of item an id is, for What to sync's lines ("Skills", "CLAUDE.md and rules"): its key and its label. Pure.
 */
export function partOf(id: string): { key: string; label: string } {
  const [tool = '', , ...rest] = id.split('/');
  const path = rest.join('/');
  const top = rest[0] ?? '';
  if (tool === 'claude') {
    if (path === 'settings.json') return { key: 'claude:settings', label: 'settings.json' };
    if (path === 'CLAUDE.md' || top === 'rules') return { key: 'claude:instructions', label: 'CLAUDE.md and rules' };
    if (top === 'skills') return { key: 'claude:skills', label: 'Skills' };
    if (top === 'agents') return { key: 'claude:agents', label: 'Agents' };
    if (top === 'commands') return { key: 'claude:commands', label: 'Commands' };
    if (top === 'plugins') return { key: 'claude:plugins', label: 'Plugin marketplaces' };
  }
  if (tool === 'codex') {
    if (path === 'config.toml') return { key: 'codex:config', label: 'config.toml' };
    if (path === 'AGENTS.md' || top === 'rules') return { key: 'codex:instructions', label: 'AGENTS.md and rules' };
    if (top === 'skills' || top === 'agents') return { key: 'codex:skills', label: 'Skills and agents' };
    if (path === 'hooks.json') return { key: 'codex:hooks', label: 'Hooks' };
    if (top === 'memories') return { key: 'codex:memories', label: 'Memories' };
  }
  if (tool === 'copilot') {
    if (path === 'settings.json') return { key: 'copilot:settings', label: 'settings.json' };
    if (path === 'mcp-config.json') return { key: 'copilot:mcp', label: 'MCP servers, without tokens' };
    if (path === 'copilot-instructions.md' || top === 'instructions') return { key: 'copilot:instructions', label: 'Instructions' };
    if (top === 'agents' || top === 'skills') return { key: 'copilot:skills', label: 'Agents and skills' };
    if (top === 'hooks') return { key: 'copilot:hooks', label: 'Hooks' };
  }
  if (tool === 'memory') return { key: 'memory', label: 'Personal memory' };
  if (tool === 'project-memory') return { key: 'projectMemory', label: 'Project memory' };
  if (tool === 'canvas') return { key: 'canvases', label: 'Your canvases' };
  if (id.startsWith(PERSONA_ITEMS)) return { key: 'seshboard:persona', label: SESHBOARD_PARTS.persona! };
  if (tool === 'shared-schedule') return { key: 'seshboard:schedule', label: 'Schedules' };
  if (tool === 'seshboard') {
    const kind = id.split('/')[1] ?? '';
    return { key: `seshboard:${kind}`, label: SESHBOARD_PARTS[kind] ?? 'Seshboard' };
  }
  return { key: `${tool}:other`, label: 'Other files' };
}

const LINE_KEYS = new Set(SYNC_LINES.map((l) => l.key));
/** The line with a choice of Shared, Own or Off that an item belongs to; null for an agent's own file. */
export const lineOf = (id: string): string | null => {
  const { key } = partOf(id);
  return LINE_KEYS.has(key) ? key : null;
};

/** A Codex thread is open while its writer lock file is there (see codexInUse.ts): its memories must not change then. */
const codexLocked = (home: string) => {
  try {
    return readdirSync(join(home, LOCK_DIR)).some((name) => name.endsWith('.lock'));
  } catch {
    return false;
  }
};

/**
 * This computer's name without `.local`, for its first device name. At most 60 characters, as `sync.setUp` takes:
 * a CI runner's host name is longer, and Start syncing sent it back and was refused.
 */
export const syncComputerName = (host = hostname()) => host.replace(/\.local$/i, '').slice(0, 60).trim() || 'This computer';

export function createSync(deps: SyncDeps) {
  const state = new SyncStateStore(deps.db);
  const vault = new SecretVault(deps.secrets ?? memoryBridge());
  const linker = new ProjectLinker({ state, knownFolders: deps.knownFolders });
  const trash = deps.trash;

  const applyAppSettings = (change: { preferences?: unknown; themes?: unknown[] }, at: number) => {
    // Kept as this device's own at once (with the time of that change), so the next read doesn't send the old ones back.
    state.applySyncedAppSettings(change, at);
    deps.broadcast.appSettings({ preferences: (change.preferences as Record<string, unknown> | undefined) ?? null, themes: change.themes ?? null });
  };

  const schedules = new SharedSchedules({
    schedules: deps.settingsStores.schedules!,
    places: deps.schedulePlaces,
    self: () => ({ id: state.deviceId(), name: state.deviceName() ?? syncComputerName() }),
    on: () => state.backend() !== null,
    folders: () => state.links().flatMap((l) => (l.path && l.how !== 'local-only' ? [l.path] : [])),
    changed: deps.schedulePlacesChanged,
  });

  const matches = new ProfileMatches({
    state,
    profiles: deps.profiles,
    stores: deps.settingsStores,
    home: deps.home,
    applyPreferences: (preferences, at) => applyAppSettings({ preferences }, at),
    canvases: () => (deps.canvasesFolder ? canvases.profileEntries() : []),
    changed: () => deps.broadcast.settingsChanged(),
  });

  const seshboard = new SeshboardSource({
    shared: schedules,
    stores: deps.settingsStores,
    projects: linker,
    appSettings: () => state.appSettings(),
    applyAppSettings,
    profiles: matches,
    appVersion: deps.appVersion,
    home: deps.home,
    changed: () => deps.broadcast.settingsChanged(),
  });

  // Your canvases: a project in a canvas's settings.json goes by the id the linker knows it by.
  const canvases = new CanvasSource({
    folder: () => deps.canvasesFolder?.() ?? null,
    projects: {
      idOf: (folder) => {
        const found = linker.idOf(folder);
        return found && found.rest === '' ? found.projectId : null;
      },
      folderOf: (projectId) => linker.pathOf(projectId),
    },
    trash,
    profiles: matches,
    changed: (folder) => deps.canvasesChanged?.(folder),
  });

  /**
   * Seshboard's settings as a line on Own keeps them: the same entries, without where a schedule runs (an own schedule
   * runs on its own device only) and with its real pause. One that comes in from another device's own version starts
   * paused here, so nothing starts running twice because of a copy.
   */
  const ownSeshboard = new SeshboardSource({
    shared: {
      toSync: ({ runsOn: _runsOn, ...schedule }) => schedule,
      fromSync: ({ runsOn: _runsOn, ...schedule }) => {
        const here = deps.settingsStores.schedules?.get(String(schedule.id));
        return here ? { ...schedule, paused: here.paused, pausedReason: here.pausedReason } : { ...schedule, paused: true, pausedReason: 'Copied from another device' };
      },
    },
    stores: deps.settingsStores,
    projects: linker,
    appSettings: () => state.appSettings(),
    applyAppSettings,
    profiles: matches,
    appVersion: deps.appVersion,
    home: deps.home,
    changed: () => deps.broadcast.settingsChanged(),
  });

  const personas = new PersonaSource({ store: () => deps.settingsStores.personas, changed: () => deps.broadcast.settingsChanged() });

  const personalMemory = () => new MemoryFolderSource({ prefix: PERSONAL_MEMORY, dir: () => deps.personalMemoryDir(), personal: true, home: deps.home, trash });
  const projectMemories = () => [...linker.linked()].map(([projectId, root]) => new MemoryFolderSource({ prefix: projectMemoryPrefix(projectId), dir: () => deps.projectMemoryDir(root), personal: false, home: deps.home, trash }));

  const sources = (all: boolean, picked?: Readonly<Record<string, string | null>>): ItemSource[] => {
    const what = state.what();
    const on = (group: SyncGroup) => all || what.groups[group];
    const out: ItemSource[] = [];
    const taken = new Set<string>();
    for (const entry of deps.profiles.exportEntries()) {
      const tool = entry.provider;
      // Vibe's files are its own journal format and are never read: like Antigravity, nothing of a profile syncs yet.
      if (tool === 'antigravity' || tool === 'vibe' || !on(tool)) continue;
      const syncAs = matches.nameOf(entry.id, picked);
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
          trash,
          marketplaces: tool === 'claude',
          profileName: entry.name,
          ...(tool === 'codex' ? { busy: async () => (deps.codexBusy ?? codexLocked)(home) } : {}),
        }),
      );
    }
    if (on('memory')) out.push(personalMemory());
    if (on('projectMemory')) out.push(...projectMemories());
    if (on('seshboard')) out.push(seshboard, schedules, personas);
    if (on('canvases') && deps.canvasesFolder) out.push(canvases);
    return out;
  };

  const service = new SyncService({
    dataDir: deps.dataDir,
    cloneDir: join(deps.seshboardHome, 'sync'),
    state,
    linker,
    vault,
    sources: (picked) => sources(false, picked),
    matches,
    allSources: () => sources(true),
    partOn: (id) => state.what().parts[partOf(id).key] !== false,
    lines: {
      of: lineOf,
      modes: () => lineModes(state.what()),
      sources: () => [ownSeshboard, personas, ...(deps.canvasesFolder ? [canvases] : []), personalMemory(), ...projectMemories()],
    },
    schedules,
    appVersion: deps.appVersion,
    defaultDeviceName: syncComputerName(),
    log: deps.log,
    changed: deps.broadcast.changed,
    applied: deps.broadcast.applied,
    gh: deps.gh,
    env: deps.env,
    ...deps.service,
  });

  /** Seshboard's lines for Settings › Sync and backup › Shared or own. */
  const linesInfo = async (join?: Parameters<SyncService['lines']>[0]): Promise<SyncLinesInfo> => {
    const devices = await service.lines(join);
    const counts = new Map<string, number>();
    for (const [prefix, c] of await service.counts()) {
      for (const item of prefix === SHARED_SCHEDULE ? [] : c.items) {
        const line = lineOf(item.id);
        if (line) counts.set(line, (counts.get(line) ?? 0) + 1);
      }
    }
    const what = state.what();
    const lines = SYNC_LINES.map(({ key, label, suggest }) => ({ key, label, count: counts.get(key) ?? 0, mode: lineMode(what, key), suggest: suggest ?? null }));
    return { lines, devices, offer: state.backend() && !state.ownOffered() ? lines.filter((l) => l.mode === 'off' && l.count > 0).map((l) => l.key) : [] };
  };

  const whatInfo = async (): Promise<SyncWhatInfo> => {
    const what = state.what();
    const counts = await service.counts();
    // A tool's group shows only when Seshboard has a profile of that tool here: no Codex profile, no Codex group.
    const configured = new Set<string>(deps.profiles.exportEntries().map((e) => e.provider));
    const groups = SYNC_GROUPS.filter((group) => toolShown(group, configured)).map((group) => {
      const parts = new Map<string, { key: string; label: string; count: number; bytes: number; enabled: boolean }>();
      let items = 0;
      let bytes = 0;
      let held = 0;
      for (const [prefix, c] of counts) {
        // Where a schedule runs goes with the schedule: not an item of its own to count.
        if (groupOf(prefix) !== group || prefix === SHARED_SCHEDULE) continue;
        items += c.items.length;
        held += c.held.length;
        for (const item of c.items) {
          bytes += item.bytes;
          const { key, label } = partOf(item.id);
          const part = parts.get(key) ?? { key, label, count: 0, bytes: 0, enabled: what.parts[key] !== false };
          part.count++;
          part.bytes += item.bytes;
          parts.set(key, part);
        }
      }
      if (group === 'seshboard') {
        // Every line of Seshboard's, in a fixed order: one with nothing in it yet can still be switched off.
        const all = Object.entries(SESHBOARD_PARTS).map(([kind, label]) => parts.get(`seshboard:${kind}`) ?? { key: `seshboard:${kind}`, label, count: 0, bytes: 0, enabled: what.parts[`seshboard:${kind}`] !== false });
        return { group, enabled: what.groups[group], items, bytes, held, parts: all.map((part) => ({ ...part, mode: lineMode(what, part.key) })) };
      }
      // Memory and your canvases are a line each, also with nothing in them yet.
      const line = SYNC_LINES.find((l) => l.group === group);
      if (line) return { group, enabled: what.groups[group], items, bytes, held, parts: [{ ...(parts.get(line.key) ?? { key: line.key, count: 0, bytes: 0, enabled: what.parts[line.key] !== false }), label: line.label, mode: lineMode(what, line.key) }] };
      return { group, enabled: what.groups[group], items, bytes, held, parts: [...parts.values()] };
    });
    const profiles = deps.profiles.exportEntries().map((e) => ({
      profileId: e.id,
      provider: e.provider,
      name: e.name,
      // Antigravity's and Vibe's files never sync (their own formats): the name is only for items that use the profile.
      syncAs: matches.nameOf(e.id),
      folder: e.provider === 'claude' ? deps.profiles.runtime(e.id).configDir : e.dir,
      builtIn: e.dir === null,
    }));
    const all = [...counts.values()];
    return { groups, profiles, held: all.flatMap((c) => c.held.map(({ id, label, reason }) => ({ id, label, reason }))), tokens: all.flatMap((c) => c.tokens) };
  };

  const handlers: Pick<
    Handlers<Contract>,
    | 'sync.status'
    | 'sync.checkGit'
    | 'sync.preview'
    | 'sync.profiles'
    | 'sync.previewMatch'
    | 'sync.setMatch'
    | 'sync.keepAccounts'
    | 'sync.setUp'
    | 'sync.now'
    | 'sync.includeHeld'
    | 'sync.turnOff'
    | 'sync.unlock'
    | 'sync.changePassphrase'
    | 'sync.devices'
    | 'sync.renameDevice'
    | 'sync.removeDevice'
    | 'sync.projects'
    | 'sync.linkProject'
    | 'sync.unlinkProject'
    | 'sync.keepProjectHere'
    | 'sync.syncWithoutRemote'
    | 'sync.activity'
    | 'sync.history'
    | 'sync.restore'
    | 'sync.resolveCanvas'
    | 'sync.what'
    | 'sync.setWhat'
    | 'sync.lines'
    | 'sync.linesShared'
    | 'sync.copyOwn'
    | 'sync.declineOwn'
    | 'sync.setAppSettings'
    | 'sync.prepareEncryption'
    | 'sync.newRecoveryKey'
    | 'sync.restoreMine'
  > = {
    'sync.status': () => service.status(),
    'sync.checkGit': ({ url }) => service.checkGit(url),
    'sync.preview': ({ backend, unlock, profiles, modes }) => service.preview(backend, unlock, profiles, modes),
    'sync.profiles': ({ join }) => service.profiles(join),
    'sync.previewMatch': ({ profileId, to }) => service.previewMatch(profileId, to),
    'sync.setMatch': ({ profileId, to, mode }) => service.setMatch(profileId, to, mode),
    'sync.keepAccounts': ({ key }) => service.keepAccounts(key),
    'sync.setUp': (params) => {
      // Setting up shows Shared, Own and Off: nothing to ask later.
      state.setOwnOffered();
      return service.setUp({ backend: params.backend, mode: params.mode, encryption: params.encryption, unlock: params.unlock, ...(params.deviceName ? { deviceName: params.deviceName } : {}) });
    },
    'sync.includeHeld': ({ itemId }) => service.includeHeld(itemId),
    'sync.now': async () => {
      await service.syncNow('now');
      return {};
    },
    'sync.turnOff': async () => {
      const status = await service.turnOff();
      schedules.alone();
      return status;
    },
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
    'sync.removeDevice': async ({ deviceId }) => {
      await service.removeDevice(deviceId);
      return {};
    },
    'sync.projects': async ({ scan }) => ({ projects: scan ? await service.scanProjects() : service.projects() }),
    'sync.linkProject': async ({ projectId, path }) => {
      linker.link(projectId, await folderForProject(projectId, path));
      service.projectsChanged();
      return {};
    },
    'sync.unlinkProject': ({ projectId }) => {
      linker.unlink(projectId);
      service.projectsChanged();
      return {};
    },
    'sync.keepProjectHere': ({ projectId, path }) => {
      linker.keepHere(projectId, path);
      service.projectsChanged();
      return {};
    },
    'sync.syncWithoutRemote': ({ path }) => {
      const projectId = linker.syncWithoutRemote(path);
      service.projectsChanged();
      return { projectId };
    },
    'sync.prepareEncryption': ({ passphrase }) => service.prepareEncryption(passphrase),
    'sync.newRecoveryKey': ({ current }) => service.newRecoveryKey(current),
    'sync.restoreMine': async ({ itemId }) => {
      await service.restoreMine(itemId);
      return {};
    },
    'sync.activity': ({ limit }) => ({ entries: service.activity(limit) }),
    'sync.history': ({ itemId }) => ({ versions: service.history(itemId) }),
    'sync.restore': async ({ itemId, version }) => {
      await service.restore(itemId, version);
      return {};
    },
    'sync.resolveCanvas': ({ itemId, choice }) => service.resolveCanvas(itemId, choice),
    'sync.what': () => whatInfo(),
    'sync.lines': ({ join }) => linesInfo(join),
    'sync.linesShared': ({ lines }) => service.linesShared(lines, (id) => deps.settingsStores.schedules?.get(id)?.paused ?? false),
    'sync.copyOwn': async ({ deviceId, lines }) => service.copyOwn(deviceId, lines, () => state.setWhat(withLineModes(state.what(), Object.fromEntries(lines.map((key) => [key, 'own' as const]))))),
    'sync.declineOwn': () => {
      state.setOwnOffered();
      return {};
    },
    'sync.setWhat': async ({ groups, profiles, parts, modes, back }) => {
      const what = state.what();
      // While sync is on, a match changes with a backup and a first sync of its own (`sync.setMatch`).
      if (state.backend() && Object.entries(profiles ?? {}).some(([id, name]) => matches.nameOf(id) !== name)) throw new RpcError('INVALID', 'Match the profile in Settings › Sync and backup › Profiles.');
      const next = withLineModes({ ...what, groups: { ...what.groups, ...groups }, profiles: { ...what.profiles, ...profiles }, parts: { ...what.parts, ...parts } }, modes);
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
      // A line Shared again: what changed here meanwhile was for this device only, so `back` says which version wins.
      const again = new Set(SYNC_LINES.flatMap(({ key }) => (lineMode(what, key) !== 'shared' && lineMode(next, key) === 'shared' ? [key] : [])));
      await service.changeWhat(() => state.setWhat(next), again.size ? (id) => again.has(partOf(id).key) : null, back);
      if (Object.keys(modes).length) state.setOwnOffered();
      service.queue('what', 0);
      return whatInfo();
    },
    'sync.setAppSettings': ({ preferences, themes }) => {
      if (state.reportAppSettings(preferences, themes)) service.queue('preferences');
      return {};
    },
  };

  return { service, handlers, state, linker, schedules };
}

/** Requests after which a sync runs a moment later: they save something that syncs, with no event in SYNC_AFTER_EVENTS. */
export const SYNC_AFTER_REQUESTS = [
  'savedPrompts.save',
  'savedPrompts.delete',
  'savedPrompts.move',
  'later.add',
  'later.remove',
  'later.reorder',
  'later.update',
  'later.start',
  'browser.profiles.create',
  'browser.profiles.update',
  'browser.profiles.delete',
  'browser.bookmarks.save',
  'browser.bookmarks.remove',
  'browser.favorites.save',
  'browser.favorites.remove',
  'pipelines.showBuiltIns',
  'projects.setCloneSettings',
] as const;

/** Broadcast events after which a sync runs a moment later: Seshboard saved something that syncs. */
export const SYNC_AFTER_EVENTS: ReadonlySet<string> = new Set(['memory.changed', 'actions.changed', 'profiles.changed', 'schedules.changed', 'triggers.changed', 'pipelines.changed', 'projects.changed']);
