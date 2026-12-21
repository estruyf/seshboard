import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

/**
 * Tests that push and pull through real Git repositories: 1-2s here, past the 5s default on a busy CI runner. Windows
 * runners can also hold up one git command for half a minute.
 */
const GIT = { timeout: process.platform === 'win32' ? 180_000 : 30_000 };
import { ProjectAction, TriggerSettings, type SyncApplied, type SyncStatus } from '@seshboard/protocol';
import { ActionStore } from '../actions/actionStore.ts';
import { createAppStateStore } from '../db/appState.ts';
import { openCacheDatabase, type CacheDatabase } from '../db/database.ts';
import { memoryDirFor } from '../memory/folders.ts';
import { importLine, tildePath, withBlock } from '../memory/personal.ts';
import { CODEX_MARKERS } from '../memory/sharedMemory.ts';
import { PipelineStore } from '../pipelines/pipelineStore.ts';
import { ProfileStore } from '../profiles/profileStore.ts';
import { ProjectRegistry } from '../projects/projectRegistry.ts';
import { ScheduleStore } from '../schedules/scheduleStore.ts';
import { TriggerStore } from '../triggers/triggerStore.ts';
import { AutomationSettingsStore } from '../triggers/automationSettings.ts';
import { CleanupStore } from '../worktreeCleanup/cleanupStore.ts';
import { PERSONAL_MEMORY, projectMemoryPrefix, toolPrefix } from './itemIds.ts';
import { CLAUDE_ENTRIES, CODEX_ENTRIES, ToolFilesSource, type ItemSource } from './itemSources.ts';
import { MemoryFolderSource } from './memoryItems.ts';
import { folderForProject, ProjectLinker } from './projectLinker.ts';
import { partOf, toolShown } from './syncWiring.ts';
import { SecretVault, memoryBridge } from './secretVault.ts';
import { SeshboardSource } from './seshboardItems.ts';
import { SavedPromptStore } from '../prompts/savedPromptStore.ts';
import { LaterStore } from '../later/laterStore.ts';
import { BrowserProfiles } from '../browser/profiles.ts';
import { BrowserBookmarks } from '../browser/bookmarks.ts';
import { BrowserFavorites } from '../browser/favorites.ts';
import { CanvasSource } from './canvasItems.ts';
import { SECRET_PLACEHOLDER } from './syncSecrets.ts';
import { SyncService } from './syncService.ts';
import { moveClone } from './backends.ts';
import { SyncStateStore } from './syncState.ts';

const CHEAP = { N: 2 ** 10, r: 8, p: 1 };

// The sync's commits follow the person's own Git signing setup: these tests run without the developer's, so nothing
// here asks gpg or 1Password to sign (gitSigning.test.ts tests signing with a key of its own).
const gitConfigBefore = { GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM };
let gitConfigDir = '';
beforeAll(() => {
  const dir = (gitConfigDir = mkdtempSync(join(tmpdir(), 'sb-sync-gitconfig-')));
  writeFileSync(join(dir, 'gitconfig'), '');
  process.env.GIT_CONFIG_GLOBAL = join(dir, 'gitconfig');
  process.env.GIT_CONFIG_NOSYSTEM = '1';
});
afterAll(() => {
  rmSync(gitConfigDir, { recursive: true, force: true });
  for (const [key, value] of Object.entries(gitConfigBefore)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});
const dirs: string[] = [];
const caches: CacheDatabase[] = [];
const services: SyncService[] = [];
afterEach(() => {
  services.splice(0).forEach((s) => s.close());
  caches.splice(0).forEach((c) => c.close());
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
});
const tempDir = (name = 'sync') => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `seshboard-${name}-`)));
  dirs.push(dir);
  return dir;
};
const write = (path: string, text: string, at?: number) => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
  if (at !== undefined) utimesSync(path, new Date(at), new Date(at));
};
const read = (path: string) => readFileSync(path, 'utf8');
const gitIn = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
/** Every file under a folder, with its text (to check nothing secret or readable is there). */
const allText = (dir: string): string => {
  let out = '';
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out += entry.name === '.git' ? '' : allText(path);
    else out += `${path}\n${read(path)}\n`;
  }
  return out;
};

/** A repository with a remote (never reached): a project as another device would have cloned it. */
function repo(remotes: Record<string, string>, parent = tempDir('repo')): string {
  const root = join(parent, 'app');
  mkdirSync(root, { recursive: true });
  gitIn(root, 'init', '--quiet');
  for (const [name, url] of Object.entries(remotes)) gitIn(root, 'remote', 'add', name, url);
  return root;
}

interface DeviceOptions {
  platform?: NodeJS.Platform;
  /** Extra Claude profiles: sync as name → its config folder. */
  claudeProfiles?: Record<string, string>;
  codex?: { syncAs: string; home: string; busy: () => boolean };
  seshboard?: boolean;
  /** What to sync's lines turned off here (part keys). */
  partsOff?: string[];
  /** Your canvases, in `canvases` in the device's home folder. */
  canvases?: boolean;
  /** Each status the service sends out (`sync.changed`). */
  changed?: (status: SyncStatus) => void;
}

/** One device: its own config folders, data folder, SQLite file and keychain, against a shared sync location. */
function device(name: string, options: DeviceOptions = {}) {
  const data = tempDir(`data-${name}`);
  const home = tempDir(`home-${name}`);
  const claude = join(home, '.claude');
  mkdirSync(claude, { recursive: true });
  const personal = join(data, 'memory');
  mkdirSync(personal, { recursive: true });
  const cache = openCacheDatabase(join(data, 'cache.sqlite'));
  caches.push(cache);
  const state = new SyncStateStore(cache.db);
  const folders: string[] = [];
  const linker = new ProjectLinker({ state, knownFolders: () => folders });
  const bridge = memoryBridge();
  const vault = new SecretVault(bridge);
  // The Trash, as main's shell.trashItem would: moved out of the way.
  const removedDir = join(data, 'Trash');
  const trash = async (paths: string[]) => {
    mkdirSync(removedDir, { recursive: true });
    for (const p of paths) renameSync(p, join(removedDir, `${Date.now()}-${basename(p)}`));
  };
  const appState = createAppStateStore(cache.db);
  const stores = {
    db: cache.db,
    appState,
    profiles: new ProfileStore(cache.db, appState, { configDir: claude, fromEnv: false }),
    projects: new ProjectRegistry(cache.db, join(data, 'icons')),
    actions: new ActionStore(cache.db),
    schedules: new ScheduleStore(cache.db),
    triggers: new TriggerStore(cache.db),
    automation: new AutomationSettingsStore(cache.db),
    worktreeCleanup: new CleanupStore(cache.db),
    pipelines: new PipelineStore(cache.db),
    prompts: new SavedPromptStore(cache.db),
    later: new LaterStore(cache.db),
    browser: { profiles: new BrowserProfiles(cache.db), bookmarks: new BrowserBookmarks(cache.db), favorites: new BrowserFavorites(cache.db) },
  };
  const claudeProfiles: Record<string, string> = { personal: claude, ...(options.claudeProfiles ?? {}) };
  const canvases = join(home, 'canvases');
  const canvasSource = new CanvasSource({
    folder: () => (mkdirSync(canvases, { recursive: true }), canvases),
    projects: {
      idOf: (folder) => {
        const found = linker.idOf(folder);
        return found && found.rest === '' ? found.projectId : null;
      },
      folderOf: (id) => linker.pathOf(id),
    },
    trash,
    changed: () => {},
  });
  const sources = (): ItemSource[] => [
    ...Object.entries(claudeProfiles).map(
      ([syncAs, dir]) => new ToolFilesSource({ prefix: toolPrefix('claude', syncAs), provider: 'claude', profileId: syncAs, home: dir, entries: CLAUDE_ENTRIES, vault, trash, marketplaces: true }),
    ),
    ...(options.codex
      ? [new ToolFilesSource({ prefix: toolPrefix('codex', options.codex.syncAs), provider: 'codex', profileId: 'codex', home: options.codex.home, entries: CODEX_ENTRIES, vault, trash, busy: async () => options.codex!.busy() })]
      : []),
    new MemoryFolderSource({ prefix: PERSONAL_MEMORY, dir: () => personal, personal: true, home, trash }),
    ...[...linker.linked()].map(([id, path]) => new MemoryFolderSource({ prefix: projectMemoryPrefix(id), dir: () => memoryDirFor(claude, path), personal: false, home, trash })),
    ...(options.canvases ? [canvasSource] : []),
    ...(options.seshboard ? [new SeshboardSource({ stores, projects: linker, appSettings: () => state.appSettings(), applyAppSettings: (change, at) => state.applySyncedAppSettings(change, at), appVersion: '1.6.0', home, changed: () => {} })] : []),
  ];
  const applied: SyncApplied[] = [];
  const service = new SyncService({
    dataDir: data,
    state,
    linker,
    vault,
    sources,
    appVersion: '1.6.0',
    platform: options.platform ?? 'darwin',
    defaultDeviceName: name,
    log: () => {},
    changed: options.changed ?? (() => {}),
    applied: (summary) => applied.push(summary),
    manual: true,
    scryptCost: CHEAP,
    gh: null,
    partOn: (id) => !(options.partsOff ?? []).includes(partOf(id).key),
  });
  services.push(service);
  return { name, data, home, claude, personal, state, folders, linker, service, stores, bridge, applied, removedDir, canvases };
}

const memory = (name: string, description: string, body: string) => `---\nname: ${name}\ndescription: ${description}\nmetadata:\n  type: user\n---\n\n${body}\n`;

describe('device sync through a folder', () => {
  it('sets up, joins with Merge, and keeps each device’s own memory block, paths and tokens', async () => {
    const shared = join(tempDir('cloud'), 'Seshboard Sync');
    const mac = device('MacBook');
    const pc = device('Desk PC', { platform: 'win32' });
    write(join(mac.claude, 'CLAUDE.md'), withBlock('# Mine\n\nBe brief.\n', importLine(mac.personal, mac.home)), 2_000_000);
    write(join(mac.claude, 'skills', 'review', 'SKILL.md'), '---\nname: review\n---\nReview it.\n');
    write(join(mac.claude, 'skills', 'review', 'logo.png'), '\u0000PNG');
    write(join(mac.claude, 'settings.json'), JSON.stringify({ model: 'opus', env: { GITHUB_TOKEN: 'ghp_abcdefghijklmnopqrstuvwxyz0123456789' } }, null, 2));
    write(join(mac.personal, 'prefs.md'), memory('prefs', 'How I like answers', 'Short ones.'));
    write(join(mac.personal, 'MEMORY.md'), `- [prefs](~/whatever/prefs.md) — How I like answers\n`);

    await mac.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    expect(mac.service.status()).toMatchObject({ state: 'idle', encrypted: false });
    const synced = allText(shared);
    // Tokens and Seshboard's own block never leave the device; binary files don't sync.
    expect(synced).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123456789');
    expect(synced).not.toContain('switchboard:memory');
    expect(synced).not.toContain('logo.png');
    expect(synced).toContain('Be brief.');

    // The PC has its own older CLAUDE.md and memory block.
    write(join(pc.claude, 'CLAUDE.md'), withBlock('# Old\n', importLine(pc.personal, pc.home)), 1_000_000);
    const preview = await pc.service.preview({ kind: 'folder', path: shared }, null);
    expect(preview.different).toEqual([{ id: 'claude/personal/CLAUDE.md', label: 'CLAUDE.md', newer: 'synced' }]);
    expect(preview.incoming.map((i) => i.label).sort()).toEqual(['prefs.md', 'settings.json', 'skills/review']);
    expect(preview.devices).toEqual(['MacBook']);

    await pc.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge', deviceName: 'Desk PC' });
    const claudeMd = read(join(pc.claude, 'CLAUDE.md'));
    expect(claudeMd).toContain('Be brief.');
    // Its own block, with its own path.
    expect(claudeMd).toContain(importLine(pc.personal, pc.home));
    expect(claudeMd).not.toContain(importLine(mac.personal, mac.home));
    expect(read(join(pc.claude, 'skills', 'review', 'SKILL.md'))).toBe('---\nname: review\n---\nReview it.\n');
    // MEMORY.md is written here from the files, linking them by this device's path.
    expect(read(join(pc.personal, 'MEMORY.md'))).toBe(`- [prefs](${tildePath(join(pc.personal, 'prefs.md'), pc.home)}) — How I like answers\n`);
    // No token for GITHUB_TOKEN here: the placeholder, and a thing to fix on this device.
    expect(JSON.parse(read(join(pc.claude, 'settings.json'))).env.GITHUB_TOKEN).toBe(SECRET_PLACEHOLDER);
    expect(pc.service.status().issues.map((i) => i.kind)).toContain('missingToken');
    expect(pc.applied[0]).toMatchObject({ devices: ['MacBook'], restart: [{ provider: 'claude', profileId: 'personal' }] });

    // Nothing syncs back and forth: a second round on each changes nothing.
    const before = allText(shared).replace(/"lastSyncedAt": \d+/g, '');
    await pc.service.syncNow();
    await mac.service.syncNow();
    expect(allText(shared).replace(/"lastSyncedAt": \d+/g, '')).toBe(before);
    expect(read(join(mac.claude, 'settings.json'))).toContain('ghp_abcdefghijklmnopqrstuvwxyz0123456789');

    expect(pc.service.devices()).toMatchObject([
      { name: 'Desk PC', os: 'windows', thisDevice: true, appVersion: '1.6.0' },
      { name: 'MacBook', os: 'macos', thisDevice: false },
    ]);
    expect(pc.service.devices()[0]!.lastSyncedAt).toBeGreaterThan(0);
  });

  it('deletes with a tombstone, settles a clash by the newer change, keeps history, and restores', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A');
    const b = device('B');
    write(join(a.claude, 'agents', 'helper.md'), 'help\n');
    write(join(a.personal, 'prefs.md'), memory('prefs', 'd', 'one'), 1_000);
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    expect(existsSync(join(b.claude, 'agents', 'helper.md'))).toBe(true);

    // Deleted on A: taken off B, to the Trash (never deleted outright).
    rmSync(join(a.claude, 'agents', 'helper.md'));
    await a.service.syncNow();
    await b.service.syncNow();
    expect(existsSync(join(b.claude, 'agents', 'helper.md'))).toBe(false);
    expect(allText(b.removedDir)).toContain('help');

    // Both change prefs.md before syncing: B's change is the later one and wins on both.
    write(join(a.personal, 'prefs.md'), memory('prefs', 'd', 'from A'), 5_000);
    write(join(b.personal, 'prefs.md'), memory('prefs', 'd', 'from B'), 9_000);
    await a.service.syncNow();
    await b.service.syncNow();
    await a.service.syncNow();
    expect(read(join(a.personal, 'prefs.md'))).toContain('from B');
    expect(read(join(b.personal, 'prefs.md'))).toContain('from B');
    const history = a.service.history('memory/personal/prefs.md');
    expect(history[0]).toMatchObject({ current: true, device: 'B' });
    const fromA = a.service.history('memory/personal/prefs.md').find((h) => !h.current && h.device === 'A' && h.updatedAt === 5_000);
    expect(fromA).toBeDefined();

    // Restore A's version: it is the current one again, everywhere.
    await a.service.restore('memory/personal/prefs.md', fromA!.version);
    expect(read(join(a.personal, 'prefs.md'))).toContain('from A');
    await b.service.syncNow();
    expect(read(join(b.personal, 'prefs.md'))).toContain('from A');
    expect(b.service.activity(50).map((e) => e.kind)).toContain('imported');
  });

  it('holds a memory with a token back on this device, and lists it to fix', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A');
    write(join(a.personal, 'keys.md'), memory('keys', 'd', 'my key is sk-ant-api03-abcdefghijklmnopqrstuvwxyz'));
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    expect(allText(shared)).not.toContain('sk-ant-api03');
    expect(a.service.status().issues).toMatchObject([{ kind: 'heldItem', itemId: 'memory/personal/keys.md' }]);
  });

  it('says where a held item looks like it has a secret, and syncs it once included, until it changes', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A');
    write(join(a.personal, 'db.md'), memory('db', 'd', 'Connect with password=Kq81vZ0pLm'));
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    const [issue] = a.service.status().issues;
    expect(issue).toMatchObject({ kind: 'heldItem', itemId: 'memory/personal/db.md', hits: [{ path: join(a.personal, 'db.md'), file: 'db.md', label: 'a password or token', excerpt: 'password=Kq8•••' }] });
    expect(allText(shared)).not.toContain('Kq81vZ0pLm');

    await a.service.includeHeld('memory/personal/db.md');
    expect(a.service.status().issues).toEqual([]);
    expect(allText(shared)).toContain('Kq81vZ0pLm');

    // A change asks again.
    write(join(a.personal, 'db.md'), memory('db', 'd', 'Connect with password=Kq81vZ0pLm2'));
    await a.service.syncNow();
    expect(a.service.status().issues).toMatchObject([{ kind: 'heldItem', itemId: 'memory/personal/db.md' }]);
  });

  it('leaves the Claude app’s own skills/synced folder out', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A');
    write(join(a.claude, 'skills', 'synced', 'abc', 'pdf', 'SKILL.md'), 'pdf\n');
    write(join(a.claude, 'skills', 'review', 'SKILL.md'), 'review\n');
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    expect(allText(shared)).toContain('review');
    expect(allText(shared)).not.toContain('pdf');
  });

  it('Replace with synced backs up first, then makes this device match', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A');
    const b = device('B');
    write(join(a.personal, 'shared.md'), memory('shared', 'd', 'from A'), 1_000);
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    write(join(b.personal, 'shared.md'), memory('shared', 'd', 'from B, newer'), 9_000);
    write(join(b.personal, 'mine.md'), memory('mine', 'd', 'only on B'));
    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'replace' });
    expect(read(join(b.personal, 'shared.md'))).toContain('from A');
    expect(existsSync(join(b.personal, 'mine.md'))).toBe(false);
    const backups = readdirSync(join(b.data, 'sync', 'backups'));
    expect(backups).toHaveLength(1);
    expect(read(join(b.data, 'sync', 'backups', backups[0]!))).toContain('only on B');
  });

  it('refuses a folder with other files in it', async () => {
    const shared = tempDir('cloud');
    write(join(shared, 'notes.txt'), 'mine');
    const a = device('A');
    expect(a.service.checkFolder(shared).problem).toMatch(/other files/);
    await expect(a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' })).rejects.toThrow(/other files/);
  });

  it('matches profiles by Sync as name, per tool, and writes Codex memories only while no Codex session runs', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const aWork = join(tempDir('work-a'), '.claude-work');
    const bWork = join(tempDir('work-b'), 'claude-work-profile');
    const aCodex = join(tempDir('codex-a'), '.codex');
    const bCodex = join(tempDir('codex-b'), '.codex');
    let codexBusy = true;
    const a = device('A', { claudeProfiles: { work: aWork }, codex: { syncAs: 'work', home: aCodex, busy: () => false } });
    const b = device('B', { claudeProfiles: { Work: bWork }, codex: { syncAs: 'work', home: bCodex, busy: () => codexBusy } });
    write(join(aWork, 'CLAUDE.md'), '# Work rules\n');
    write(join(aCodex, 'AGENTS.md'), '# Codex work rules\n');
    write(join(aCodex, 'memories', 'notes.md'), 'remember this\n');
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    // "Work" and "work" are the same name; a Codex profile only ever matches a Codex profile.
    expect(read(join(bWork, 'CLAUDE.md'))).toBe('# Work rules\n');
    expect(existsSync(join(b.claude, 'CLAUDE.md'))).toBe(false);
    expect(read(join(bCodex, 'AGENTS.md'))).toBe('# Codex work rules\n');
    expect(existsSync(join(bWork, 'AGENTS.md'))).toBe(false);
    // Codex is running on B's profile: its memories wait.
    expect(existsSync(join(bCodex, 'memories', 'notes.md'))).toBe(false);
    codexBusy = false;
    await b.service.syncNow();
    expect(read(join(bCodex, 'memories', 'notes.md'))).toBe('remember this\n');
  });
});

describe('device sync through Git', GIT, () => {
  function bareRepo(): string {
    const dir = join(tempDir('remote'), 'sync.git');
    execFileSync('git', ['init', '--quiet', '--bare', dir]);
    return dir;
  }

  it('syncs through a bare repository, waits offline, and settles a Git clash by the newer change', async () => {
    const url = bareRepo();
    const a = device('A');
    const b = device('B');
    write(join(a.personal, 'prefs.md'), memory('prefs', 'd', 'one'), 1_000);
    expect((await a.service.checkGit(url)).problem).toBeNull();
    await a.service.setUp({ backend: { kind: 'git', url }, mode: 'merge' });
    expect(gitIn(url, 'log', '--oneline', '--all')).toContain('A:');
    const check = await b.service.checkGit(url);
    expect(check).toMatchObject({ reachable: true, hasSync: true, encrypted: false, visibility: 'local' });
    await b.service.setUp({ backend: { kind: 'git', url }, mode: 'merge' });
    expect(read(join(b.personal, 'prefs.md'))).toContain('one');

    // B goes offline: its change is committed and waits.
    const bClone = join(b.data, 'sync', 'repo');
    gitIn(bClone, 'remote', 'set-url', 'origin', 'https://127.0.0.1:9/nowhere.git');
    write(join(b.personal, 'prefs.md'), memory('prefs', 'd', 'from B offline'), 5_000);
    await b.service.syncNow();
    expect(b.service.status()).toMatchObject({ state: 'offline', waiting: 1 });

    // Meanwhile A changes the same memory later, and pushes.
    write(join(a.personal, 'prefs.md'), memory('prefs', 'd', 'from A, later'), 8_000);
    await a.service.syncNow();

    // Back online: B's commit goes on top of A's; the clash on the item's file is settled by its timestamp, no conflict.
    gitIn(bClone, 'remote', 'set-url', 'origin', url);
    await b.service.syncNow();
    expect(b.service.status()).toMatchObject({ state: 'idle', waiting: 0 });
    expect(read(join(b.personal, 'prefs.md'))).toContain('from A, later');
    expect(existsSync(join(bClone, '.git', 'rebase-merge'))).toBe(false);
    expect(allText(bClone)).not.toContain('<<<<<<<');
    expect(b.service.history('memory/personal/prefs.md').some((h) => h.device === 'B' && h.updatedAt === 5_000)).toBe(true);
    await a.service.syncNow();
    expect(read(join(a.personal, 'prefs.md'))).toContain('from A, later');
    // Only Seshboard commits there, as itself.
    expect(gitIn(url, 'log', '--format=%an <%ae>', '--all').trim().split('\n')).toEqual(expect.arrayContaining(['Seshboard (A) <sync@seshboard.invalid>', 'Seshboard (B) <sync@seshboard.invalid>']));
    // A rename applies to the next commit.
    b.service.renameDevice('B renamed');
    write(join(b.personal, 'more.md'), memory('more', 'd', 'x'));
    await b.service.syncNow();
    expect(gitIn(url, 'log', '-1', '--format=%an', '--all').trim()).toBe('Seshboard (B renamed)');
  });

  it('encrypts every item, names files randomly, and opens with the passphrase or the recovery key', async () => {
    const url = bareRepo();
    const a = device('A');
    write(join(a.claude, 'CLAUDE.md'), '# A very particular instruction\n');
    write(join(a.personal, 'prefs.md'), memory('prefs', 'd', 'secretive preferences'));
    const setup = await a.service.setUp({ backend: { kind: 'git', url }, mode: 'merge', encryption: { passphrase: 'correct horse battery' } });
    expect(setup.recoveryKey).toMatch(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
    const clone = join(a.data, 'sync', 'repo');
    const text = allText(clone);
    expect(text).not.toContain('particular instruction');
    expect(text).not.toContain('secretive');
    expect(text).not.toContain('CLAUDE');
    // The README is there, and names nothing.
    expect(read(join(clone, 'README.md'))).toContain('This sync is encrypted');
    expect(readdirSync(join(clone, 'items')).every((f) => /^[0-9a-f]{32}\.json$/.test(f))).toBe(true);
    expect(JSON.parse(read(join(clone, 'keyfile.json')))).toMatchObject({ kind: 'seshboard-sync-keyfile', format: 1 });

    const b = device('B');
    await expect(b.service.preview({ kind: 'git', url }, null)).rejects.toMatchObject({ code: 'LOCKED' });
    await expect(b.service.setUp({ backend: { kind: 'git', url }, mode: 'merge', unlock: { passphrase: 'wrong one' } })).rejects.toMatchObject({ code: 'WRONG_PASSPHRASE' });
    await b.service.setUp({ backend: { kind: 'git', url }, mode: 'merge', unlock: { recoveryKey: setup.recoveryKey! } });
    expect(read(join(b.claude, 'CLAUDE.md'))).toBe('# A very particular instruction\n');
    // The data key is kept in this device's keychain (main's safeStorage), never in the sync.
    expect([...b.bridge.values.keys()].some((k) => k.startsWith('sync-data-key:'))).toBe(true);

    // A new passphrase: devices that have the key go on; a new one joins with the new passphrase.
    await a.service.changePassphrase({ passphrase: 'correct horse battery' }, 'a whole new passphrase');
    write(join(a.claude, 'CLAUDE.md'), '# Changed after the new passphrase\n', Date.now() + 1000);
    await a.service.syncNow();
    await b.service.syncNow();
    expect(read(join(b.claude, 'CLAUDE.md'))).toBe('# Changed after the new passphrase\n');
    const c = device('C');
    await expect(c.service.setUp({ backend: { kind: 'git', url }, mode: 'merge', unlock: { passphrase: 'correct horse battery' } })).rejects.toMatchObject({ code: 'WRONG_PASSPHRASE' });
    await c.service.setUp({ backend: { kind: 'git', url }, mode: 'merge', unlock: { passphrase: 'a whole new passphrase' } });
    expect(read(join(c.claude, 'CLAUDE.md'))).toBe('# Changed after the new passphrase\n');

    // After a restart without the key in the keychain, the sync is locked until it is unlocked again.
    b.bridge.values.clear();
    b.service.close();
    const again = new SyncService({ dataDir: b.data, state: b.state, linker: b.linker, vault: new SecretVault(b.bridge), sources: () => [], appVersion: '1.6.0', defaultDeviceName: 'B', log: () => {}, changed: () => {}, applied: () => {}, manual: true, gh: null });
    services.push(again);
    await again.start();
    expect(again.status().state).toBe('locked');
    await again.unlock({ passphrase: 'a whole new passphrase' });
    expect(again.status().state).toBe('idle');
  });
});

describe('projects in sync', () => {
  it('carries project memory by remote: auto-linked, two clones asked about, a fork matched by upstream', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A');
    const appA = repo({ origin: 'git@github.com:acme/app.git' });
    a.folders.push(appA);
    write(join(memoryDirFor(a.claude, appA), 'arch.md'), memory('arch', 'How it is built', 'Engine and UI.'));
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    expect(a.service.projects()).toMatchObject([{ projectId: 'github.com/acme/app', state: 'linked', path: appA }]);

    // B has two clones of it: asked which one, nothing written until it is picked.
    const b = device('B');
    const one = repo({ origin: 'https://github.com/acme/app' });
    const two = repo({ origin: 'https://github.com/Acme/App.git' });
    b.folders.push(one, two);
    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    expect(b.service.projects().find((p) => p.projectId === 'github.com/acme/app')).toMatchObject({ state: 'choose', candidates: [one, two] });
    expect(b.service.status().issues.map((i) => i.kind)).toContain('chooseClone');
    b.linker.link('github.com/acme/app', two);
    await b.service.syncNow();
    expect(read(join(memoryDirFor(b.claude, two), 'arch.md'))).toContain('Engine and UI.');
    expect(read(join(memoryDirFor(b.claude, two), 'MEMORY.md'))).toBe('- [arch](arch.md) — How it is built\n');
    expect(existsSync(memoryDirFor(b.claude, one))).toBe(false);

    // C has only a fork: matched through upstream.
    const c = device('C');
    const fork = repo({ origin: 'git@github.com:me/app.git', upstream: 'git@github.com:acme/app.git' });
    const loose = repo({});
    c.folders.push(fork, loose);
    await c.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    expect(read(join(memoryDirFor(c.claude, fork), 'arch.md'))).toContain('Engine and UI.');
    // A repository without a remote isn't synced until it is linked by hand.
    expect(c.service.projects().find((p) => p.path === loose)).toMatchObject({ state: 'noRemote', projectId: '' });
    const made = c.linker.syncWithoutRemote(loose);
    expect(made).toMatch(/^local:/);
  });

  it('takes each ignored project out of the issues at once, several in a row, while a sync runs', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A');
    const ids = ['one', 'two', 'three'].map((name) => {
      const root = repo({ origin: `git@github.com:acme/${name}.git` });
      a.folders.push(root);
      write(join(memoryDirFor(a.claude, root), 'arch.md'), memory('arch', 'How it is built', name));
      return `github.com/acme/${name}`;
    });
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });

    const sent: SyncStatus[] = [];
    const b = device('B', { changed: (status) => sent.push(status) });
    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    const missing = () => b.service.status().issues.filter((i) => i.kind === 'projectNotHere').map((i) => i.projectId);
    expect(missing().sort()).toEqual([...ids].sort());

    // A sync is under way when the first Ignore comes in, as after a click a moment ago.
    const running = b.service.syncNow('busy');
    for (const [n, id] of ids.entries()) {
      sent.length = 0;
      b.linker.unlink(id);
      b.service.projectsChanged();
      // Sent before any sync finishes: the issue is gone from the status the windows get.
      expect(sent.length).toBeGreaterThan(0);
      expect(sent.at(-1)!.issues.map((i) => i.projectId)).not.toContain(id);
      expect(missing()).toHaveLength(ids.length - n - 1);
    }
    await running;
    await b.service.syncNow();
    expect(missing()).toEqual([]);
    expect(b.service.projects().filter((p) => ids.includes(p.projectId)).every((p) => p.state === 'notHere' && p.how === 'manual')).toBe(true);
  });

  it('counts project memory in What to sync before sync is set up', async () => {
    const a = device('A');
    const app = repo({ origin: 'git@github.com:acme/app.git' });
    a.folders.push(app);
    write(join(memoryDirFor(a.claude, app), 'arch.md'), memory('arch', 'How it is built', 'Engine and UI.'));
    const counts = await a.service.counts();
    expect(counts.get(projectMemoryPrefix('github.com/acme/app'))?.items.map((i) => i.id)).toEqual([`${projectMemoryPrefix('github.com/acme/app')}arch.md`]);
  });

  it('syncs Seshboard’s project settings, actions and schedules by project id, and keeps local folders here', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A', { seshboard: true });
    const b = device('B', { seshboard: true });
    const appA = repo({ origin: 'git@github.com:acme/app.git' });
    const appB = repo({ origin: 'https://github.com/acme/app' });
    const elsewhere = tempDir('local-folder');
    a.folders.push(appA);
    b.folders.push(appB);
    a.stores.projects.add(appA);
    a.stores.projects.rename(appA, 'Acme app');
    a.stores.actions.save(appA, ProjectAction.parse({ id: 'test', name: 'Test', command: 'npm test' }));
    a.stores.actions.save(null, ProjectAction.parse({ id: 'status', name: 'Status', type: 'prompt', command: 'What changed?' }));
    a.stores.schedules.save({ name: 'Morning review', draft: { cwd: appA, prompt: 'Review' }, rule: { kind: 'weekdays', time: '08:00' }, missed: 'skip', paused: false });
    a.stores.schedules.save({ name: 'Only here', draft: { cwd: elsewhere, prompt: 'Stay' }, rule: { kind: 'weekdays', time: '09:00' }, missed: 'skip', paused: false });
    a.stores.prompts.save({ name: 'Review', text: 'Review {{what}}', scope: { kind: 'global' } });
    a.stores.prompts.used('review', { kind: 'global' });
    a.stores.prompts.save({ name: 'Ship it', text: 'Ship', scope: { kind: 'personal', root: appA } });
    a.stores.prompts.save({ name: 'Not synced', text: 'Stay', scope: { kind: 'personal', root: elsewhere } });
    a.stores.actions.setOrder(appA, ['test', 'status']);
    a.stores.actions.trustHash(appA, 'hash-1');
    const queued = a.stores.later.add({ cwd: appA, prompt: 'Fix the build', autoStart: true });
    a.stores.later.add({ cwd: elsewhere, prompt: 'Queued only here' });
    a.stores.browser.profiles.create({ name: 'Work', color: 'blue', projectRoot: appA });
    a.stores.browser.bookmarks.save({ id: 'b1', url: 'https://example.com/docs', title: 'Docs', favicon: null, folder: '', projectRoot: null, position: 0 });
    a.stores.browser.favorites.save({ id: 'f1', url: 'https://example.com', title: 'Example', favicon: null, position: 0 });
    a.stores.appState.set('clone.settings', { enabled: true, folder: join(a.home, 'Developer') });
    a.stores.appState.set('pipelines.showBuiltIns', false);
    a.stores.worktreeCleanup.save({ enabled: true, afterDays: 30 });
    a.stores.worktreeCleanup.keep({ ...a.stores.worktreeCleanup.start('hand'), finishedAt: 1, projects: [{ root: appA, project: 'Cleaned here', reason: 'Turned off for this project' }] });
    a.stores.projects.setDefaults(appA, { ...a.stores.projects.defaultsOf(appA), keepWorktrees: true });
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    expect(allText(shared)).not.toContain(appA);
    expect(allText(shared)).not.toContain('Only here');
    expect(allText(shared)).not.toContain('Queued only here');
    expect(allText(shared)).not.toContain(a.home);
    expect(allText(shared)).not.toContain('Not synced');
    expect(allText(shared)).not.toContain('lastUsedAt');
    // The clean-up's settings sync; what it removed here doesn't.
    expect(allText(shared)).toContain('worktrees.cleanup');
    expect(allText(shared)).not.toContain('Cleaned here');

    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    expect(b.stores.projects.addedEntries()).toMatchObject([{ root: appB, name: 'Acme app' }]);
    const actions = b.stores.actions.all();
    expect(actions.find((x) => x.action.id === 'test')).toMatchObject({ projectRoot: appB, imported: true });
    expect(actions.find((x) => x.action.id === 'status')).toMatchObject({ projectRoot: null });
    expect(b.stores.schedules.list().map((s) => [s.name, s.draft.cwd])).toEqual([['Morning review', appB]]);
    expect(b.stores.actions.order(appB)).toEqual(['test', 'status']);
    // Approvals stay on each device: B asks you itself.
    expect(b.stores.actions.isTrustedHash(appB, 'hash-1')).toBe(false);
    // A queued prompt from another device waits for you there: it never starts by itself on both.
    expect(b.stores.later.list()).toMatchObject([{ id: queued.id, cwd: appB, prompt: 'Fix the build', autoStart: false }]);
    expect(b.stores.browser.profiles.list()).toMatchObject([{ name: 'Work', projectRoot: appB }]);
    expect(b.stores.browser.bookmarks.list().map((x) => x.id)).toEqual(['b1']);
    expect(b.stores.browser.favorites.list().map((x) => x.id)).toEqual(['f1']);
    expect(b.stores.appState.get('clone.settings')).toEqual({ enabled: true, folder: join(b.home, 'Developer') });
    expect(b.stores.appState.get('pipelines.showBuiltIns')).toBe(false);
    expect(b.stores.worktreeCleanup.saved()).toMatchObject({ enabled: true, afterDays: 30 });
    expect(b.stores.worktreeCleanup.runs()).toEqual([]);
    expect(b.stores.projects.defaultsOf(appB).keepWorktrees).toBe(true);
    expect(b.stores.prompts.all().map((p) => [p.name, p.scope, p.uses])).toEqual([
      ['Review', { kind: 'global' }, 0],
      ['Ship it', { kind: 'personal', root: appB }, 0],
    ]);

    // The round trip is exact: B's next sync writes nothing for them, and A's stays as it was.
    const before = allText(shared).replace(/"lastSyncedAt": \d+/g, '');
    await b.service.syncNow();
    await a.service.syncNow();
    expect(allText(shared).replace(/"lastSyncedAt": \d+/g, '')).toBe(before);
    expect(a.stores.schedules.list()).toHaveLength(2);
    expect(a.stores.prompts.get('review', { kind: 'global' }).uses).toBe(1);
    expect(a.stores.later.get(queued.id)?.autoStart).toBe(true);

    // Deleting one on B takes it off A too.
    b.stores.prompts.remove('ship-it', { kind: 'personal', root: appB });
    await b.service.syncNow();
    await a.service.syncNow();
    b.stores.later.remove(queued.id);
    b.stores.browser.favorites.remove('f1');
    await b.service.syncNow();
    await a.service.syncNow();
    expect(a.stores.prompts.all().map((p) => p.name)).toEqual(['Review', 'Not synced']);
    expect(a.stores.later.list().map((x) => x.prompt)).toEqual(['Queued only here']);
    expect(a.stores.browser.favorites.list()).toEqual([]);
    expect(statSync(shared).isDirectory()).toBe(true);
  });

  it('syncs a trigger but never its history: the other device keeps its own, with a version made by sync', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A', { seshboard: true });
    const b = device('B', { seshboard: true });
    const appA = repo({ origin: 'git@github.com:acme/app.git' });
    const appB = repo({ origin: 'https://github.com/acme/app' });
    a.folders.push(appA);
    b.folders.push(appB);
    a.stores.projects.add(appA);
    const first = a.stores.triggers.save({ projectRoot: appA, name: 'CI', source: { kind: 'ci' }, prompt: 'An old prompt nobody wants', paused: false });
    a.stores.triggers.save({ ...first, prompt: 'The current prompt' });
    expect(a.stores.triggers.history(first.id)).toHaveLength(2);
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    expect(allText(shared)).not.toContain('An old prompt nobody wants');

    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    expect(b.stores.triggers.get(first.id)).toMatchObject({ projectRoot: appB, prompt: 'The current prompt', paused: true });
    expect(b.stores.triggers.history(first.id).map((v) => [v.by, v.trigger.prompt])).toEqual([['sync', 'The current prompt']]);

    // A change on A comes to B as one more version made by sync; A's own history is as it was.
    a.stores.triggers.save({ ...a.stores.triggers.get(first.id)!, prompt: 'Changed on A' });
    await a.service.syncNow();
    await b.service.syncNow();
    expect(b.stores.triggers.history(first.id).map((v) => [v.by, v.trigger.prompt])).toEqual([['sync', 'Changed on A'], ['sync', 'The current prompt']]);
    expect(a.stores.triggers.history(first.id).map((v) => v.by)).toEqual(['you', 'you', 'you']);
  });

  it('syncs triggers but never the switches or Triggers settings: each device keeps its own', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A', { seshboard: true });
    const b = device('B', { seshboard: true });
    const appA = repo({ origin: 'git@github.com:acme/app.git' });
    const appB = repo({ origin: 'https://github.com/acme/app' });
    a.folders.push(appA);
    b.folders.push(appB);
    a.stores.projects.add(appA);
    a.stores.triggers.save({ projectRoot: appA, name: 'CI fails', prompt: 'Fix it', source: { kind: 'ci' }, paused: false, afterPause: 'start' });
    // Everything off on A, for a while and for good, with its own limits.
    a.stores.automation.setGlobalSwitch(false, Date.now() + 3_600_000);
    a.stores.automation.setProjectSwitch(appA, false);
    a.stores.automation.setSchedulesSwitch(false);
    a.stores.automation.saveTriggerSettings({ maxAtOnce: 3, whenOnAgain: 'start', usageGuardPercent: 70 });
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    await a.service.syncNow();
    await b.service.syncNow();
    // The trigger came over: sync ran.
    expect(b.stores.triggers.list().map((t) => [t.name, t.projectRoot, t.afterPause])).toEqual([['CI fails', appB, 'start']]);
    expect(b.stores.automation.triggerSettings()).toEqual(TriggerSettings.parse({}));
    expect(b.stores.automation.projectSwitches()).toEqual([]);
    expect(b.stores.automation.schedulesSwitch().on).toBe(true);
    expect(allText(shared)).not.toContain('whenOnAgain');
    expect(allText(shared)).not.toContain('offUntil');
  });
});

describe('shared memory and sync', () => {
  it('never syncs the personal memory block of Codex’s AGENTS.md: each device keeps its own', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const aCodex = join(tempDir('codex-a'), '.codex');
    const bCodex = join(tempDir('codex-b'), '.codex');
    const a = device('A', { codex: { syncAs: 'codex', home: aCodex, busy: () => false } });
    const b = device('B', { codex: { syncAs: 'codex', home: bCodex, busy: () => false } });
    write(join(aCodex, 'AGENTS.md'), withBlock('# Rules\n', '## Personal memory\n- [A](/Users/a/memory/a.md)', CODEX_MARKERS));
    write(join(bCodex, 'AGENTS.md'), withBlock('# Old\n', '## Personal memory\n- [A](C:\\Users\\b\\memory\\a.md)', CODEX_MARKERS), 1_000);
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    expect(allText(shared)).not.toContain('Personal memory');
    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    const text = read(join(bCodex, 'AGENTS.md'));
    expect(text).toContain('# Rules');
    expect(text).toContain('C:\\Users\\b\\memory\\a.md');
    expect(text).not.toContain('/Users/a/');
  });
});

describe('JSON settings merge key by key', GIT, () => {
  const settings = (dir: string) => JSON.parse(read(join(dir, 'settings.json'))) as Record<string, unknown>;
  it('a device joining with its own settings.json keeps both sides, and later edits of different keys both stay', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A');
    const b = device('B');
    write(join(a.claude, 'settings.json'), JSON.stringify({ model: 'opus', permissions: { allow: ['Read', 'Bash(npm test:*)'] } }, null, 2), 5_000);
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    write(join(b.claude, 'settings.json'), JSON.stringify({ permissions: { allow: ['Read'] }, mcpServers: { github: { command: 'gh-mcp' } } }, null, 2), 9_000);
    const preview = await b.service.preview({ kind: 'folder', path: shared }, null);
    expect(preview.different).toEqual([{ id: 'claude/personal/settings.json', label: 'settings.json', newer: 'merged' }]);
    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    await a.service.syncNow();
    for (const dir of [a.claude, b.claude]) {
      expect(settings(dir)).toEqual({ permissions: { allow: ['Read', 'Bash(npm test:*)'] }, mcpServers: { github: { command: 'gh-mcp' } }, model: 'opus' });
    }
    expect(b.service.activity(10).some((e) => e.kind === 'merged' && e.device === 'A')).toBe(true);
    // B's own version stays in history: Restore mine still has it.
    expect(b.service.history('claude/personal/settings.json').some((h) => h.device === 'B' && !h.current)).toBe(true);

    // Both change different keys before syncing: both changes stay.
    write(join(a.claude, 'settings.json'), JSON.stringify({ ...settings(a.claude), model: 'sonnet' }, null, 2), Date.now());
    write(join(b.claude, 'settings.json'), JSON.stringify({ ...settings(b.claude), permissions: { allow: ['Read', 'Bash(npm test:*)', 'WebFetch'] } }, null, 2), Date.now() + 1);
    await a.service.syncNow();
    await b.service.syncNow();
    await a.service.syncNow();
    for (const dir of [a.claude, b.claude]) {
      expect(settings(dir)).toMatchObject({ model: 'sonnet', permissions: { allow: ['Read', 'Bash(npm test:*)', 'WebFetch'] }, mcpServers: { github: { command: 'gh-mcp' } } });
    }
  });

  it('Replace with synced takes the synced settings.json whole', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A');
    const b = device('B');
    write(join(a.claude, 'settings.json'), JSON.stringify({ model: 'opus' }), 1_000);
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    write(join(b.claude, 'settings.json'), JSON.stringify({ mcpServers: { x: {} } }), 9_000);
    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'replace' });
    expect(settings(b.claude)).toEqual({ model: 'opus' });
  });

  it('merges a Git clash of two pushes key by key', async () => {
    const url = join(tempDir('remote'), 'sync.git');
    execFileSync('git', ['init', '--quiet', '--bare', url]);
    const a = device('A');
    const b = device('B');
    write(join(a.claude, 'settings.json'), JSON.stringify({ model: 'opus' }, null, 2), 1_000);
    await a.service.setUp({ backend: { kind: 'git', url }, mode: 'merge' });
    await b.service.setUp({ backend: { kind: 'git', url }, mode: 'merge' });
    // B offline changes one key and commits; A changes another and pushes; B comes back.
    const bClone = join(b.data, 'sync', 'repo');
    gitIn(bClone, 'remote', 'set-url', 'origin', 'https://127.0.0.1:9/nowhere.git');
    write(join(b.claude, 'settings.json'), JSON.stringify({ model: 'opus', theme: 'dark' }, null, 2), Date.now());
    await b.service.syncNow();
    write(join(a.claude, 'settings.json'), JSON.stringify({ model: 'sonnet' }, null, 2), Date.now() + 1);
    await a.service.syncNow();
    gitIn(bClone, 'remote', 'set-url', 'origin', url);
    await b.service.syncNow();
    await b.service.syncNow();
    await a.service.syncNow();
    for (const dir of [a.claude, b.claude]) expect(settings(dir)).toEqual({ model: 'sonnet', theme: 'dark' });
  });
});

describe('your canvases', GIT, () => {
  const canvas = (root: string, name: string, files: Record<string, string>, at = Date.now()) => {
    for (const [rel, text] of Object.entries(files)) write(join(root, name, ...rel.split('/')), text, at);
  };

  it('brings a canvas to the other device with its project by remote, and takes it off when deleted', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A', { canvases: true });
    const b = device('B', { canvases: true });
    const appA = repo({ origin: 'git@github.com:acme/blog.git' }, tempDir('a-code'));
    const appB = repo({ origin: 'https://github.com/acme/blog' }, tempDir('b-code'));
    a.folders.push(appA);
    b.folders.push(appB);
    canvas(a.canvases, 'posts', { 'canvas.mjs': 'export {}', 'web/index.html': '<p/>', 'settings.json': JSON.stringify({ version: 1, projects: [{ folder: appA, remote: 'github.com/acme/blog' }] }, null, 2) }, 1_000);
    write(join(a.canvases, 'posts', 'node_modules', 'x', 'index.js'), 'local only');
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    await a.service.syncNow();
    await b.service.syncNow();
    expect(read(join(b.canvases, 'posts', 'canvas.mjs'))).toBe('export {}');
    expect(existsSync(join(b.canvases, 'posts', 'node_modules'))).toBe(false);
    expect(JSON.parse(read(join(b.canvases, 'posts', 'settings.json'))).projects).toEqual([{ folder: appB, remote: 'github.com/acme/blog' }]);
    // Nothing goes back and forth.
    await a.service.syncNow();
    await b.service.syncNow();
    expect(b.service.activity(50).filter((e) => e.kind === 'exported' && e.itemId === 'canvas/posts')).toEqual([]);

    rmSync(join(a.canvases, 'posts'), { recursive: true });
    await a.service.syncNow();
    await b.service.syncNow();
    expect(existsSync(join(b.canvases, 'posts'))).toBe(false);
    expect(allText(b.removedDir)).toContain('export {}');
  });

  it('holds a clash in code for you, merges one in settings.json, and settles it as you choose', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A', { canvases: true });
    const b = device('B', { canvases: true });
    canvas(a.canvases, 'posts', { 'canvas.mjs': 'v1', 'settings.json': JSON.stringify({ version: 1, values: { tag: 'a' } }, null, 2) }, 1_000);
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });

    // settings.json alone: merged field by field.
    canvas(a.canvases, 'posts', { 'settings.json': JSON.stringify({ version: 1, values: { tag: 'a', size: 2 } }, null, 2) }, 2_000);
    canvas(b.canvases, 'posts', { 'settings.json': JSON.stringify({ version: 1, values: { tag: 'b' } }, null, 2) }, 3_000);
    await a.service.syncNow();
    await b.service.syncNow();
    await a.service.syncNow();
    for (const dir of [a.canvases, b.canvases]) expect(JSON.parse(read(join(dir, 'posts', 'settings.json'))).values).toEqual({ tag: 'b', size: 2 });

    // Code on both: B keeps its own and is asked; nothing is overwritten, however often it syncs.
    canvas(a.canvases, 'posts', { 'canvas.mjs': 'from A' }, Date.now());
    canvas(b.canvases, 'posts', { 'canvas.mjs': 'from B' }, Date.now() + 5);
    await a.service.syncNow();
    await b.service.syncNow();
    await b.service.syncNow();
    expect(read(join(b.canvases, 'posts', 'canvas.mjs'))).toBe('from B');
    expect(b.service.status().issues.filter((i) => i.kind === 'canvasConflict')).toEqual([expect.objectContaining({ itemId: 'canvas/posts', label: 'posts changed on A and here' })]);
    await a.service.syncNow();
    expect(read(join(a.canvases, 'posts', 'canvas.mjs'))).toBe('from A');

    // Aside: the other version in a folder of its own, and the clash stays.
    const { folder } = await b.service.resolveCanvas('canvas/posts', 'aside');
    expect(read(join(folder!, 'canvas.mjs'))).toBe('from A');
    expect(b.service.status().issues.some((i) => i.kind === 'canvasConflict')).toBe(true);

    // Keep both: A's version becomes a canvas of its own on B; B's goes on to A.
    const { id } = await b.service.resolveCanvas('canvas/posts', 'both');
    expect(id).toBe('canvas/posts-a');
    expect(read(join(b.canvases, 'posts-a', 'canvas.mjs'))).toBe('from A');
    await b.service.syncNow();
    await a.service.syncNow();
    expect(read(join(a.canvases, 'posts', 'canvas.mjs'))).toBe('from B');
    expect(read(join(a.canvases, 'posts-a', 'canvas.mjs'))).toBe('from A');
    expect(b.service.status().issues.some((i) => i.kind === 'canvasConflict')).toBe(false);

    // Use the other one: B takes A's, and B's own goes to history.
    canvas(a.canvases, 'posts', { 'canvas.mjs': 'A again' }, Date.now() + 10);
    canvas(b.canvases, 'posts', { 'canvas.mjs': 'B again' }, Date.now() + 20);
    await a.service.syncNow();
    await b.service.syncNow();
    await b.service.resolveCanvas('canvas/posts', 'theirs');
    expect(read(join(b.canvases, 'posts', 'canvas.mjs'))).toBe('A again');
    await b.service.syncNow();
    expect(b.service.history('canvas/posts').some((h) => !h.current && h.device === 'B')).toBe(true);
    await a.service.syncNow();
    expect(read(join(a.canvases, 'posts', 'canvas.mjs'))).toBe('A again');
  });

  it('asks about a Git clash of two pushes too, though Git kept the other one', async () => {
    const url = join(tempDir('remote'), 'sync.git');
    execFileSync('git', ['init', '--quiet', '--bare', url]);
    const a = device('A', { canvases: true });
    const b = device('B', { canvases: true });
    canvas(a.canvases, 'posts', { 'canvas.mjs': 'v1' }, 1_000);
    await a.service.setUp({ backend: { kind: 'git', url }, mode: 'merge' });
    await b.service.setUp({ backend: { kind: 'git', url }, mode: 'merge' });
    const bClone = join(b.data, 'sync', 'repo');
    gitIn(bClone, 'remote', 'set-url', 'origin', 'https://127.0.0.1:9/nowhere.git');
    canvas(b.canvases, 'posts', { 'canvas.mjs': 'from B' }, Date.now());
    await b.service.syncNow();
    canvas(a.canvases, 'posts', { 'canvas.mjs': 'from A' }, Date.now() + 1_000);
    await a.service.syncNow();
    gitIn(bClone, 'remote', 'set-url', 'origin', url);
    await b.service.syncNow();
    await b.service.syncNow();
    expect(read(join(b.canvases, 'posts', 'canvas.mjs'))).toBe('from B');
    expect(b.service.status().issues.some((i) => i.kind === 'canvasConflict' && i.itemId === 'canvas/posts')).toBe(true);
  });
});

describe("Seshboard's preferences", () => {
  it('a device joining with its defaults takes the synced preferences, and a later change there wins everywhere', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A', { seshboard: true });
    const b = device('B', { seshboard: true });
    // A: its first report (history unknown), then a real change.
    a.state.reportAppSettings({ theme: 'system', sidebarStyle: 'compact' }, [], 1_000);
    a.state.reportAppSettings({ theme: 'dark', sidebarStyle: 'compact' }, [], 5_000);
    expect(a.state.appSettings()).toMatchObject({ preferencesAt: 5_000, themesAt: 0 });
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    // B joins fresh: its defaults are its first report, now, and Merge keeps A's.
    b.state.reportAppSettings({ theme: 'system', sidebarStyle: 'large' }, [], Date.now());
    expect(b.state.appSettings()?.preferencesAt).toBe(0);
    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    expect(b.state.appSettings()?.preferences).toEqual({ theme: 'dark', sidebarStyle: 'compact' });
    await a.service.syncNow();
    expect(a.state.appSettings()?.preferences).toEqual({ theme: 'dark', sidebarStyle: 'compact' });
    // The same report again changes nothing; a real change on B is newer and reaches A.
    expect(b.state.reportAppSettings({ theme: 'dark', sidebarStyle: 'compact' }, [])).toBe(false);
    expect(b.state.reportAppSettings({ theme: 'light', sidebarStyle: 'compact' }, [], Date.now())).toBe(true);
    await b.service.syncNow();
    await a.service.syncNow();
    expect(a.state.appSettings()?.preferences).toEqual({ theme: 'light', sidebarStyle: 'compact' });
  });

  it('a device that changed one setting before it joined does not write its defaults over the others', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A', { seshboard: true });
    const b = device('B', { seshboard: true });
    const theirs = { theme: 'dark', keepAwake: false, browserSearch: 'google' };
    a.state.reportAppSettings({ ...theirs, theme: 'system' }, [], 1_000);
    a.state.reportAppSettings(theirs, [], 5_000);
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    // B: its defaults, then a theme picked while sync is still off, later than A's last change.
    b.state.reportAppSettings({ theme: 'system', keepAwake: true, browserSearch: 'off' }, [], Date.now() - 1_000);
    const mine = { theme: 'light', keepAwake: true, browserSearch: 'off' };
    b.state.reportAppSettings(mine, [], Date.now());
    expect(b.state.appSettings()!.preferencesAt).toBeGreaterThan(5_000);
    const preview = await b.service.preview({ kind: 'folder', path: shared }, null);
    expect(preview.different.find((d) => d.id === 'seshboard/preferences')).toMatchObject({ newer: 'synced' });
    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    expect(b.state.appSettings()?.preferences).toEqual(theirs);
    await a.service.syncNow();
    expect(a.state.appSettings()?.preferences).toEqual(theirs);
    // B's own are in history: Restore mine brings them back, then on every device.
    await b.service.restoreMine('seshboard/preferences');
    await a.service.syncNow();
    expect(a.state.appSettings()?.preferences).toEqual(mine);
  });
});

describe("the clone in Seshboard's folder", GIT, () => {
  it('moves a clone from the app data folder to its new place once, and syncs from there', async () => {
    const url = join(tempDir('remote'), 'sync.git');
    execFileSync('git', ['init', '--quiet', '--bare', url]);
    const a = device('A');
    write(join(a.personal, 'prefs.md'), memory('prefs', 'd', 'one'));
    await a.service.setUp({ backend: { kind: 'git', url }, mode: 'merge' });
    const old = join(a.data, 'sync', 'repo');
    expect(existsSync(join(old, '.git'))).toBe(true);
    // An app that keeps the clone in ~/.seshboard/sync now (a temporary one here): the next start moves it.
    a.service.close();
    const home = join(tempDir('seshboard-home'), '.seshboard');
    const moved = new SyncService({ dataDir: a.data, cloneDir: join(home, 'sync'), state: a.state, linker: a.linker, vault: new SecretVault(a.bridge), sources: () => [new MemoryFolderSource({ prefix: PERSONAL_MEMORY, dir: () => a.personal, personal: true, home: a.home, trash: async () => {} })], appVersion: '1.6.0', defaultDeviceName: 'A', log: () => {}, changed: () => {}, applied: () => {}, manual: true, gh: null });
    services.push(moved);
    await moved.start();
    expect(existsSync(old)).toBe(false);
    expect(existsSync(join(home, 'sync', '.git'))).toBe(true);
    expect(moved.status()).toMatchObject({ state: 'idle', cloneDir: join(home, 'sync') });
    write(join(a.personal, 'prefs.md'), memory('prefs', 'd', 'two'), Date.now() + 1000);
    await moved.syncNow();
    expect(gitIn(url, 'log', '--oneline', '--all').split('\n').filter(Boolean).length).toBeGreaterThan(1);
  });

  it('never moves over a folder that is already there, or what isn’t a clone', () => {
    const root = tempDir('move');
    const from = join(root, 'old');
    const to = join(root, 'new');
    mkdirSync(from, { recursive: true });
    expect(moveClone(from, to)).toBe(false);
    execFileSync('git', ['init', '--quiet', from]);
    mkdirSync(to, { recursive: true });
    expect(moveClone(from, to)).toBe(false);
    rmSync(to, { recursive: true });
    expect(moveClone(from, to)).toBe(true);
    expect(existsSync(join(to, '.git'))).toBe(true);
    expect(existsSync(from)).toBe(false);
  });
});

describe('the device list', () => {
  it('renames this device, removes one that is gone, and never this one', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A');
    const b = device('B', { platform: 'linux' });
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    a.service.renameDevice('MacBook Air');
    await a.service.syncNow();
    expect(b.service.devices().map((d) => [d.name, d.os, d.thisDevice])).toEqual([
      ['B', 'linux', true],
      ['MacBook Air', 'macos', false],
    ]);
    const aId = a.state.deviceId();
    await expect(b.service.removeDevice(b.state.deviceId())).rejects.toMatchObject({ code: 'INVALID' });
    await b.service.removeDevice(aId);
    expect(b.service.devices().map((d) => d.name)).toEqual(['B']);
    expect(b.service.activity(5)[0]?.label).toBe('Removed MacBook Air from the devices');
    // A device that syncs again writes itself back.
    write(join(a.personal, 'x.md'), memory('x', 'd', 'x'));
    await a.service.syncNow();
    expect(b.service.devices().map((d) => d.name)).toContain('MacBook Air');
  });
});

describe('what to sync, line by line', () => {
  it('leaves a line that is off out both ways, and never reads it as deleted', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A');
    const b = device('B', { partsOff: ['claude:skills'] });
    write(join(a.claude, 'skills', 'review', 'SKILL.md'), 'review\n');
    write(join(a.claude, 'agents', 'helper.md'), 'help\n');
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    write(join(b.claude, 'skills', 'mine', 'SKILL.md'), 'mine\n');
    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    // Agents came in; skills didn't, either way.
    expect(read(join(b.claude, 'agents', 'helper.md'))).toBe('help\n');
    expect(existsSync(join(b.claude, 'skills', 'review'))).toBe(false);
    await a.service.syncNow();
    expect(existsSync(join(a.claude, 'skills', 'mine'))).toBe(false);
    // And A's skill is still in the sync: B didn't send a delete for what it doesn't sync.
    expect(existsSync(join(a.claude, 'skills', 'review', 'SKILL.md'))).toBe(true);
    expect(allText(shared)).toContain('review');
  });
});

describe('settings that went back and forth', () => {
  /** The sync location without the device records' sync times: what a quiet round must leave as it is. */
  const snapshot = (shared: string) => allText(shared).replace(/"lastSyncedAt": \d+/g, '');
  const known = (dir: string, marketplaces: Record<string, unknown>) =>
    write(join(dir, 'plugins', 'known_marketplaces.json'), JSON.stringify(Object.fromEntries(Object.entries(marketplaces).map(([name, source]) => [name, { source, installLocation: join(dir, 'plugins', 'marketplaces', name) }])), null, 2));

  // A symlink needs Developer Mode or an administrator on Windows.
  it.skipIf(process.platform === 'win32')('settles after one round when settings.json is a link and a marketplace is a folder on one device', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const mac = device('Mysterious');
    const other = device('vesper');
    // The Mac's settings.json is a link into a dotfiles repository, as many people keep it.
    const dotfiles = join(tempDir('dotfiles'), 'claude', 'settings.json');
    const mine = { env: { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '1' }, effortLevel: 'high', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo done' }] }] } };
    write(dotfiles, `${JSON.stringify(mine, null, 2)}\n`, 1_000);
    symlinkSync(dotfiles, join(mac.claude, 'settings.json'));
    // A marketplace from a folder on the Mac, and one from GitHub.
    known(mac.claude, { official: { source: 'github', repo: 'anthropics/claude-plugins-official' }, involv: { source: 'directory', path: join(mac.home, 'Developer', 'involv') } });
    known(other.claude, { official: { source: 'github', repo: 'anthropics/claude-plugins-official' } });
    write(join(other.claude, 'settings.json'), `${JSON.stringify({ model: 'opus' }, null, 2)}\n`, 500);

    await mac.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    await other.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    await mac.service.syncNow();
    await other.service.syncNow();

    // The Mac's settings were read through the link and merged; the link is still a link, and its file holds both.
    expect(lstatSync(join(mac.claude, 'settings.json')).isSymbolicLink()).toBe(true);
    for (const path of [dotfiles, join(other.claude, 'settings.json')]) expect(JSON.parse(read(path))).toEqual({ ...mine, model: 'opus' });
    // The Mac's folder never leaves it.
    expect(allText(shared)).not.toContain(join(mac.home, 'Developer', 'involv'));
    expect(JSON.parse(read(join(other.claude, 'settings.json'))).extraKnownMarketplaces).toBeUndefined();

    // A→B→A settles: more rounds on both write nothing, bring nothing and ask no session to restart.
    const before = snapshot(shared);
    const banners = mac.applied.length + other.applied.length;
    for (let round = 0; round < 3; round++) {
      await mac.service.syncNow();
      await other.service.syncNow();
    }
    expect(snapshot(shared)).toBe(before);
    expect(mac.applied.length + other.applied.length).toBe(banners);
    expect(mac.service.activity(50).filter((e) => e.kind === 'deleted')).toEqual([]);
  });

  it('a marketplace that came in settles though Claude Code hasn’t installed it yet', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A');
    const b = device('B');
    known(a.claude, { official: { source: 'github', repo: 'anthropics/claude-plugins-official' }, worklog: { source: 'github', repo: 'estruyf/worklog-web' } });
    known(b.claude, { official: { source: 'github', repo: 'anthropics/claude-plugins-official' } });
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    // B asks Claude Code for it in settings.json; its known_marketplaces.json doesn't have it yet.
    expect(JSON.parse(read(join(b.claude, 'settings.json'))).extraKnownMarketplaces).toEqual({ worklog: { source: { source: 'github', repo: 'estruyf/worklog-web' } } });
    await a.service.syncNow();
    await b.service.syncNow();
    const before = snapshot(shared);
    const banners = a.applied.length + b.applied.length;
    for (let round = 0; round < 3; round++) {
      await a.service.syncNow();
      await b.service.syncNow();
    }
    expect(snapshot(shared)).toBe(before);
    expect(a.applied.length + b.applied.length).toBe(banners);
  });

  it('the same settings in another key order, spacing or final newline are no change: nothing written, no banner', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A');
    const b = device('B');
    const settings = { model: 'opus', permissions: { allow: ['Read', 'Bash(npm test:*)'], deny: [] }, env: { FOO: '1' } };
    write(join(a.claude, 'settings.json'), `${JSON.stringify(settings, null, 2)}\n`, 1_000);
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    // B has the same settings, written as Claude Code writes them: its own key order, tabs, no final newline.
    const bText = JSON.stringify({ env: { FOO: '1' }, permissions: { deny: [], allow: ['Read', 'Bash(npm test:*)'] }, model: 'opus' }, null, '\t');
    write(join(b.claude, 'settings.json'), bText, 9_000);
    const preview = await b.service.preview({ kind: 'folder', path: shared }, null);
    expect(preview.same.map((i) => i.label)).toContain('settings.json');
    const items = allText(join(shared, 'items'));
    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    // Not written over, not sent, no restart asked.
    expect(read(join(b.claude, 'settings.json'))).toBe(bText);
    expect(allText(join(shared, 'items'))).toBe(items);
    expect(b.applied).toEqual([]);

    // Later, Claude Code on A rewrites the file in yet another order: still no change on either side.
    write(join(a.claude, 'settings.json'), JSON.stringify({ permissions: { allow: ['Read', 'Bash(npm test:*)'], deny: [] }, env: { FOO: '1' }, model: 'opus' }), Date.now());
    const settled = snapshot(shared);
    await a.service.syncNow();
    await b.service.syncNow();
    expect(snapshot(shared)).toBe(settled);
    expect(read(join(b.claude, 'settings.json'))).toBe(bText);
    expect(a.applied).toEqual([]);
    expect(b.applied).toEqual([]);
  });

  it('a change applied here doesn’t echo back, and only the sessions it reaches are asked to restart', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A');
    const b = device('B');
    write(join(a.claude, 'settings.json'), `${JSON.stringify({ model: 'opus' }, null, 2)}\n`, 1_000);
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    b.applied.length = 0;

    write(join(a.claude, 'settings.json'), `${JSON.stringify({ model: 'sonnet' }, null, 2)}\n`, Date.now());
    await a.service.syncNow();
    await b.service.syncNow();
    expect(JSON.parse(read(join(b.claude, 'settings.json')))).toEqual({ model: 'sonnet' });
    expect(b.applied).toMatchObject([{ devices: ['A'], restart: [{ provider: 'claude', profileId: 'personal', labels: ['settings.json'] }] }]);

    // Claude Code on B rewrites what came in, in its own format: that is not a change of B's to send back.
    write(join(b.claude, 'settings.json'), JSON.stringify({ model: 'sonnet' }), Date.now() + 5);
    const settled = snapshot(shared);
    for (let round = 0; round < 2; round++) {
      await b.service.syncNow();
      await a.service.syncNow();
    }
    expect(snapshot(shared)).toBe(settled);
    expect(a.applied).toEqual([]);
    expect(b.applied).toHaveLength(1);
  });
});

describe('setup helpers', () => {
  it('makes the keys at Protect, uses them at Start syncing, and gives a new recovery key later', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A');
    write(join(a.personal, 'prefs.md'), memory('prefs', 'd', 'hidden'));
    const { recoveryKey } = a.service.prepareEncryption('correct horse battery');
    const setup = await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge', encryption: { passphrase: 'correct horse battery' } });
    expect(setup.recoveryKey).toBe(recoveryKey);
    const b = device('B');
    const fresh = await a.service.newRecoveryKey({ passphrase: 'correct horse battery' });
    expect(fresh.recoveryKey).not.toBe(recoveryKey);
    await expect(b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge', unlock: { recoveryKey } })).rejects.toMatchObject({ code: 'WRONG_PASSPHRASE' });
    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge', unlock: { recoveryKey: fresh.recoveryKey } });
    expect(read(join(b.personal, 'prefs.md'))).toContain('hidden');
  });

  it('brings back this device’s version that a newer change replaced (Restore mine)', async () => {
    const shared = join(tempDir('cloud'), 'sync');
    const a = device('A');
    const b = device('B');
    write(join(a.personal, 'prefs.md'), memory('prefs', 'd', 'one'), 1_000);
    await a.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    await b.service.setUp({ backend: { kind: 'folder', path: shared }, mode: 'merge' });
    write(join(a.personal, 'prefs.md'), memory('prefs', 'd', 'mine on A'), 5_000);
    write(join(b.personal, 'prefs.md'), memory('prefs', 'd', 'newer on B'), 9_000);
    await a.service.syncNow();
    await b.service.syncNow();
    await a.service.syncNow();
    expect(read(join(a.personal, 'prefs.md'))).toContain('newer on B');
    await a.service.restoreMine('memory/personal/prefs.md');
    expect(read(join(a.personal, 'prefs.md'))).toContain('mine on A');
  });

  it('refuses to link a folder whose remote is another repository’s, and saying why', async () => {
    const other = repo({ origin: 'git@github.com:estruyf/fm-docs.git' });
    await expect(folderForProject('github.com/estruyf/vscode-front-matter', other)).rejects.toThrow(`${other} has the remote github.com/estruyf/fm-docs. Pick the folder of github.com/estruyf/vscode-front-matter.`);
    const loose = repo({});
    await expect(folderForProject('github.com/acme/app', loose)).rejects.toThrow(/has no Git remote/);
    const mono = repo({ origin: 'https://github.com/acme/app' });
    expect(await folderForProject('github.com/acme/app', mono)).toBe(mono);
    // A monorepo project picked by its repository: the folder inside it.
    expect(await folderForProject('github.com/acme/app#apps/web', mono)).toBe(join(mono, 'apps', 'web'));
  });

  it('names what each item is for What to sync', () => {
    // What to sync shows a tool only while a profile of it is set up here; the other groups always.
    expect(toolShown('codex', new Set(['claude', 'copilot']))).toBe(false);
    expect(toolShown('copilot', new Set(['claude', 'copilot']))).toBe(true);
    expect(toolShown('memory', new Set(['claude']))).toBe(true);
    expect(toolShown('seshboard', new Set())).toBe(true);
    expect(partOf('claude/personal/skills/review')).toEqual({ key: 'claude:skills', label: 'Skills' });
    expect(partOf('claude/work/rules/a.md')).toEqual({ key: 'claude:instructions', label: 'CLAUDE.md and rules' });
    expect(partOf('codex/codex/memories/x.md')).toEqual({ key: 'codex:memories', label: 'Memories' });
    expect(partOf('copilot/copilot/mcp-config.json').label).toBe('MCP servers, without tokens');
    expect(partOf('seshboard/schedule/abc')).toEqual({ key: 'seshboard:schedule', label: 'Schedules' });
    expect(partOf('project-memory/github.com%2Facme%2Fapp/arch.md').label).toBe('Project memory');
  });
});

describe('the sync repository’s README', GIT, () => {
  const bare = () => {
    const url = join(tempDir('remote'), 'sync.git');
    execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', url]);
    return url;
  };
  const readme = (url: string) => gitIn(url, 'show', 'HEAD:README.md');
  const head = (url: string) => gitIn(url, 'rev-parse', 'HEAD').trim();
  const readmeCommits = (url: string) => gitIn(url, 'log', '--format=%s', 'HEAD', '--', 'README.md').trim().split('\n').filter(Boolean);
  /** Changes the repository as a person would, from a clone of their own. */
  const byHand = (url: string, change: (dir: string) => void, message: string) => {
    const dir = join(tempDir('hand'), 'clone');
    gitIn(tempDir('hand-parent'), 'clone', '--quiet', '--branch', 'main', url, dir);
    change(dir);
    gitIn(dir, 'add', '--all');
    gitIn(dir, '-c', 'user.name=Me', '-c', 'user.email=me@example.com', 'commit', '--quiet', '-m', message);
    gitIn(dir, 'push', '--quiet', 'origin', 'HEAD');
  };

  it('writes it in a new repository, settles it between two computers, and never syncs it as an item', async () => {
    const url = bare();
    const a = device('A');
    const b = device('B');
    write(join(a.claude, 'skills', 'review', 'SKILL.md'), '---\nname: review\n---\nReview it.\n', 1_000);
    write(join(a.personal, 'prefs.md'), memory('prefs', 'd', 'one'), 1_000);
    await a.service.setUp({ backend: { kind: 'git', url }, mode: 'merge' });
    expect(readme(url).split('\n')[0]).toBe('<!-- seshboard:sync-readme v2 -->');
    expect(readme(url)).toContain('Skills (1): `review`');
    expect(readme(url)).toContain('- A\n');
    expect(readmeCommits(url)).toEqual(['docs: add README']);

    // B joins: its name goes into the README, once, and the README itself is nothing B applies.
    await b.service.setUp({ backend: { kind: 'git', url }, mode: 'merge' });
    await a.service.syncNow();
    expect(readme(url)).toContain('- A\n- B\n');
    expect(readmeCommits(url)).toEqual(['docs: update README', 'docs: add README']);
    expect(b.applied.flatMap((s) => s.items.map((i) => i.id))).not.toContain(expect.stringMatching(/readme/i));
    expect(a.applied).toEqual([]);
    expect(b.service.status().issues.map((i) => i.kind)).toEqual([]);
    expect(existsSync(join(b.claude, 'README.md'))).toBe(false);

    // Both computers write the same bytes: more rounds commit nothing.
    const settled = head(url);
    await b.service.syncNow();
    await a.service.syncNow();
    await b.service.syncNow();
    expect(head(url)).toBe(settled);
    expect(read(join(a.data, 'sync', 'repo', 'README.md'))).toBe(read(join(b.data, 'sync', 'repo', 'README.md')));

    // A real change updates it, in its own commit.
    write(join(b.claude, 'agents', 'helper.md'), 'help\n');
    await b.service.syncNow();
    expect(readme(url)).toContain('Agents (1): `helper.md`');
    expect(gitIn(url, 'log', '-1', '--format=%s', 'HEAD', '--', 'README.md').trim()).toBe('docs: update README');
    await a.service.syncNow();
    const again = head(url);
    await a.service.syncNow();
    await b.service.syncNow();
    expect(head(url)).toBe(again);
  });

  it('adds it once to a repository that has none, and two computers adding it at once settle', async () => {
    const url = bare();
    const a = device('A');
    const b = device('B');
    write(join(a.personal, 'prefs.md'), memory('prefs', 'd', 'one'), 1_000);
    await a.service.setUp({ backend: { kind: 'git', url }, mode: 'merge' });
    await b.service.setUp({ backend: { kind: 'git', url }, mode: 'merge' });
    await a.service.syncNow();
    // A sync set up by an older Seshboard: no README.
    byHand(url, (dir) => rmSync(join(dir, 'README.md')), 'no README');
    await a.service.syncNow();
    expect(readmeCommits(url)[0]).toBe('docs: add README');
    const added = head(url);
    await a.service.syncNow();
    expect(head(url)).toBe(added);

    // Both computers add it before either has the other's: B (up to date, then offline) adds it, A adds it and
    // pushes, B comes back. The first time both write the same bytes; the second time B has a new memory too.
    const bClone = join(b.data, 'sync', 'repo');
    for (const round of ['same', 'different']) {
      byHand(url, (dir) => rmSync(join(dir, 'README.md')), `no README (${round})`);
      gitIn(bClone, 'fetch', '--quiet', 'origin');
      gitIn(bClone, 'reset', '--quiet', '--hard', 'origin/main');
      gitIn(bClone, 'remote', 'set-url', 'origin', 'https://127.0.0.1:9/nowhere.git');
      if (round === 'different') write(join(b.personal, 'offline.md'), memory('offline', 'd', 'from B'));
      await b.service.syncNow();
      expect(gitIn(bClone, 'log', '--format=%s', '-3').split('\n')).toContain('docs: add README');
      await a.service.syncNow();
      gitIn(bClone, 'remote', 'set-url', 'origin', url);
      await b.service.syncNow();
      expect(b.service.status()).toMatchObject({ state: 'idle', waiting: 0 });
      expect(existsSync(join(bClone, '.git', 'rebase-merge'))).toBe(false);
      expect(read(join(bClone, 'README.md'))).not.toContain('<<<<<<<');
      await b.service.syncNow();
      await a.service.syncNow();
      const settled = head(url);
      await b.service.syncNow();
      await a.service.syncNow();
      expect(head(url)).toBe(settled);
      expect(readme(url)).toBe(read(join(a.data, 'sync', 'repo', 'README.md')));
      expect(readme(url)).toBe(read(join(bClone, 'README.md')));
    }
    expect(readme(url)).toContain('`offline.md`');
    // Some sixty git commands: 15 to 30 seconds on a Windows CI machine.
  }, 120_000);

  it('leaves a README the person wrote', async () => {
    const url = bare();
    const a = device('A');
    write(join(a.personal, 'prefs.md'), memory('prefs', 'd', 'one'), 1_000);
    await a.service.setUp({ backend: { kind: 'git', url }, mode: 'merge' });
    const mine = '# My settings\n\nKept by Seshboard.\n';
    byHand(url, (dir) => writeFileSync(join(dir, 'README.md'), mine), 'my own README');
    await a.service.syncNow();
    write(join(a.personal, 'more.md'), memory('more', 'd', 'two'));
    await a.service.syncNow();
    expect(readme(url)).toBe(mine);
    expect(readmeCommits(url)[0]).toBe('my own README');
  });
});
