import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach } from 'vitest';
import { ActionStore } from '../actions/actionStore.ts';
import { BrowserBookmarks } from '../browser/bookmarks.ts';
import { BrowserFavorites } from '../browser/favorites.ts';
import { BrowserProfiles } from '../browser/profiles.ts';
import { createAppStateStore } from '../db/appState.ts';
import { openCacheDatabase, type CacheDatabase } from '../db/database.ts';
import { LaterStore } from '../later/laterStore.ts';
import { PipelineStore } from '../pipelines/pipelineStore.ts';
import { ProfileStore } from '../profiles/profileStore.ts';
import { ProjectRegistry } from '../projects/projectRegistry.ts';
import { PersonaStore } from '../personas/personaStore.ts';
import { SavedPromptStore } from '../prompts/savedPromptStore.ts';
import { SchedulePlaces } from '../schedules/schedulePlaces.ts';
import { ScheduleStore } from '../schedules/scheduleStore.ts';
import { AutomationSettingsStore } from '../triggers/automationSettings.ts';
import { CleanupStore } from '../worktreeCleanup/cleanupStore.ts';
import { TriggerStore } from '../triggers/triggerStore.ts';
import { lineMode } from './syncLines.ts';
import { SyncStore, plainCodec } from './syncStore.ts';
import { createSync } from './syncWiring.ts';

/* Simulated computers for the sync tests: each with its own home folder, data and stores, through the real wiring. */

const caches: CacheDatabase[] = [];
const dirs: string[] = [];
const closers: Array<() => void> = [];
afterEach(() => {
  closers.splice(0).forEach((close) => close());
  caches.splice(0).forEach((c) => c.close());
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
});
export const tempDir = (name: string) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `seshboard-sync-${name}-`)));
  dirs.push(dir);
  return dir;
};
export const write = (path: string, text: string, at?: number) => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
  if (at !== undefined) utimesSync(path, new Date(at), new Date(at));
};
export const read = (path: string) => readFileSync(path, 'utf8');

interface Options {
  /** More Claude profiles: name → folder in the home folder. */
  profiles?: Record<string, string>;
  /** Accounts by folder in the home folder (`.claude` is the built-in profile). */
  accounts?: Record<string, string>;
  now?: () => number;
}

/** A computer with its own home folder, data and profiles, against a shared sync folder. */
export function computer(name: string, options: Options = {}) {
  const data = tempDir(`data-${name}`);
  const home = tempDir(`home-${name}`);
  const claude = join(home, '.claude');
  mkdirSync(claude, { recursive: true });
  const cache = openCacheDatabase(join(data, 'cache.sqlite'));
  caches.push(cache);
  const appState = createAppStateStore(cache.db);
  // `fromEnv`: the login file is read in the folder itself, never in the real home folder.
  const profiles = new ProfileStore(cache.db, appState, { configDir: claude, fromEnv: true });
  const ids: Record<string, string> = { Personal: 'default' };
  for (const [profile, folder] of Object.entries(options.profiles ?? {})) ids[profile] = profiles.add(profile, 'blue', join(home, folder));
  for (const [folder, uuid] of Object.entries(options.accounts ?? {})) write(join(home, folder, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: uuid, organizationUuid: `org-${uuid}`, emailAddress: `${uuid}@example.com` } }));
  let synced: ReturnType<typeof createSync> | null = null;
  const schedulePlaces = new SchedulePlaces(cache.db, { self: () => ({ id: synced?.state.deviceId() ?? name, name }), shared: (folder) => synced?.state.backend() != null && lineMode(synced.state.what(), 'seshboard:schedule') === 'shared' && synced.linker.idOf(folder) !== null, ...(options.now ? { now: options.now } : {}) });
  const settingsStores = {
    db: cache.db,
    appState,
    profiles,
    projects: new ProjectRegistry(cache.db, join(data, 'icons')),
    actions: new ActionStore(cache.db),
    schedules: new ScheduleStore(cache.db, options.now ?? Date.now, schedulePlaces),
    triggers: new TriggerStore(cache.db),
    automation: new AutomationSettingsStore(cache.db),
    worktreeCleanup: new CleanupStore(cache.db),
    pipelines: new PipelineStore(cache.db),
    prompts: new SavedPromptStore(cache.db),
    personas: new PersonaStore(cache.db),
    later: new LaterStore(cache.db),
    browser: { profiles: new BrowserProfiles(cache.db), bookmarks: new BrowserBookmarks(cache.db), favorites: new BrowserFavorites(cache.db) },
  };
  const removed = join(data, 'Trash');
  const project = join(home, 'app');
  mkdirSync(project, { recursive: true });
  mkdirSync(join(home, 'canvases'), { recursive: true });
  const sync = createSync({
    dataDir: data,
    seshboardHome: join(home, '.seshboard'),
    db: cache.db,
    home,
    profiles,
    personalMemoryDir: () => join(data, 'memory'),
    projectMemoryDir: () => join(data, 'project-memory'),
    canvasesFolder: () => join(home, 'canvases'),
    knownFolders: () => [],
    settingsStores,
    schedulePlaces,
    schedulePlacesChanged: () => {},
    appVersion: '1.7.0',
    gh: null,
    env: async () => ({}),
    log: () => {},
    broadcast: { changed: () => {}, applied: () => {}, appSettings: () => {}, settingsChanged: () => {} },
    trash: async (paths) => {
      mkdirSync(removed, { recursive: true });
      for (const p of paths) renameSync(p, join(removed, `${Date.now()}-${Math.random()}-${basename(p)}`));
    },
    service: { manual: true, defaultDeviceName: name, scryptCost: { N: 2 ** 10, r: 8, p: 1 }, ...(options.now ? { now: options.now } : {}) },
  });
  synced = sync;
  // The project is the same one everywhere, without a repository of its own.
  sync.state.link('github.com/me/app', project, 'manual');
  closers.push(() => sync.service.close());
  const schedule = (scheduleName: string, profileId: string | null) =>
    settingsStores.schedules.save({ name: scheduleName, draft: { cwd: project, prompt: 'Look', profileId } as never, rule: { kind: 'daily', time: '09:00' } as never, missed: 'skip', paused: false } as never);
  return {
    name,
    home,
    claude,
    data,
    project,
    profiles,
    ids,
    stores: settingsStores,
    removed,
    schedule,
    ...sync,
    join: (shared: string, mode: 'merge' | 'replace' = 'merge') => sync.service.setUp({ backend: { kind: 'folder', path: shared } as never, mode }),
    sync: () => sync.service.syncNow(),
    profileOf: (id: string) => settingsStores.schedules.get(id)?.draft.profileId ?? null,
    issues: () => sync.service.status().issues,
  };
}
export type Computer = ReturnType<typeof computer>;

export const location = () => join(tempDir('cloud'), 'sync');
export const storeOf = (shared: string) => new SyncStore(shared, plainCodec);
export const itemOf = (shared: string, id: string) => storeOf(shared).readItems().items.get(id);
/** Every file of the sync with its text, to see that a sync with nothing changed writes nothing. */
export const snapshot = (dir: string): string => readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile()).map((e) => `${join(e.parentPath, e.name)}\n${read(join(e.parentPath, e.name))}`).sort().join('\n');
/** A few rounds on each, until nothing moves any more. */
export const settle = async (...all: Computer[]) => {
  for (let round = 0; round < 3; round++) for (const c of all) await c.sync();
};

/** A bare repository on this computer, as the place the computers sync to. */
export const bare = () => {
  const url = join(tempDir('remote'), 'sync.git');
  execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', url]);
  return url;
};
export const git = (url: string, ...args: string[]) => execFileSync('git', ['-C', url, ...args], { encoding: 'utf8' }).trim();
/** Every file of the repository's last commit, as text. */
export const repoText = (url: string) => git(url, 'grep', '-h', '-a', '', 'HEAD');
