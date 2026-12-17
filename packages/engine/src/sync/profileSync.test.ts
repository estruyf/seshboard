import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { deviceProfileRef, oldProfileRef, sharedProfileRef } from '@seshboard/protocol';
import { ActionStore } from '../actions/actionStore.ts';
import { createAppStateStore } from '../db/appState.ts';
import { openCacheDatabase, type CacheDatabase } from '../db/database.ts';
import { LaterStore } from '../later/laterStore.ts';
import { PipelineStore } from '../pipelines/pipelineStore.ts';
import { ProfileStore } from '../profiles/profileStore.ts';
import { ProjectRegistry } from '../projects/projectRegistry.ts';
import { SavedPromptStore } from '../prompts/savedPromptStore.ts';
import { SchedulePlaces } from '../schedules/schedulePlaces.ts';
import { ScheduleStore } from '../schedules/scheduleStore.ts';
import { AutomationSettingsStore } from '../triggers/automationSettings.ts';
import { TriggerStore } from '../triggers/triggerStore.ts';
import { newVersion } from './itemFormat.ts';
import { SyncStore, plainCodec } from './syncStore.ts';
import { createSync } from './syncWiring.ts';

/*
 * Profiles across devices, through the real wiring (`createSync`): the same folder holds another account on another
 * computer, so every device says which of its profiles stands for which shared one.
 */

const caches: CacheDatabase[] = [];
const dirs: string[] = [];
const closers: Array<() => void> = [];
afterEach(() => {
  closers.splice(0).forEach((close) => close());
  caches.splice(0).forEach((c) => c.close());
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
});
const tempDir = (name: string) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `seshboard-profiles-${name}-`)));
  dirs.push(dir);
  return dir;
};
const write = (path: string, text: string, at?: number) => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
  if (at !== undefined) utimesSync(path, new Date(at), new Date(at));
};
const read = (path: string) => readFileSync(path, 'utf8');

interface Options {
  /** More Claude profiles: name → folder in the home folder. */
  profiles?: Record<string, string>;
  /** Accounts by folder in the home folder (`.claude` is the built-in profile). */
  accounts?: Record<string, string>;
  now?: () => number;
}

/** A computer with its own home folder, data and profiles, against a shared sync folder. */
function computer(name: string, options: Options = {}) {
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
  const schedulePlaces = new SchedulePlaces(cache.db, { self: () => ({ id: synced?.state.deviceId() ?? name, name }), shared: (folder) => synced?.state.backend() != null && synced.linker.idOf(folder) !== null, ...(options.now ? { now: options.now } : {}) });
  const settingsStores = {
    db: cache.db,
    appState,
    profiles,
    projects: new ProjectRegistry(cache.db, join(data, 'icons')),
    actions: new ActionStore(cache.db),
    schedules: new ScheduleStore(cache.db, options.now ?? Date.now, schedulePlaces),
    triggers: new TriggerStore(cache.db),
    automation: new AutomationSettingsStore(cache.db),
    pipelines: new PipelineStore(cache.db),
    prompts: new SavedPromptStore(cache.db),
    later: new LaterStore(cache.db),
  };
  const removed = join(data, 'Trash');
  const project = join(home, 'app');
  mkdirSync(project, { recursive: true });
  const sync = createSync({
    dataDir: data,
    seshboardHome: join(home, '.seshboard'),
    db: cache.db,
    home,
    profiles,
    personalMemoryDir: () => join(data, 'memory'),
    projectMemoryDir: () => null,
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
type Computer = ReturnType<typeof computer>;

const location = () => join(tempDir('cloud'), 'sync');
const storeOf = (shared: string) => new SyncStore(shared, plainCodec);
const itemOf = (shared: string, id: string) => storeOf(shared).readItems().items.get(id);
const scheduleIn = (shared: string, id: string) => JSON.parse(itemOf(shared, `seshboard/schedule/${id}`)!.files!['schedule.json']!) as { draft: { profileId: string } };
/** Every file of the sync with its text, to see that a sync with nothing changed writes nothing. */
const snapshot = (dir: string): string => readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile()).map((e) => `${join(e.parentPath, e.name)}\n${read(join(e.parentPath, e.name))}`).sort().join('\n');
/** Turns a computer into one with an older Seshboard, as far as its record says: no map. */
const asOld = (shared: string, c: Computer) => {
  const record = storeOf(shared).readDevices().find((d) => d.id === c.state.deviceId())!;
  const { profileMap: _map, ...old } = record;
  write(join(shared, 'devices', `${record.id}.json`), JSON.stringify(old));
};
const settle = async (...all: Computer[]) => {
  for (let round = 0; round < 3; round++) for (const c of all) await c.sync();
};

const PERSONAL = sharedProfileRef('claude', 'personal');
const WORK = sharedProfileRef('claude', 'work');

describe('profiles of three computers', () => {
  it('keeps a right setup as it is: every profile stands for the name it synced as, also after a rename here', async () => {
    const shared = location();
    const mac = computer('Mac', { profiles: { Work: '.claude-work' } });
    const laptop = computer('Laptop', { profiles: { Work: 'other-folder' } });
    write(join(mac.claude, 'CLAUDE.md'), 'personal\n');
    write(join(mac.home, '.claude-work', 'CLAUDE.md'), 'work\n');
    await mac.join(shared);
    await laptop.join(shared);
    expect(read(join(laptop.home, 'other-folder', 'CLAUDE.md'))).toBe('work\n');
    mac.profiles.update(mac.ids.Work!, { name: 'Day job' });
    await settle(mac, laptop);
    expect([...storeOf(shared).readItems().items.keys()].filter((id) => id.startsWith('claude/'))).toEqual(['claude/personal/CLAUDE.md', 'claude/work/CLAUDE.md']);
    const info = await laptop.service.profiles();
    expect(info.shared.map((s) => s.name)).toEqual(['Personal', 'Work']);
    expect(info.devices.find((d) => d.name === 'Mac')!.profiles).toMatchObject([{ name: 'Personal', folder: '~/.claude', sharedId: 'personal' }, { name: 'Day job', folder: '~/.claude-work', sharedId: 'work' }]);
    const before = snapshot(shared);
    await settle(mac, laptop);
    expect(snapshot(shared)).toBe(before);
  });

  it('the user’s setup: ~/.claude is Personal on one and Work on the other; the match moves without a delete', async () => {
    const shared = location();
    const mac = computer('Mac', { profiles: { Work: '.claude-work', Remote: '.claude-remote' }, accounts: { '.claude': 'me', '.claude-work': 'job' } });
    const office = computer('Office', { accounts: { '.claude': 'job' } });
    write(join(mac.claude, 'CLAUDE.md'), 'personal\n', 1_000_000);
    write(join(mac.claude, 'rules', 'home.md'), 'home rule\n', 1_000_000);
    write(join(mac.home, '.claude-work', 'CLAUDE.md'), 'work\n', 1_000_000);
    write(join(mac.home, '.claude-work', 'rules', 'office.md'), 'office rule\n', 1_000_000);
    await mac.join(shared);
    await office.join(shared);
    await settle(mac, office);
    // By name alone, the work computer has the personal instructions: both say so, with the account that fits.
    expect(read(join(office.claude, 'CLAUDE.md'))).toBe('personal\n');
    expect(mac.issues().find((i) => i.kind === 'accountsDiffer')?.label).toBe('Personal on this device and Personal on Office are signed in to different accounts');
    const info = await office.service.profiles();
    expect(info.accounts).toHaveLength(1);
    expect(info.suggestions).toMatchObject([{ profileId: 'default', sharedId: 'work', why: 'account', device: 'Mac' }]);
    // Neither the address nor the ids are in the sync.
    expect(snapshot(shared)).not.toMatch(/example\.com|"me"|"job"|org-/);

    const schedule = mac.schedule('Morning', 'default');
    const jobs = mac.schedule('Reviews', mac.ids.Work!);
    const mine = office.schedule('Office only', 'default');
    await settle(mac, office);
    // Each names the shared profile. The personal one is this computer's Personal for now.
    expect(office.profileOf(schedule.id)).toBe('default');
    expect(office.profileOf(jobs.id)).toBe(WORK);
    expect(office.issues().find((i) => i.kind === 'profileNotHere')?.label).toBe('1 schedule, trigger or queued prompt waits for the profile Work');

    const preview = await office.service.previewMatch('default', { kind: 'shared', name: 'Work' });
    expect(preview.different.map((d) => d.label)).toEqual(['CLAUDE.md']);
    expect(preview.incoming.map((d) => d.label)).toEqual(['rules/office.md']);
    expect(preview.onlyHere).toEqual([]);
    // It came with Personal, so it stays with Personal.
    expect(preview.leaving.map((d) => d.label)).toEqual(['rules/home.md']);
    expect(preview.uses).toEqual({ follow: ['Office only'], stay: ['Morning'], arrive: ['Reviews'] });

    await office.service.setMatch('default', { kind: 'shared', name: 'Work' }, 'replace');
    expect(read(join(office.claude, 'CLAUDE.md'))).toBe('work\n');
    expect(readdirSync(join(office.claude, 'rules'))).toEqual(['office.md']);
    expect(readdirSync(join(office.data, 'sync', 'backups')).some((f) => f.startsWith('before-match-'))).toBe(true);
    await settle(office, mac);
    // Nothing of the old match was read as deleted, here or there.
    expect(read(join(mac.claude, 'rules', 'home.md'))).toBe('home rule\n');
    expect(itemOf(shared, 'claude/personal/rules/home.md')?.deleted).toBe(false);
    expect(read(join(mac.home, '.claude-work', 'CLAUDE.md'))).toBe('work\n');
    // Each schedule still means the same account, on both.
    expect([schedule.id, jobs.id, mine.id].map(office.profileOf)).toEqual([PERSONAL, 'default', 'default']);
    expect([schedule.id, jobs.id, mine.id].map(mac.profileOf)).toEqual(['default', mac.ids.Work, mac.ids.Work]);
    expect(mac.issues().filter((i) => i.kind === 'accountsDiffer')).toEqual([]);
    const before = snapshot(shared);
    await settle(mac, office);
    expect(snapshot(shared)).toBe(before);
  });

  it('matching with Merge keeps what is this computer’s own, and never mixes what came with the old one into the new', async () => {
    const shared = location();
    const mac = computer('Mac', { profiles: { Work: '.claude-work' } });
    const office = computer('Office');
    write(join(mac.claude, 'rules', 'home.md'), 'home\n');
    write(join(mac.home, '.claude-work', 'rules', 'office.md'), 'office\n');
    // Old times: what the sync writes on the office is newer than both, and still isn't a change made there.
    write(join(mac.claude, 'CLAUDE.md'), 'personal\n', 1_000_000);
    write(join(mac.home, '.claude-work', 'CLAUDE.md'), 'work\n', 1_000_000);
    write(join(mac.claude, 'settings.json'), JSON.stringify({ model: 'opus', personalOnly: true }), 1_000_000);
    write(join(mac.home, '.claude-work', 'settings.json'), JSON.stringify({ model: 'sonnet' }), 1_000_000);
    await mac.join(shared);
    await office.join(shared);
    write(join(office.claude, 'rules', 'desk.md'), 'only at the office\n');
    await settle(office, mac);
    const preview = await office.service.previewMatch('default', { kind: 'shared', name: 'Work' });
    expect(preview.different.map((d) => [d.label, d.newer])).toEqual([['CLAUDE.md', 'synced'], ['settings.json', 'synced']]);
    expect(preview.leaving.map((d) => d.label)).toEqual(['rules/home.md']);
    expect(preview.onlyHere.map((d) => d.label)).toEqual(['rules/desk.md']);
    await office.service.setMatch('default', { kind: 'shared', name: 'Work' }, 'merge');
    await settle(office, mac);
    expect(readdirSync(join(office.claude, 'rules')).sort()).toEqual(['desk.md', 'office.md']);
    expect(readdirSync(join(mac.home, '.claude-work', 'rules')).sort()).toEqual(['desk.md', 'office.md']);
    expect(read(join(mac.home, '.claude-work', 'CLAUDE.md'))).toBe('work\n');
    expect(read(join(office.claude, 'CLAUDE.md'))).toBe('work\n');
    expect(JSON.parse(read(join(mac.home, '.claude-work', 'settings.json')))).toEqual({ model: 'sonnet' });
    expect(readdirSync(join(mac.claude, 'rules')).sort()).toEqual(['desk.md', 'home.md']);
    expect(office.state.matchCopies()).toEqual({});
    // Back on Personal: a first sync again, so what isn't here was never deleted.
    await office.service.setMatch('default', { kind: 'shared', name: 'Personal' }, 'merge');
    await settle(office, mac);
    expect(read(join(mac.claude, 'rules', 'home.md'))).toBe('home\n');
    expect(read(join(office.claude, 'rules', 'home.md'))).toBe('home\n');
    expect(read(join(mac.claude, 'CLAUDE.md'))).toBe('personal\n');
    expect(itemOf(shared, 'claude/work/rules/office.md')?.deleted).toBe(false);
    expect(readdirSync(join(mac.home, '.claude-work', 'rules')).sort()).toEqual(['desk.md', 'office.md']);
  });

  it('a new shared profile starts with everything in the folder', async () => {
    const shared = location();
    const mac = computer('Mac');
    const office = computer('Office');
    write(join(mac.claude, 'rules', 'home.md'), 'home\n');
    await mac.join(shared);
    await office.join(shared);
    expect((await office.service.previewMatch('default', { kind: 'new', name: 'Office' })).onlyHere.map((d) => d.label)).toEqual(['rules/home.md']);
    await office.service.setMatch('default', { kind: 'new', name: 'Office' }, 'merge');
    await settle(office, mac);
    expect(read(join(office.claude, 'rules', 'home.md'))).toBe('home\n');
    expect(read(join(mac.claude, 'rules', 'home.md'))).toBe('home\n');
    expect(itemOf(shared, 'claude/office/rules/home.md')?.deleted).toBe(false);
  });

  it('refuses a shared profile another profile here already has, and a new one by a name that is taken', async () => {
    const mac = computer('Mac', { profiles: { Work: '.claude-work' } });
    await mac.join(location());
    await expect(mac.service.setMatch('default', { kind: 'shared', name: 'work' }, 'merge')).rejects.toThrow('Work is already matched to Work on this device');
    await expect(mac.service.setMatch('default', { kind: 'new', name: 'WORK' }, 'merge')).rejects.toThrow('Pick it from the list');
    await expect(mac.service.setMatch('default', { kind: 'shared', name: 'Nope' }, 'merge')).rejects.toThrow('no longer in the sync');
  });

  it('a profile added later waits for you when its name is taken, and goes by itself when it is new', async () => {
    const shared = location();
    const mac = computer('Mac', { profiles: { Work: '.claude-work' } });
    const office = computer('Office');
    write(join(mac.home, '.claude-work', 'CLAUDE.md'), 'work\n');
    await mac.join(shared);
    await office.join(shared);
    const added = office.profiles.add('Work', 'blue', join(office.home, '.claude-2'));
    const client = office.profiles.add('Client', 'red', join(office.home, '.claude-3'));
    await office.sync();
    expect(office.issues()).toMatchObject([{ kind: 'profileMatch', profileId: added }]);
    expect(readdirSync(join(office.home, '.claude-2'))).toEqual([]);
    expect((await office.service.profiles()).devices[0]!.profiles.find((p) => p.profileId === client)).toMatchObject({ sharedId: 'client', open: false });
    await office.service.setMatch(added, { kind: 'shared', name: 'Work' }, 'merge');
    expect(read(join(office.home, '.claude-2', 'CLAUDE.md'))).toBe('work\n');
    expect(office.issues()).toEqual([]);
  });

  it('Keep it stops the warning about two accounts', async () => {
    const shared = location();
    const mac = computer('Mac', { accounts: { '.claude': 'a' } });
    const office = computer('Office', { accounts: { '.claude': 'b' } });
    await mac.join(shared);
    await office.join(shared);
    const [warning] = (await office.service.profiles()).accounts;
    await office.service.keepAccounts(warning!.key);
    await settle(office, mac);
    expect(office.issues()).toEqual([]);
    expect(mac.issues()).toHaveLength(1);
  });
});

describe('items whose profile is not here', () => {
  it('a profile that doesn’t sync: the item names its device, and works there', async () => {
    const shared = location();
    const mac = computer('Mac', { profiles: { Secret: '.claude-secret' } });
    const office = computer('Office');
    await mac.join(shared);
    await mac.service.setMatch(mac.ids.Secret!, { kind: 'none' }, 'merge');
    await office.join(shared);
    const s = mac.schedule('Private', mac.ids.Secret!);
    await settle(mac, office);
    const ref = deviceProfileRef(mac.state.deviceId(), mac.ids.Secret!);
    expect(office.profileOf(s.id)).toBe(ref);
    expect(mac.profileOf(s.id)).toBe(mac.ids.Secret);
    expect(office.issues()).toMatchObject([{ kind: 'profileNotHere', label: '1 schedule, trigger or queued prompt waits for a profile of Mac' }]);
    // Another change there keeps the profile.
    office.stores.schedules.setPaused(s.id, true);
    await settle(office, mac);
    expect(mac.stores.schedules.get(s.id)).toMatchObject({ paused: true, draft: { profileId: mac.ids.Secret } });
  });

  it('a profile removed on one computer stays what it was on the others', async () => {
    const shared = location();
    const mac = computer('Mac', { profiles: { Work: '.claude-work' } });
    const office = computer('Office', { profiles: { Work: '.claude-work' } });
    await mac.join(shared);
    await office.join(shared);
    const s = office.schedule('Reviews', office.ids.Work!);
    await settle(office, mac);
    mac.profiles.remove(mac.ids.Work!);
    await settle(mac, office);
    expect(mac.profileOf(s.id)).toBe(WORK);
    expect(office.profileOf(s.id)).toBe(office.ids.Work);
    // Added again: the same shared profile, once you say so.
    const again = mac.profiles.add('Work', 'blue', join(mac.home, '.claude-work'));
    await mac.sync();
    await mac.service.setMatch(again, { kind: 'shared', name: 'Work' }, 'merge');
    expect(mac.profileOf(s.id)).toBe(again);
  });

  it('a queued prompt, a trigger’s history and the helper model go by the shared profile too', async () => {
    const shared = location();
    const mac = computer('Mac', { profiles: { Work: '.claude-work' } });
    const office = computer('Office');
    mac.state.reportAppSettings({ helperModel: { profileId: mac.ids.Work!, model: 'x' } }, [], 5_000);
    await mac.join(shared);
    await office.join(shared);
    const item = mac.stores.later.add({ cwd: mac.project, prompt: 'Later', profileId: mac.ids.Work! } as never);
    await settle(mac, office);
    expect(office.stores.later.get(item.id)?.profileId).toBe(WORK);
    expect(office.state.appSettings()?.preferences).toEqual({ helperModel: { profileId: WORK, model: 'x' } });
    await office.service.setMatch('default', { kind: 'shared', name: 'Work' }, 'merge');
    expect(office.stores.later.get(item.id)?.profileId).toBe('default');
    expect(office.state.appSettings()?.preferences).toEqual({ helperModel: { profileId: 'default', model: 'x' } });
    const before = snapshot(shared);
    await settle(office, mac);
    expect(snapshot(shared)).toBe(before);
  });
});

describe('with an older Seshboard in the sync', () => {
  /** A schedule as 1.6.0 synced it: the profile's plain id, from that device. */
  const oldItem = async (shared: string, by: Computer, from: Computer, id = 'f0000000-0000-4000-8000-000000000001') => {
    const s = from.schedule('Old one', 'default');
    await from.sync();
    const item = itemOf(shared, `seshboard/schedule/${s.id}`)!;
    from.stores.schedules.remove(s.id);
    await from.sync();
    const files = { 'schedule.json': item.files!['schedule.json']!.replace(PERSONAL, 'default').replace(s.id, id) };
    storeOf(shared).writeItem(newVersion({ id: `seshboard/schedule/${id}`, files, updatedAt: s.updatedAt, deviceId: by.state.deviceId(), label: 'Schedule Old one' }), null);
    return id;
  };

  it('waits for an answer about its own ids, leaves them as they are, and settles once that device has the map', async () => {
    const shared = location();
    const mac = computer('Mac', { profiles: { Work: '.claude-work' } });
    const office = computer('Office');
    await office.join(shared);
    await mac.join(shared);
    asOld(shared, office);
    const id = await oldItem(shared, office, mac);
    await mac.sync();
    // `default` there is the office's login, not this Mac's Personal: nothing starts with it until it is known.
    expect(mac.profileOf(id)).toBe(oldProfileRef(office.state.deviceId(), 'default'));
    expect(mac.issues().find((i) => i.kind === 'profileNotHere')?.detail).toContain('Update Seshboard there');
    const before = snapshot(shared);
    await mac.sync();
    expect(snapshot(shared)).toBe(before);
    expect(scheduleIn(shared, id).draft.profileId).toBe('default');
    // A change here keeps its id as it was, so the older one still reads it.
    mac.stores.schedules.setPaused(id, true);
    await mac.sync();
    expect(scheduleIn(shared, id)).toMatchObject({ paused: true, draft: { profileId: 'default' } });
    // The office updates and says its built-in profile is Work: what it chose there follows.
    await office.sync();
    await office.service.setMatch('default', { kind: 'shared', name: 'Work' }, 'merge');
    await settle(office, mac);
    expect(mac.profileOf(id)).toBe(mac.ids.Work);
    expect(office.profileOf(id)).toBe('default');
    expect(scheduleIn(shared, id).draft.profileId).toBe(WORK);
  });

  it('goes once through what was synced before this device had the map', async () => {
    const shared = location();
    const mac = computer('Mac', { profiles: { Work: '.claude-work' } });
    const office = computer('Office');
    await mac.join(shared);
    await office.join(shared);
    const own = mac.schedule('Mine', 'default');
    await settle(mac, office);
    // As 1.6.0 left it: both devices with the plain id, written by the Mac.
    const item = itemOf(shared, `seshboard/schedule/${own.id}`)!;
    const raw = { 'schedule.json': item.files!['schedule.json']!.replace(PERSONAL, 'default') };
    const old = newVersion({ id: item.id, files: raw, updatedAt: item.updatedAt + 1, deviceId: mac.state.deviceId(), label: item.label });
    rmSync(join(shared, 'history'), { recursive: true, force: true });
    storeOf(shared).writeItem(old, null);
    for (const c of [mac, office]) c.state.setBase([{ id: old.id, version: old.version, hash: old.hash }]);
    for (const c of [mac, office]) {
      c.state.setProfilesAdopted(false);
      c.state.setProfilePickedElsewhere({});
    }
    // The office's ~/.claude is the work account.
    await office.service.setMatch('default', { kind: 'shared', name: 'Work' }, 'merge');
    await settle(office, mac);
    expect(office.profileOf(own.id)).toBe(PERSONAL);
    expect(mac.profileOf(own.id)).toBe('default');
    expect(scheduleIn(shared, own.id).draft.profileId).toBe(PERSONAL);
    const before = snapshot(shared);
    await settle(mac, office);
    expect(snapshot(shared)).toBe(before);
  });
});

describe('folders that are not there', () => {
  it('a missing profile folder, a broken link and a skill that became a link are never read as deleted', async () => {
    const shared = location();
    const mac = computer('Mac', { profiles: { Work: '.claude-work' } });
    const office = computer('Office', { profiles: { Work: '.claude-work' } });
    const work = join(mac.home, '.claude-work');
    write(join(work, 'CLAUDE.md'), 'work\n');
    write(join(mac.claude, 'rules', 'a.md'), 'a\n');
    write(join(mac.claude, 'skills', 'one', 'SKILL.md'), 'one\n');
    await mac.join(shared);
    await office.join(shared);
    renameSync(work, join(mac.home, 'unplugged'));
    renameSync(join(mac.claude, 'rules'), join(mac.home, 'rules-elsewhere'));
    symlinkSync(join(mac.home, 'not-there'), join(mac.claude, 'rules'));
    renameSync(join(mac.claude, 'skills', 'one'), join(mac.home, 'one'));
    symlinkSync(join(mac.home, 'one'), join(mac.claude, 'skills', 'one'));
    await settle(mac, office);
    expect(mac.issues()).toMatchObject([{ kind: 'profileFolder', profileId: mac.ids.Work }]);
    expect(read(join(office.home, '.claude-work', 'CLAUDE.md'))).toBe('work\n');
    expect(read(join(office.claude, 'rules', 'a.md'))).toBe('a\n');
    expect(read(join(office.claude, 'skills', 'one', 'SKILL.md'))).toBe('one\n');
    renameSync(join(mac.home, 'unplugged'), work);
    await mac.sync();
    expect(mac.issues()).toEqual([]);
  });

  it('a profile removed and added again with another folder starts over instead of deleting', async () => {
    const shared = location();
    const mac = computer('Mac', { profiles: { Work: '.claude-work' } });
    const office = computer('Office', { profiles: { Work: '.claude-work' } });
    write(join(mac.home, '.claude-work', 'CLAUDE.md'), 'work\n');
    await mac.join(shared);
    await office.join(shared);
    mac.profiles.remove(mac.ids.Work!);
    await mac.sync();
    const again = mac.profiles.add('Work', 'blue', join(mac.home, 'fresh'));
    await mac.sync();
    await mac.service.setMatch(again, { kind: 'shared', name: 'Work' }, 'merge');
    await settle(office, mac);
    expect(read(join(mac.home, 'fresh', 'CLAUDE.md'))).toBe('work\n');
    expect(read(join(office.home, '.claude-work', 'CLAUDE.md'))).toBe('work\n');
  });
});

describe('four computers, Git and encryption', { timeout: 60_000 }, () => {
  const bare = () => {
    const url = join(tempDir('remote'), 'sync.git');
    execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', url]);
    return url;
  };
  const git = (url: string, ...args: string[]) => execFileSync('git', ['-C', url, ...args], { encoding: 'utf8' }).trim();
  /** Every file of the repository's last commit, as text. */
  const repoText = (url: string) => git(url, 'grep', '-h', '-a', '', 'HEAD');

  it('settles two matches changed at once, and then commits nothing more', async () => {
    const url = bare();
    const backend = { kind: 'git', url } as const;
    const mac = computer('Mac', { profiles: { Work: '.claude-work' }, accounts: { '.claude': 'me', '.claude-work': 'job' } });
    const office = computer('Office', { accounts: { '.claude': 'job' } });
    // A clock a day behind, and one an hour ahead.
    const laptop = computer('Laptop', { accounts: { '.claude': 'job' }, now: () => Date.now() - 86_400_000 });
    const desk = computer('Desk', { profiles: { Work: 'w' }, now: () => Date.now() + 3_600_000 });
    write(join(mac.claude, 'CLAUDE.md'), 'personal\n', 1_000_000);
    write(join(mac.home, '.claude-work', 'CLAUDE.md'), 'work\n', 1_000_000);
    for (const c of [mac, office, laptop, desk]) await c.service.setUp({ backend, mode: 'merge' });
    const jobs = mac.schedule('Reviews', mac.ids.Work!);
    const mine = laptop.schedule('Laptop only', 'default');
    await settle(mac, office, laptop, desk);
    await Promise.all([office.service.setMatch('default', { kind: 'shared', name: 'Work' }, 'merge'), laptop.service.setMatch('default', { kind: 'shared', name: 'Work' }, 'merge')]);
    await settle(office, laptop, mac, desk);
    for (const c of [office, laptop]) {
      expect(read(join(c.claude, 'CLAUDE.md'))).toBe('work\n');
      expect(c.profileOf(jobs.id)).toBe('default');
      expect(c.profileOf(mine.id)).toBe('default');
    }
    expect(read(join(mac.claude, 'CLAUDE.md'))).toBe('personal\n');
    expect(read(join(desk.claude, 'CLAUDE.md'))).toBe('personal\n');
    expect(read(join(desk.home, 'w', 'CLAUDE.md'))).toBe('work\n');
    expect([mac.profileOf(mine.id), desk.profileOf(mine.id)]).toEqual([mac.ids.Work, desk.ids.Work]);
    expect(git(url, 'show', 'HEAD:README.md')).toContain('| Work (Claude Code) | Work in `~/w` | Personal in `~/.claude` | Work in `~/.claude-work` | Personal in `~/.claude` |');
    expect(repoText(url)).not.toMatch(/example\.com|org-job/);
    const head = git(url, 'rev-parse', 'HEAD');
    await settle(desk, laptop, office, mac);
    expect(git(url, 'rev-parse', 'HEAD')).toBe(head);
  });

  it('a computer that was away for the new match brings back its change to the right profile', async () => {
    const url = bare();
    const backend = { kind: 'git', url } as const;
    const mac = computer('Mac', { profiles: { Work: '.claude-work' } });
    const office = computer('Office');
    const desk = computer('Desk', { profiles: { Work: '.claude-work' } });
    write(join(mac.claude, 'CLAUDE.md'), 'personal\n', 1_000_000);
    write(join(mac.home, '.claude-work', 'CLAUDE.md'), 'work\n', 1_000_000);
    for (const c of [mac, office, desk]) await c.service.setUp({ backend, mode: 'merge' });
    const own = desk.schedule('Desk work', desk.ids.Work!);
    await settle(mac, office, desk);
    // The remote is gone for the office, which rematches and changes its file while it can't push.
    renameSync(url, `${url}.away`);
    await office.service.setMatch('default', { kind: 'shared', name: 'Work' }, 'merge').catch(() => {});
    write(join(office.claude, 'rules', 'new.md'), 'written offline\n');
    await office.sync();
    expect(office.service.status().state).not.toBe('idle');
    renameSync(`${url}.away`, url);
    write(join(desk.claude, 'CLAUDE.md'), 'personal, changed on the desk\n');
    await settle(desk, mac, office);
    await settle(office, mac, desk);
    expect(read(join(mac.claude, 'CLAUDE.md'))).toBe('personal, changed on the desk\n');
    expect(read(join(mac.home, '.claude-work', 'CLAUDE.md'))).toBe('work\n');
    expect(read(join(office.claude, 'CLAUDE.md'))).toBe('work\n');
    expect(read(join(desk.home, '.claude-work', 'rules', 'new.md'))).toBe('written offline\n');
    expect(office.profileOf(own.id)).toBe('default');
  });

  it('encrypted: the map and the accounts work, and the repository says nothing of either', async () => {
    const url = bare();
    const passphrase = 'correct horse battery';
    const mac = computer('Mac', { profiles: { Work: '.claude-work' }, accounts: { '.claude': 'me', '.claude-work': 'job' } });
    const office = computer('Office', { accounts: { '.claude': 'job' } });
    await mac.service.setUp({ backend: { kind: 'git', url }, mode: 'merge', encryption: { passphrase } });
    // Before joining: what fits, by account.
    const before = await office.service.profiles({ backend: { kind: 'git', url }, unlock: { passphrase } });
    expect(before.suggestions).toMatchObject([{ profileId: 'default', sharedId: 'work', why: 'account', device: 'Mac' }]);
    await office.service.setUp({ backend: { kind: 'git', url }, mode: 'merge', unlock: { passphrase } });
    const jobs = mac.schedule('Reviews', mac.ids.Work!);
    await settle(mac, office);
    expect(office.profileOf(jobs.id)).toBe(WORK);
    await office.service.setMatch('default', { kind: 'shared', name: 'Work' }, 'replace');
    await settle(office, mac);
    expect(office.profileOf(jobs.id)).toBe('default');
    expect((await mac.service.profiles()).devices.find((d) => d.name === 'Office')!.profiles).toMatchObject([{ name: 'Personal', sharedId: 'work', account: 'job@example.com' }]);
    expect(repoText(url)).not.toMatch(/Work|Personal|Office|claude-work|example\.com|seshboard-profile/);
    const head = git(url, 'rev-parse', 'HEAD');
    await settle(mac, office);
    expect(git(url, 'rev-parse', 'HEAD')).toBe(head);
  });
});
