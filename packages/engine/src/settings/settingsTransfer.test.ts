import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BACKUP_SECTIONS, BUILT_IN_PIPELINES, DEFAULT_PREFERENCES, FILE_LINK_CLICK_REVISION, parseSettingsFile, ProjectAction, TriggerSettings, TRIGGER_VERSIONS_KEPT } from '@seshboard/protocol';
import { ActionStore } from '../actions/actionStore.ts';
import { createAppStateStore } from '../db/appState.ts';
import { openCacheDatabase, type CacheDatabase } from '../db/database.ts';
import { ProfileStore } from '../profiles/profileStore.ts';
import { ProjectRegistry } from '../projects/projectRegistry.ts';
import { SavedPromptStore } from '../prompts/savedPromptStore.ts';
import { PersonaStore } from '../personas/personaStore.ts';
import { LaterStore } from '../later/laterStore.ts';
import { BrowserProfiles } from '../browser/profiles.ts';
import { BrowserBookmarks } from '../browser/bookmarks.ts';
import { BrowserFavorites } from '../browser/favorites.ts';
import { ScheduleStore } from '../schedules/scheduleStore.ts';
import { TriggerStore } from '../triggers/triggerStore.ts';
import { AutomationSettingsStore } from '../triggers/automationSettings.ts';
import { CleanupStore } from '../worktreeCleanup/cleanupStore.ts';
import { exportSettings, planImport, readSettingsFile, writeBackup, writeSettingsFile, type SettingsStores } from './settingsTransfer.ts';

const dirs: string[] = [];
const caches: CacheDatabase[] = [];
afterEach(() => {
  caches.splice(0).forEach((c) => c.close());
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
});
const tempDir = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-settings-')));
  dirs.push(dir);
  return dir;
};

/** One Mac's Seshboard: a real cache database and icon folder. */
function mac() {
  const data = tempDir();
  const cache = openCacheDatabase(join(data, 'cache.sqlite'));
  caches.push(cache);
  const appState = createAppStateStore(cache.db);
  const stores: SettingsStores = {
    db: cache.db,
    appState,
    profiles: new ProfileStore(cache.db, appState, { configDir: join(data, '.claude'), fromEnv: false }),
    projects: new ProjectRegistry(cache.db, join(data, 'icons')),
    actions: new ActionStore(cache.db),
    schedules: new ScheduleStore(cache.db),
    triggers: new TriggerStore(cache.db),
    automation: new AutomationSettingsStore(cache.db),
    prompts: new SavedPromptStore(cache.db),
    personas: new PersonaStore(cache.db),
    later: new LaterStore(cache.db),
    browser: { profiles: new BrowserProfiles(cache.db), bookmarks: new BrowserBookmarks(cache.db), favorites: new BrowserFavorites(cache.db) },
    worktreeCleanup: new CleanupStore(cache.db),
  };
  return { data, stores };
}

const action = (overrides: Partial<ProjectAction> & { id: string }) => ProjectAction.parse({ name: overrides.id, command: `echo ${overrides.id}`, ...overrides });
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const ALL = { sections: BACKUP_SECTIONS, mode: 'merge' as const, relocate: [], preferences: DEFAULT_PREFERENCES };

/** Exports through a real file, the way the app does. */
function roundTrip(stores: SettingsStores, preferences: unknown = DEFAULT_PREFERENCES) {
  const path = join(tempDir(), 'switchboard-settings.json');
  // As the automatic backup before an import writes it: with the triggers' history.
  writeSettingsFile(path, exportSettings(stores, { sections: BACKUP_SECTIONS, preferences, appVersion: '1.2.3', withTriggerVersions: true }));
  return readSettingsFile(path);
}

describe('settings export and import', () => {
  it('carries your personas: Merge keeps yours where both differ, Replace takes the file’s and removes the rest', () => {
    const from = mac();
    const draft = { name: 'Mine', tagline: 'Short', traits: ['calm'], kind: 'general' as const, text: 'You are calm.' };
    const mine = from.stores.personas!.save(draft);
    const file = roundTrip(from.stores);
    expect(file.personas).toHaveLength(1);
    const to = mac();
    planImport(to.stores, file, { ...ALL, sections: ['personas'] }).apply();
    expect(to.stores.personas!.own()).toEqual([mine]);
    to.stores.personas!.save({ ...draft, id: mine.id, text: 'Changed here.' });
    to.stores.personas!.save({ ...draft, name: 'Other' });
    expect(planImport(to.stores, file, { ...ALL, sections: ['personas'] }).preview.changes).toMatchObject([{ section: 'personas', change: 'keep' }]);
    planImport(to.stores, file, { ...ALL, sections: ['personas'], mode: 'replace' }).apply();
    expect(to.stores.personas!.own()).toEqual([mine]);
    expect(planImport(to.stores, { ...file, personas: [{ id: 'builtin:tester', name: 'X', text: 'Y' }, 3] }, { ...ALL, sections: ['personas'] }).preview.changes.map((c) => c.change)).toEqual(['skip', 'skip']);
  });

  it('Replace with keepUnlisted changes one entry and takes nothing else out (device sync)', () => {
    const { stores } = mac();
    const folder = tempDir();
    const one = stores.schedules!.save({ name: 'One', draft: { cwd: folder, prompt: 'a' }, rule: { kind: 'weekdays', time: '08:00' }, missed: 'skip', paused: false });
    stores.schedules!.save({ name: 'Two', draft: { cwd: folder, prompt: 'b' }, rule: { kind: 'weekdays', time: '09:00' }, missed: 'skip', paused: false });
    stores.actions.save(null, action({ id: 'keep' }));
    const file = { kind: 'switchboard-settings' as const, format: 1, appVersion: 'x', exportedAt: '', schedules: [{ ...one, name: 'One, renamed' }], actions: { global: [action({ id: 'new' })], projects: [] } };
    planImport(stores, file, { sections: ['schedules', 'actions'], mode: 'replace', relocate: [], preferences: DEFAULT_PREFERENCES, keepUnlisted: true }).apply();
    expect(stores.schedules!.list().map((s) => s.name).sort()).toEqual(['One, renamed', 'Two']);
    expect(stores.actions.all().map((a) => a.action.id).sort()).toEqual(['keep', 'new']);
  });

  it('carries your saved prompts, keeps use counts here and leaves shared ones in the project', () => {
    const before = mac();
    const web = tempDir();
    const gone = join(tempDir(), 'gone');
    mkdirSync(gone);
    const prompts = before.stores.prompts!;
    prompts.save({ name: 'Review', text: 'Review {{what}}', scope: { kind: 'global' } }, 10);
    prompts.used('review', { kind: 'global' }, 20);
    prompts.save({ name: 'Ship it', text: 'Ship', scope: { kind: 'personal', root: web } }, 10);
    prompts.save({ name: 'Away', text: 'Gone', scope: { kind: 'personal', root: gone } }, 10);
    prompts.save({ name: 'Team', text: 'Shared', scope: { kind: 'shared', root: web } }, 10);
    const file = roundTrip(before.stores);
    rmSync(gone, { recursive: true });
    expect(file.prompts!.global).toEqual([{ id: 'review', name: 'Review', text: 'Review {{what}}', createdAt: 10, updatedAt: 10, uses: 1, lastUsedAt: 20 }]);
    expect(JSON.stringify(file.prompts)).not.toContain('Shared');

    const after = mac();
    after.stores.prompts!.save({ name: 'Review', text: 'Mine differs', scope: { kind: 'global' } }, 5);
    const merge = planImport(after.stores, file, { ...ALL, sections: ['prompts'] });
    expect(merge.preview.changes.map((c) => [c.label, c.change, c.detail]).sort()).toEqual([
      ['Away · gone', 'skip', `folder not found on ${process.platform === 'darwin' ? 'this Mac' : 'this computer'}`],
      ['Review · all projects', 'keep', 'yours differs'],
      [`Ship it · ${basename(web)}`, 'add', null],
    ]);
    merge.apply();
    // The shared one is still there, in the project's own file.
    expect(after.stores.prompts!.list(web).prompts.map((p) => [p.name, p.text]).sort()).toEqual([
      ['Review', 'Mine differs'],
      ['Ship it', 'Ship'],
      ['Team', 'Shared'],
    ]);

    planImport(after.stores, file, { ...ALL, sections: ['prompts'], mode: 'replace' }).apply();
    const review = after.stores.prompts!.get('review', { kind: 'global' });
    expect([review.text, review.uses]).toEqual(['Review {{what}}', 0]);
  });

  it('reads a file that names the trust of your own canvases, and leaves that out', () => {
    const web = tempDir();
    const parsed = parseSettingsFile({ kind: 'switchboard-settings', format: 2, appVersion: '1.6.0', exportedAt: '2026-01-01T00:00:00Z', actions: { trusted: [{ path: '~mine', hashes: ['a'] }, { path: web, hashes: ['b'] }] } });
    expect('file' in parsed ? parsed.file.actions!.trusted : parsed.error).toEqual([{ path: web, hashes: ['b'] }]);
  });

  it('carries the order of actions and approved commands, and never takes an approval back', () => {
    const before = mac();
    const web = tempDir();
    before.stores.actions.setOrder(web, ['b', 'a']);
    before.stores.actions.trustHash(web, 'hash-1');
    // One of your own canvases, trusted: under no folder.
    before.stores.actions.trustHash('~mine', 'canvas-hash');
    const file = roundTrip(before.stores);
    expect(file.actions!.order).toEqual([{ path: web, ids: ['b', 'a'] }]);
    expect(file.actions!.trusted).toEqual([{ path: web, hashes: ['hash-1'] }]);
    // Not written at all: reading a file leaves it out too, but older versions refuse the whole file over it.
    const written = exportSettings(before.stores, { sections: ['actions'], preferences: DEFAULT_PREFERENCES, appVersion: '1.2.3' });
    expect(written.actions!.trusted).toEqual([{ path: web, hashes: ['hash-1'] }]);

    const after = mac();
    after.stores.actions.setOrder(web, ['a', 'b']);
    after.stores.actions.trustHash(web, 'hash-2');
    const merge = planImport(after.stores, file, { ...ALL, sections: ['actions'] });
    expect(merge.preview.changes.map((c) => [c.label, c.change])).toEqual([
      [`Order of actions · ${basename(web)}`, 'keep'],
      [`1 approved command · ${basename(web)}`, 'add'],
    ]);
    merge.apply();
    expect(after.stores.actions.isTrustedHash(web, 'hash-1')).toBe(true);
    planImport(after.stores, file, { ...ALL, sections: ['actions'], mode: 'replace' }).apply();
    expect(after.stores.actions.order(web)).toEqual(['b', 'a']);
    expect(after.stores.actions.isTrustedHash(web, 'hash-2')).toBe(true);
  });

  it('carries the queue, skipping a prompt whose folder is missing', () => {
    const before = mac();
    const web = tempDir();
    const gone = join(tempDir(), 'gone');
    mkdirSync(gone);
    const first = before.stores.later!.add({ cwd: web, prompt: 'Fix the build', autoStart: true }, { waitFor: { kind: 'slot' } });
    before.stores.later!.add({ cwd: gone, prompt: 'Elsewhere' });
    const file = roundTrip(before.stores);
    rmSync(gone, { recursive: true });

    const after = mac();
    const plan = planImport(after.stores, file, { ...ALL, sections: ['later'] });
    expect(plan.preview.changes.map((c) => [c.label, c.change])).toEqual([
      ['Fix the build', 'add'],
      ['Elsewhere', 'skip'],
    ]);
    plan.apply();
    expect(after.stores.later!.list()).toMatchObject([{ id: first.id, prompt: 'Fix the build', autoStart: true, waitFor: { kind: 'slot' } }]);
    expect(planImport(after.stores, file, { ...ALL, sections: ['later'] }).preview.changes.map((c) => c.change)).toEqual(['skip']);
  });

  it('carries browser profiles, bookmarks and favourites, and skips a profile whose name is taken', () => {
    const before = mac();
    const web = tempDir();
    const { profiles, bookmarks, favorites } = before.stores.browser!;
    const work = profiles.create({ name: 'Work', color: 'blue', projectRoot: null });
    profiles.create({ name: 'Test', color: 'green', projectRoot: web });
    bookmarks.save({ id: 'b1', url: 'https://example.com/docs', title: 'Docs', favicon: null, folder: 'Ref', projectRoot: web, position: 0 });
    favorites.save({ id: 'f1', url: 'https://example.com', title: 'Example', favicon: null, position: 0 });
    const file = roundTrip(before.stores);

    const after = mac();
    after.stores.browser!.profiles.create({ name: 'Test', color: 'red', projectRoot: null });
    const plan = planImport(after.stores, file, { ...ALL, sections: ['browser'] });
    expect(plan.preview.changes.map((c) => [c.label, c.change])).toEqual([
      ['Profile Work', 'add'],
      ['Profile Test', 'skip'],
      ['Bookmark Docs', 'add'],
      ['Favourite Example', 'add'],
    ]);
    plan.apply();
    expect(after.stores.browser!.profiles.list().map((p) => [p.id === work.id, p.name]).sort()).toEqual([
      [false, 'Test'],
      [true, 'Work'],
    ]);
    expect(after.stores.browser!.bookmarks.list()).toMatchObject([{ id: 'b1', projectRoot: web, folder: 'Ref' }]);
    expect(after.stores.browser!.favorites.list()).toMatchObject([{ id: 'f1', url: 'https://example.com' }]);
  });

  it('carries the clone settings and whether built-in pipelines show, as app choices', () => {
    const before = mac();
    before.stores.appState.set('clone.settings', { enabled: true, folder: '/Users/me/Developer' });
    before.stores.appState.set('pipelines.showBuiltIns', false);
    const file = roundTrip(before.stores);
    expect(file.choices).toMatchObject({ 'clone.settings': { enabled: true, folder: '/Users/me/Developer' }, 'pipelines.showBuiltIns': false });
    const after = mac();
    planImport(after.stores, file, { ...ALL, sections: ['choices'] }).apply();
    expect(after.stores.appState.get('pipelines.showBuiltIns')).toBe(false);
  });

  it('carries Clean up worktrees and the projects that are left out of it, and never its history', () => {
    const before = mac();
    const web = tempDir();
    before.stores.projects.add(web);
    before.stores.projects.setDefaults(web, { ...before.stores.projects.defaultsOf(web), keepWorktrees: true });
    expect(roundTrip(before.stores).choices).not.toHaveProperty(['worktrees.cleanup']);
    const cleanup = { enabled: true, repeat: 'daily' as const, day: 3, time: '22:30', afterDays: 30 as const, deleteBranches: true };
    before.stores.worktreeCleanup!.save(cleanup);
    const file = roundTrip(before.stores);
    expect(file.choices!['worktrees.cleanup']).toEqual(cleanup);

    const after = mac();
    const plan = planImport(after.stores, file, { ...ALL, sections: ['choices', 'projects'] });
    // It removes things by itself, so the preview says it comes in on.
    expect(plan.preview.changes).toContainEqual({ section: 'choices', label: 'Clean up worktrees', change: 'add', detail: 'on' });
    expect(after.stores.worktreeCleanup!.saved()).toBeNull();
    plan.apply();
    expect(after.stores.worktreeCleanup!.saved()).toEqual(cleanup);
    expect(after.stores.projects.defaultsOf(web).keepWorktrees).toBe(true);

    // Merge keeps yours; a value that doesn't fit is off, or its default.
    after.stores.worktreeCleanup!.save({ ...cleanup, enabled: false });
    planImport(after.stores, file, { ...ALL, sections: ['choices'] }).apply();
    expect(after.stores.worktreeCleanup!.saved()!.enabled).toBe(false);
    planImport(after.stores, { ...file, choices: { 'worktrees.cleanup': { enabled: 'yes', afterDays: 0, time: '25:00' } } }, { ...ALL, sections: ['choices'], mode: 'replace' }).apply();
    expect(after.stores.worktreeCleanup!.saved()).toEqual({ enabled: false, repeat: 'weekly', day: 1, time: '09:00', afterDays: 14, deleteBranches: false });
  });

  it('Replace takes out saved prompts the file does not have', () => {
    const { stores } = mac();
    stores.prompts!.save({ name: 'Old', text: 'x', scope: { kind: 'global' } });
    const file = { kind: 'switchboard-settings' as const, format: 2, appVersion: 'x', exportedAt: '', prompts: { global: [{ id: 'new', name: 'New', text: 'y' }], projects: [] } };
    planImport(stores, file, { ...ALL, sections: ['prompts'], mode: 'replace' }).apply();
    expect(stores.prompts!.all().map((p) => p.id)).toEqual(['new']);
  });

  it('carries schedules, and imports one whose folder is missing paused', () => {
    const before = mac();
    const web = tempDir();
    const gone = join(tempDir(), 'gone');
    const kept = before.stores.schedules!.save({ name: 'Review open pull requests', draft: { cwd: web, prompt: 'Review them', model: 'opus' }, rule: { kind: 'weekdays', time: '08:00' }, missed: 'skip', paused: false });
    before.stores.schedules!.setLastRun(kept.id, { at: 1, result: 'started', sessionId: 'last-run-session', itemId: null, reason: null });
    mkdirSync(gone);
    const away = before.stores.schedules!.save({ name: 'Standup summary', draft: { cwd: gone, prompt: 'Write it' }, rule: { kind: 'monthly', day: 31, time: '10:00' }, missed: 'run', paused: false });
    const file = roundTrip(before.stores);
    rmSync(gone, { recursive: true });
    expect(file.schedules).toHaveLength(2);
    expect(JSON.stringify(file.schedules)).not.toContain('last-run-session');

    const after = mac();
    const plan = planImport(after.stores, file, ALL);
    expect(plan.preview.changes.filter((c) => c.section === 'schedules')).toEqual([
      { section: 'schedules', label: 'Review open pull requests', change: 'add', detail: null },
      { section: 'schedules', label: 'Standup summary', change: 'add', detail: expect.stringMatching(/^paused: folder not found/) },
    ]);
    expect(plan.preview.missingFolders).toContain(gone);
    plan.apply();
    const imported = after.stores.schedules!.list();
    expect(imported.find((s) => s.id === kept.id)).toMatchObject({ name: 'Review open pull requests', rule: { kind: 'weekdays', time: '08:00' }, missed: 'skip', paused: false, lastRun: null, draft: { cwd: web, model: 'opus' } });
    expect(imported.find((s) => s.id === away.id)).toMatchObject({ paused: true, pausedReason: 'Folder not found' });

    // The same file again changes nothing; Replace removes what the file lacks.
    expect(planImport(after.stores, file, ALL).preview.changes.filter((c) => c.section === 'schedules' && c.change !== 'keep')).toEqual([]);
    after.stores.schedules!.save({ name: 'Extra', draft: { cwd: web, prompt: 'Extra' }, rule: { kind: 'daily', time: '07:00' }, missed: 'run', paused: false });
    expect(planImport(after.stores, file, { ...ALL, mode: 'replace' }).preview.changes).toContainEqual({ section: 'schedules', label: 'Extra', change: 'remove', detail: null });
  });

  it('keeps an end\'s count of runs on this computer: not exported, and an import never changes it', () => {
    const { stores } = mac();
    const web = tempDir();
    const saved = stores.schedules!.save({ name: 'Six', draft: { cwd: web, prompt: 'a' }, rule: { kind: 'daily', time: '08:00', ends: { kind: 'after', runs: 6 } }, missed: 'run', paused: false });
    stores.schedules!.addDone(saved.id);
    stores.schedules!.addDone(saved.id);
    const file = roundTrip(stores);
    expect(file.schedules![0]).toMatchObject({ rule: { ends: { kind: 'after', runs: 6 } } });
    expect(JSON.stringify(file.schedules)).not.toContain('"done"');
    // An incoming count, higher or none, is no change, in Merge and Replace, and the count here stays.
    const other = { ...file, schedules: [{ ...(file.schedules![0] as object), rule: { kind: 'daily', time: '08:00', ends: { kind: 'after', runs: 6, done: 5 } } }] } as typeof file;
    for (const f of [file, other]) {
      for (const mode of ['merge', 'replace'] as const) {
        const plan = planImport(stores, f, { ...ALL, sections: ['schedules'], mode });
        expect(plan.preview.changes.filter((c) => c.section === 'schedules')).toEqual([]);
        plan.apply();
      }
    }
    expect(stores.schedules!.get(saved.id)!.rule.ends).toEqual({ kind: 'after', runs: 6, done: 2 });
    // A change to the rule keeps it too; a schedule new here starts at 0.
    planImport(stores, { ...other, schedules: [{ ...(other.schedules![0] as object), rule: { kind: 'daily', time: '09:00', ends: { kind: 'after', runs: 6, done: 5 } } }] }, { ...ALL, sections: ['schedules'], mode: 'replace' }).apply();
    expect(stores.schedules!.get(saved.id)!.rule).toEqual({ kind: 'daily', time: '09:00', ends: { kind: 'after', runs: 6, done: 2 } });
    const fresh = mac();
    planImport(fresh.stores, other, { ...ALL, sections: ['schedules'] }).apply();
    expect(fresh.stores.schedules!.get(saved.id)!.rule.ends).toEqual({ kind: 'after', runs: 6 });
  });

  it('credits an imported trigger\'s version to the import, and one from device sync to sync', () => {
    const before = mac();
    const web = tempDir();
    const saved = before.stores.triggers!.save({ projectRoot: web, name: 'CI', source: { kind: 'ci' }, prompt: 'Fix it', paused: false });
    // Without the history a backup carries, so only what the import itself makes shows.
    const bare = (f: ReturnType<typeof roundTrip>) => ({ ...f, triggerVersions: undefined });
    const file = bare(roundTrip(before.stores));

    const imported = mac();
    planImport(imported.stores, file, ALL).apply();
    expect(imported.stores.triggers!.history(saved.id).map((v) => v.by)).toEqual(['import']);
    // The same file again, or a change that touches nothing the trigger keeps, adds nothing.
    planImport(imported.stores, file, ALL).apply();
    expect(imported.stores.triggers!.history(saved.id)).toHaveLength(1);

    // Changed on the other computer: Replace puts it in as a new version.
    before.stores.triggers!.save({ ...before.stores.triggers!.get(saved.id)!, prompt: 'Fix it properly' });
    planImport(imported.stores, bare(roundTrip(before.stores)), { ...ALL, mode: 'replace' }).apply();
    expect(imported.stores.triggers!.history(saved.id).map((v) => [v.by, v.trigger.prompt])).toEqual([['import', 'Fix it properly'], ['import', 'Fix it']]);

    const synced = mac();
    planImport(synced.stores, file, { ...ALL, sections: ['triggers'], mode: 'replace', keepUnlisted: true, versionBy: 'sync' }).apply();
    expect(synced.stores.triggers!.history(saved.id).map((v) => v.by)).toEqual(['sync']);
    // Only its name changes: in place, and still a version.
    before.stores.triggers!.save({ ...before.stores.triggers!.get(saved.id)!, name: 'CI, renamed' });
    planImport(synced.stores, bare(roundTrip(before.stores)), { ...ALL, sections: ['triggers'], mode: 'replace', keepUnlisted: true, versionBy: 'sync' }).apply();
    expect(synced.stores.triggers!.history(saved.id).map((v) => [v.by, v.trigger.name])).toEqual([['sync', 'CI, renamed'], ['sync', 'CI']]);
  });

  it('keeps Watch only out of the file, so each computer keeps its own mode', () => {
    const before = mac();
    const web = tempDir();
    const saved = before.stores.triggers!.save({ projectRoot: web, name: 'CI', source: { kind: 'ci' }, prompt: 'Fix it', paused: false, watchOnly: true });
    const file = roundTrip(before.stores);
    expect(file.triggers!.some((t) => 'watchOnly' in (t as object))).toBe(false);
    const synced = mac();
    planImport(synced.stores, file, { ...ALL, sections: ['triggers'], mode: 'replace', keepUnlisted: true, versionBy: 'sync' }).apply();
    expect(synced.stores.triggers!.get(saved.id)!.watchOnly).toBe(false);
    // Watch only here, the same trigger from the other computer: unchanged, not replaced.
    synced.stores.triggers!.save({ ...synced.stores.triggers!.get(saved.id)!, watchOnly: true });
    const plan = planImport(synced.stores, file, { ...ALL, sections: ['triggers'], mode: 'replace', keepUnlisted: true, versionBy: 'sync' });
    plan.apply();
    expect(synced.stores.triggers!.get(saved.id)!.watchOnly).toBe(true);
  });

  it('carries a trigger\'s history in a backup, with the folder of this computer, and keeps it out of device sync\'s files', () => {
    const before = mac();
    const web = tempDir();
    const saved = before.stores.triggers!.save({ projectRoot: web, name: 'CI', source: { kind: 'ci' }, prompt: 'Fix it', paused: false });
    before.stores.triggers!.save({ ...saved, prompt: 'Fix it properly' }, {}, 'agent');
    const gone = before.stores.triggers!.save({ projectRoot: web, name: 'Gone', source: { kind: 'ci' }, prompt: 'Not in the file', paused: false });
    const file = roundTrip(before.stores);
    expect(file.triggerVersions).toHaveLength(3);
    // Any other export (one you share, device sync's) leaves them out unless it asks for them.
    expect(exportSettings(before.stores, { sections: ['triggers'], preferences: {}, appVersion: '1' }).triggerVersions).toBeUndefined();

    // On another computer, the folder is elsewhere: the history comes with it, pointed at the folder there.
    const after = mac();
    const there = tempDir();
    planImport(after.stores, { ...file, triggers: file.triggers!.filter((t) => (t as { id: string }).id === saved.id) }, { ...ALL, relocate: [{ from: web, to: there }] }).apply();
    const history = after.stores.triggers!.history(saved.id);
    // The trigger as it comes in is its newest version: the import adds no copy of it.
    expect(history.map((v) => [v.by, v.trigger.prompt, v.trigger.projectRoot])).toEqual([
      ['agent', 'Fix it properly', there],
      ['you', 'Fix it', there],
    ]);
    // The trigger that wasn't imported brings no history; importing again adds nothing.
    expect(after.stores.triggers!.history(gone.id)).toEqual([]);
    planImport(after.stores, { ...file, triggers: file.triggers!.filter((t) => (t as { id: string }).id === saved.id) }, { ...ALL, relocate: [{ from: web, to: there }] }).apply();
    expect(after.stores.triggers!.history(saved.id)).toHaveLength(2);

    // A backup from before history has none: the import makes its own version.
    const old = mac();
    const { triggerVersions: _versions, ...withoutHistory } = file;
    planImport(old.stores, withoutHistory, ALL).apply();
    expect(old.stores.triggers!.history(saved.id).map((v) => v.by)).toEqual(['import']);
    // A history entry nobody can read is skipped.
    const rough = mac();
    planImport(rough.stores, { ...file, triggerVersions: [...file.triggerVersions!, { id: 'x' }, 7] }, ALL).apply();
    expect(rough.stores.triggers!.history(saved.id)).toHaveLength(2);
  });

  it('keeps the history a trigger has here when a backup is imported again: recent versions stay, the import goes on top', () => {
    const here = mac();
    const web = tempDir();
    let trigger = here.stores.triggers!.save({ projectRoot: web, name: 'CI', source: { kind: 'ci' }, prompt: 'Fix it 0', paused: false });
    for (let i = 1; i < TRIGGER_VERSIONS_KEPT; i++) trigger = here.stores.triggers!.save({ ...trigger, prompt: `Fix it ${i}` });
    expect(here.stores.triggers!.history(trigger.id)).toHaveLength(TRIGGER_VERSIONS_KEPT);
    const backup = roundTrip(here.stores);
    for (let i = 0; i < 5; i++) trigger = here.stores.triggers!.save({ ...trigger, prompt: `Since the backup ${i}` });
    const before = here.stores.triggers!.history(trigger.id);
    planImport(here.stores, backup, { ...ALL, mode: 'replace' }).apply();
    const after = here.stores.triggers!.history(trigger.id);
    expect(after).toHaveLength(TRIGGER_VERSIONS_KEPT);
    expect(after[0]).toMatchObject({ by: 'import', trigger: { prompt: `Fix it ${TRIGGER_VERSIONS_KEPT - 1}` } });
    // Everything it had, newest first, under the import: what it was just before is the one under it.
    expect(after.slice(1).map((v) => v.id)).toEqual(before.slice(0, TRIGGER_VERSIONS_KEPT - 1).map((v) => v.id));
    expect(after[1]!.trigger.prompt).toBe('Since the backup 4');
  });

  it('keeps the history of a backup from another platform, with the folder of this computer', () => {
    const before = mac();
    const web = tempDir();
    const saved = before.stores.triggers!.save({ projectRoot: web, name: 'CI', source: { kind: 'ci' }, prompt: 'Fix it', paused: false });
    before.stores.triggers!.save({ ...saved, prompt: 'Fix it properly' });
    const file = roundTrip(before.stores);
    // The folder as the other platform writes it: a Windows path here on macOS and Linux, a POSIX one on Windows.
    const foreign = process.platform === 'win32' ? '/Users/someone/web' : 'C:\\Users\\someone\\web';
    const fromElsewhere = {
      ...file,
      triggers: file.triggers!.map((t) => ({ ...(t as object), projectRoot: foreign })),
      triggerVersions: file.triggerVersions!.map((v) => ({ ...(v as { trigger: object }), trigger: { ...(v as { trigger: object }).trigger, projectRoot: foreign } })),
    };
    const after = mac();
    const there = tempDir();
    planImport(after.stores, fromElsewhere, { ...ALL, relocate: [{ from: foreign, to: there }] }).apply();
    expect(after.stores.triggers!.get(saved.id)!.projectRoot).toBe(there);
    expect(after.stores.triggers!.history(saved.id).map((v) => [v.by, v.trigger.prompt, v.trigger.projectRoot])).toEqual([
      ['you', 'Fix it properly', there],
      ['you', 'Fix it', there],
    ]);
  });

  it('keeps what a trigger was as its first version when an import changes one that has no history', () => {
    const before = mac();
    const web = tempDir();
    const saved = before.stores.triggers!.save({ projectRoot: web, name: 'CI', source: { kind: 'ci' }, prompt: 'Fix it', paused: false });
    const file = roundTrip(before.stores);
    const here = mac();
    here.stores.triggers!.save({ ...saved, prompt: 'Mine, from before history' }, {}, null);
    expect(here.stores.triggers!.history(saved.id)).toEqual([]);
    planImport(here.stores, file, { ...ALL, mode: 'replace' }).apply();
    // The file's newest version is what the trigger is now: the import adds no copy of it.
    expect(here.stores.triggers!.history(saved.id).map((v) => [v.by, v.trigger.prompt])).toEqual([
      ['you', 'Fix it'],
      ['you', 'Mine, from before history'],
    ]);
  });

  it('carries triggers without what their checks found, and imports them paused', () => {
    const before = mac();
    const web = tempDir();
    const saved = before.stores.triggers!.save({ projectRoot: web, name: 'Issues for you', source: { kind: 'issues', label: 'switchboard', assignee: '@me' }, prompt: 'Work on {{event.title}}', stateLabels: { on: true }, paused: false });
    before.stores.triggers!.checked(saved.id, { at: 5, seen: { '#12': 'match' }, seeded: true });
    before.stores.triggers!.addEvent(saved.id, { key: '#13', kind: 'issue', title: 'An issue', url: 'https://github.com/o/r/issues/13', fields: {}, at: 1, context: null }, 'waiting');
    const file = roundTrip(before.stores);
    expect(file.triggers).toHaveLength(1);
    expect(JSON.stringify(file.triggers)).not.toMatch(/#12|seededAt|lastCheckedAt|An issue/);

    const after = mac();
    const plan = planImport(after.stores, file, ALL);
    expect(plan.preview.changes.filter((c) => c.section === 'triggers')).toEqual([{ section: 'triggers', label: 'Issues for you', change: 'add', detail: 'comes in paused' }]);
    plan.apply();
    const [imported] = after.stores.triggers!.list();
    expect(imported).toMatchObject({ id: saved.id, projectRoot: web, source: { kind: 'issues', label: 'switchboard', assignee: '@me' }, stateLabels: { on: true }, paused: true, pausedReason: 'Imported. Check it, then resume.', seededAt: null });
    expect(after.stores.triggers!.events()).toEqual([]);
    // The same file again changes nothing.
    expect(planImport(after.stores, file, ALL).preview.changes.filter((c) => c.section === 'triggers')).toEqual([]);

    // Resumed here; then only its name and priority change on the other computer: it changes in place and keeps running.
    after.stores.triggers!.setPaused(saved.id, false);
    after.stores.triggers!.checked(saved.id, { at: 7, seen: { '#20': 'match' }, seeded: true });
    before.stores.triggers!.save({ ...before.stores.triggers!.get(saved.id)!, name: 'Urgent issues', priority: 'high' });
    const renamed = roundTrip(before.stores);
    const replace = { ...ALL, mode: 'replace' as const };
    const quiet = planImport(after.stores, renamed, replace);
    expect(quiet.preview.changes.filter((c) => c.section === 'triggers')).toEqual([{ section: 'triggers', label: 'Urgent issues', change: 'change', detail: null }]);
    quiet.apply();
    expect(after.stores.triggers!.get(saved.id)).toMatchObject({ name: 'Urgent issues', priority: 'high', paused: false, seededAt: 7 });
    expect(after.stores.triggers!.seen(saved.id)).toEqual({ '#20': 'match' });
    // Any other change still comes in paused.
    before.stores.triggers!.save({ ...before.stores.triggers!.get(saved.id)!, prompt: 'Fix {{event.title}}' });
    const changed = planImport(after.stores, roundTrip(before.stores), replace);
    expect(changed.preview.changes.filter((c) => c.section === 'triggers')).toEqual([{ section: 'triggers', label: 'Urgent issues', change: 'change', detail: 'comes in paused' }]);
  });

  it('carries where a copy came from, drops a link to an original that is nowhere, and keeps it for device sync', () => {
    const before = mac();
    const web = tempDir();
    const api = tempDir();
    const original = before.stores.triggers!.save({ projectRoot: web, name: 'CI', source: { kind: 'ci' }, prompt: 'Fix it', paused: false });
    const copy = before.stores.triggers!.save({ projectRoot: api, name: 'CI', source: { kind: 'ci' }, prompt: 'Fix it', paused: false, copiedFrom: { triggerId: original.id, at: 5 } });
    const file = roundTrip(before.stores);
    expect(file.triggers).toMatchObject([{ id: original.id, copiedFrom: null }, { id: copy.id, copiedFrom: { triggerId: original.id, at: 5 } }]);

    // The whole file: the original comes along, so the link stays.
    const after = mac();
    planImport(after.stores, file, ALL).apply();
    expect(after.stores.triggers!.get(copy.id)!.copiedFrom).toEqual({ triggerId: original.id, at: 5 });

    // Without its original (neither in the file nor here): the link goes.
    const alone = mac();
    const onlyCopy = { ...file, triggers: file.triggers!.filter((t) => (t as { id: string }).id === copy.id) };
    planImport(alone.stores, onlyCopy, ALL).apply();
    expect(alone.stores.triggers!.get(copy.id)!.copiedFrom).toBeNull();

    // The original is here, but Replace with a file without it takes it out: the link goes too.
    const replaced = mac();
    planImport(replaced.stores, file, ALL).apply();
    planImport(replaced.stores, onlyCopy, { ...ALL, mode: 'replace' }).apply();
    expect(replaced.stores.triggers!.get(original.id)).toBeNull();
    expect(replaced.stores.triggers!.get(copy.id)!.copiedFrom).toBeNull();
    // Merge keeps the original here, so the link stays.
    const merged = mac();
    planImport(merged.stores, { ...file, triggers: file.triggers!.filter((t) => (t as { id: string }).id === original.id) }, ALL).apply();
    planImport(merged.stores, onlyCopy, ALL).apply();
    expect(merged.stores.triggers!.get(copy.id)!.copiedFrom).toEqual({ triggerId: original.id, at: 5 });
    // The file has the original, but it is skipped here (its folder isn't on this computer): the link goes.
    const skipped = mac();
    const elsewhere = file.triggers!.map((t) => ((t as { id: string }).id === original.id ? { ...(t as object), projectRoot: join(tempDir(), 'not-here') } : t));
    planImport(skipped.stores, { ...file, triggers: elsewhere }, ALL).apply();
    expect(skipped.stores.triggers!.get(original.id)).toBeNull();
    expect(skipped.stores.triggers!.get(copy.id)!.copiedFrom).toBeNull();

    // Device sync brings the copy before its original: the link stays.
    const synced = mac();
    planImport(synced.stores, onlyCopy, { ...ALL, sections: ['triggers'], mode: 'replace', keepUnlisted: true }).apply();
    expect(synced.stores.triggers!.get(copy.id)!.copiedFrom).toEqual({ triggerId: original.id, at: 5 });

    // Synced from its original on the other computer (only the link's time changed): changed in place, without a pause.
    after.stores.triggers!.setPaused(copy.id, false);
    after.stores.triggers!.checked(copy.id, { at: 7, seen: {}, seeded: true });
    before.stores.triggers!.save({ ...before.stores.triggers!.get(copy.id)!, copiedFrom: { triggerId: original.id, at: 9 } });
    const quiet = planImport(after.stores, roundTrip(before.stores), { ...ALL, mode: 'replace' });
    expect(quiet.preview.changes.filter((c) => c.section === 'triggers')).toEqual([{ section: 'triggers', label: 'CI', change: 'change', detail: null }]);
    quiet.apply();
    expect(after.stores.triggers!.get(copy.id)).toMatchObject({ copiedFrom: { triggerId: original.id, at: 9 }, paused: false, seededAt: 7 });

    // A file from before copies keeps the link this computer has.
    const old = { ...file, triggers: file.triggers!.map((t) => Object.fromEntries(Object.entries(t as object).filter(([k]) => k !== 'copiedFrom'))) };
    expect(planImport(after.stores, old, { ...ALL, mode: 'replace' }).preview.changes.filter((c) => c.section === 'triggers' && c.label === 'CI' && c.detail === 'comes in paused')).toEqual([]);
  });

  it('carries Triggers settings and the switches, keeps yours on Merge, and a sync of one trigger leaves them alone', () => {
    const before = mac();
    const web = tempDir();
    const automation = before.stores.automation!;
    automation.saveTriggerSettings({ maxAtOnce: 4, whenOnAgain: 'start', newTriggers: { waiting: 'list', maxWaiting: 3, intervalMinutes: 10, profileId: null, model: null, workspace: 'worktree', stateLabels: false, doneWhenFinished: false } });
    const inAnHour = Date.now() + 3_600_000;
    automation.setGlobalSwitch(false, inAnHour);
    automation.setProjectSwitch(web, false);
    automation.setSchedulesSwitch(false);
    const trigger = before.stores.triggers!.save({ projectRoot: web, name: 'CI', source: { kind: 'ci' }, prompt: 'Fix it', paused: false, waiting: 'none', priority: 'high', afterPause: 'skip' });
    // The project order: a folder pointed elsewhere goes there, one that isn't on this computer drops out.
    const moved = tempDir();
    const gone = join(tempDir(), 'gone');
    automation.saveTriggerSettings({ highSlots: 2, projectOrder: [gone, web, moved] });
    const file = roundTrip(before.stores);
    expect(file.triggerSwitches).toEqual([{ path: web, switch: expect.objectContaining({ on: false }) }]);
    expect(file.triggers).toMatchObject([{ id: trigger.id, waiting: 'none', priority: 'high' }]);
    const elsewhere = tempDir();

    const after = mac();
    const plan = planImport(after.stores, file, { ...ALL, relocate: [{ from: moved, to: elsewhere }] });
    expect(plan.preview.changes.filter((c) => /Triggers settings|Triggers of|All schedules/.test(c.label))).toEqual([
      { section: 'triggers', label: 'Triggers settings', change: 'add', detail: 'all triggers come in off' },
      { section: 'triggers', label: `Triggers of ${basename(web)}`, change: 'add', detail: 'off' },
      { section: 'schedules', label: 'All schedules', change: 'change', detail: 'off' },
    ]);
    plan.apply();
    const mine = after.stores.automation!;
    expect(mine.triggerSettings()).toMatchObject({ maxAtOnce: 4, highSlots: 2, projectOrder: [web, elsewhere], whenOnAgain: 'start', newTriggers: { waiting: 'list', maxWaiting: 3 }, switch: { on: false, offUntil: inAnHour } });
    expect(mine.projectSwitch(web).on).toBe(false);
    expect(mine.schedulesSwitch().on).toBe(false);
    expect(after.stores.triggers!.list()).toMatchObject([{ waiting: 'none', priority: 'high', afterPause: 'skip' }]);

    // Merge keeps settings of yours that differ.
    mine.saveTriggerSettings({ maxAtOnce: 9 });
    expect(planImport(after.stores, file, ALL).preview.changes.filter((c) => c.label === 'Triggers settings')).toEqual([{ section: 'triggers', label: 'Triggers settings', change: 'keep', detail: 'yours differs' }]);

    // Turned on by an import: through the same path as Turn on, with no choice, so Triggers settings decide.
    const flips: unknown[][] = [];
    after.stores.triggerSwitch = (...args) => void flips.push(args);
    expect(mine.projectSwitch(web).on).toBe(false);
    planImport(after.stores, { kind: 'switchboard-settings', format: 1, appVersion: 'x', exportedAt: '', triggers: file.triggers, triggerSwitches: [] }, { ...ALL, sections: ['triggers'], mode: 'replace' }).apply();
    expect(flips).toContainEqual([{ kind: 'project', root: web }, true, null]);
    after.stores.triggerSwitch = undefined;

    // Device sync brings one trigger at a time (only `triggers`): the switches and settings stay as they are.
    mine.setGlobalSwitch(true);
    mine.setProjectSwitch(web, true);
    planImport(after.stores, { kind: 'switchboard-settings', format: 1, appVersion: 'x', exportedAt: '', triggers: file.triggers }, { sections: ['triggers'], mode: 'replace', relocate: [], preferences: DEFAULT_PREFERENCES, keepUnlisted: true }).apply();
    expect(mine.triggerSettings()).toMatchObject({ maxAtOnce: 9, switch: { on: true } });
    expect(mine.projectSwitches()).toEqual([]);
  });

  it('brings a time off that already passed, or reaches past a week, in as off until you turn it on', () => {
    const web = tempDir();
    const now = Date.now();
    const off = (offUntil: number) => ({ on: false, offSince: now - 60_000, offUntil });
    const file = {
      kind: 'switchboard-settings' as const,
      format: 1,
      appVersion: 'x',
      exportedAt: '',
      triggerSettings: TriggerSettings.parse({ switch: off(now - 1_000) }),
      triggerSwitches: [{ path: web, switch: off(now + 30 * 86_400_000) }],
      schedulesSwitch: off(now + 3_600_000),
    };
    const after = mac();
    planImport(after.stores, file, ALL).apply();
    const mine = after.stores.automation!;
    expect(mine.globalSwitch()).toMatchObject({ on: false, offUntil: null });
    expect(mine.projectSwitch(web)).toMatchObject({ on: false, offUntil: null });
    // A time within the week comes in as it is.
    expect(mine.schedulesSwitch()).toMatchObject({ on: false, offUntil: now + 3_600_000 });
  });

  it('keeps the pipeline a trigger starts, and skips one whose pipeline isn’t here', () => {
    const before = mac();
    const web = tempDir();
    const base = { projectRoot: web, source: { kind: 'ci' as const }, prompt: 'Fix {{event.workflow}}' };
    before.stores.triggers!.save({ ...base, name: 'Built in', start: { kind: 'pipeline', pipelineId: BUILT_IN_PIPELINES[0]!.id } });
    before.stores.triggers!.save({ ...base, name: 'Mine', start: { kind: 'pipeline', pipelineId: 'gone' } });
    const file = roundTrip(before.stores);

    const after = mac();
    const plan = planImport(after.stores, file, ALL);
    expect(plan.preview.changes.filter((c) => c.section === 'triggers')).toEqual([
      { section: 'triggers', label: 'Built in', change: 'add', detail: 'comes in paused' },
      { section: 'triggers', label: 'Mine', change: 'skip', detail: expect.stringMatching(/its pipeline isn’t on this/) },
    ]);
    plan.apply();
    expect(after.stores.triggers!.list().map((t) => t.start)).toEqual([{ kind: 'pipeline', pipelineId: BUILT_IN_PIPELINES[0]!.id, unattended: false, autoPush: false }]);
  });

  it('restores projects, icons, actions, choices, preferences and sessions on a clean Mac', () => {
    const before = mac();
    const [web, api] = [tempDir(), tempDir()];
    const iconFile = join(tempDir(), 'logo.png');
    writeFileSync(iconFile, PNG);
    before.stores.projects.add(web);
    before.stores.projects.add(api);
    before.stores.projects.reorder([api, web]);
    before.stores.projects.setIcon(web, { kind: 'file', path: iconFile });
    before.stores.projects.setIcon(api, { kind: 'emoji', value: '🚀' });
    before.stores.projects.rename(api, 'Backend');
    before.stores.projects.setDefaults(api, { model: 'opus', effort: null, permissionMode: 'plan', workspace: null, baseRef: null, branch: null, defaultBranch: null });
    before.stores.actions.save(null, action({ id: 'lint', command: 'npm run lint' }));
    before.stores.actions.save(null, action({ id: 'review', type: 'prompt', command: 'Review the diff' }));
    before.stores.actions.save(web, action({ id: 'dev', command: 'npm run dev', shortcut: 'cmd+shift+d', runOnWorktreeCreate: true }));
    before.stores.appState.set('editor.default', 'vscode');
    before.stores.appState.set('shell.path', '/usr/bin');
    before.stores.db.prepare("INSERT INTO session_flags (id, pinned, archived_at) VALUES ('s1', 1, NULL), ('s2', 0, 42), ('s3', 0, 7)").run();
    before.stores.db.prepare("INSERT INTO owned_sessions (id, created_at) VALUES ('s1', 1)").run();

    const file = roundTrip(before.stores, { ...DEFAULT_PREFERENCES, colorScheme: 'dark' });
    expect(file).toMatchObject({ kind: 'switchboard-settings', format: 2, appVersion: '1.2.3' });
    // Only the known app choices travel, never caches like the shell's PATH.
    expect(file.choices).toEqual({ 'editor.default': 'vscode' });

    const after = mac();
    const plan = planImport(after.stores, file, ALL);
    expect(plan.preview.missingFolders).toEqual([]);
    expect(plan.preview.changes.find((c) => c.label === 'Appearance')).toMatchObject({ change: 'change', detail: 'system → dark' });
    expect(plan.preview.changes.filter((c) => c.section === 'projects').map((c) => c.change)).toEqual(['add', 'add']);
    const { preferences } = plan.apply();
    expect(preferences).toEqual({ colorScheme: 'dark' });

    const projects = after.stores.projects.list(new Map());
    expect(projects.map((p) => p.root)).toEqual([api, web]);
    expect(projects[0]).toMatchObject({ name: 'Backend', nameSource: 'custom', icon: { kind: 'emoji', value: '🚀' }, defaults: { model: 'opus', permissionMode: 'plan' } });
    expect(projects[1]?.nameSource).toBe('folder');
    expect(projects[1]?.icon).toMatchObject({ kind: 'image' });
    expect(projects[1]?.iconSource).toBe('custom');

    const listed = Object.fromEntries(after.stores.actions.list(web).actions.map((a) => [a.id, a]));
    expect(listed.dev).toMatchObject({ scope: 'project', shortcut: 'cmd+shift+d', runOnWorktreeCreate: true, trusted: false });
    expect(listed.lint).toMatchObject({ scope: 'global', trusted: false });
    // Prompt actions only send a message, so they don't need approval.
    expect(listed.review).toMatchObject({ scope: 'global', trusted: true });
    after.stores.actions.approve(null, 'lint');
    expect(after.stores.actions.list(web).actions.find((a) => a.id === 'lint')?.trusted).toBe(true);

    expect(after.stores.appState.get('editor.default')).toBe('vscode');
    expect(after.stores.appState.get('shell.path')).toBeNull();
    expect(after.stores.db.prepare('SELECT id, pinned, archived_at FROM session_flags ORDER BY id').all()).toEqual([
      { id: 's1', pinned: 1, archived_at: null },
      { id: 's2', pinned: 0, archived_at: 42 },
      { id: 's3', pinned: 0, archived_at: 7 },
    ]);
    expect(after.stores.db.prepare('SELECT id FROM owned_sessions').all()).toEqual([{ id: 's1' }]);

    // Importing the same file again changes nothing.
    const again = planImport(after.stores, file, { ...ALL, preferences: { ...DEFAULT_PREFERENCES, colorScheme: 'dark' } });
    expect(again.preview.changes).toEqual([]);
    expect(again.preview.unchanged).toBeGreaterThan(5);
  });

  it('imports settled sessions from older files as archived, from the later moment', () => {
    const before = mac();
    const file = roundTrip(before.stores, DEFAULT_PREFERENCES);
    file.sessions = { pinned: [], owned: [], continued: [], settled: [{ id: 's1', at: 42 }, { id: 's2', at: 9 }], archived: [{ id: 's2', at: 7 }] };

    const after = mac();
    const plan = planImport(after.stores, file, ALL);
    expect(plan.preview.changes.filter((c) => c.section === 'sessions').map((c) => c.label)).toEqual(['2 sessions archived']);
    plan.apply();
    expect(after.stores.db.prepare('SELECT id, archived_at FROM session_flags ORDER BY id').all()).toEqual([
      { id: 's1', archived_at: 42 },
      { id: 's2', archived_at: 9 },
    ]);
  });

  it('carries notes on sessions, and keeps yours where a session has one', () => {
    const before = mac();
    before.stores.db.prepare("INSERT INTO session_flags (id, note) VALUES ('s1', 'push after review'), ('s2', 'waiting on Jan')").run();
    const file = roundTrip(before.stores, DEFAULT_PREFERENCES);
    expect(file.sessions?.notes).toEqual([
      { id: 's1', note: 'push after review' },
      { id: 's2', note: 'waiting on Jan' },
    ]);

    const after = mac();
    after.stores.db.prepare("INSERT INTO session_flags (id, note) VALUES ('s2', 'mine')").run();
    const plan = planImport(after.stores, file, ALL);
    expect(plan.preview.changes.filter((c) => c.section === 'sessions').map((c) => c.label)).toEqual(['1 note on sessions']);
    plan.apply();
    expect(after.stores.db.prepare('SELECT id, note FROM session_flags ORDER BY id').all()).toEqual([
      { id: 's1', note: 'push after review' },
      { id: 's2', note: 'mine' },
    ]);
  });

  it('carries the pull requests that moved sessions to Done, and keeps yours', () => {
    const before = mac();
    before.stores.db.prepare("INSERT INTO session_flags (id, archived_at, done_pr, merged_at) VALUES ('s1', 5, 12, 5), ('s2', 6, 13, NULL)").run();
    const file = roundTrip(before.stores, DEFAULT_PREFERENCES);
    expect(file.sessions?.donePrs).toEqual([
      { id: 's1', pr: 12, mergedAt: 5 },
      { id: 's2', pr: 13, mergedAt: null },
    ]);
    const after = mac();
    after.stores.db.prepare("INSERT INTO session_flags (id, done_pr) VALUES ('s2', 99)").run();
    const plan = planImport(after.stores, file, ALL);
    expect(plan.preview.changes.filter((c) => c.section === 'sessions').map((c) => c.label)).toContain('1 session done by a merged pull request');
    plan.apply();
    expect(after.stores.db.prepare('SELECT id, done_pr, merged_at FROM session_flags ORDER BY id').all()).toEqual([
      { id: 's1', done_pr: 12, merged_at: 5 },
      { id: 's2', done_pr: 99, merged_at: null },
    ]);
  });

  it('carries reminders, and keeps yours', () => {
    const before = mac();
    before.stores.db.prepare("INSERT INTO session_flags (id, remind_at, reminded_at) VALUES ('s1', 100, NULL), ('s2', 200, 250)").run();
    const file = roundTrip(before.stores, DEFAULT_PREFERENCES);
    expect(file.sessions?.reminders).toEqual([
      { id: 's1', at: 100, remindedAt: null },
      { id: 's2', at: 200, remindedAt: 250 },
    ]);
    const after = mac();
    after.stores.db.prepare("INSERT INTO session_flags (id, remind_at) VALUES ('s2', 999)").run();
    const plan = planImport(after.stores, file, ALL);
    expect(plan.preview.changes.filter((c) => c.section === 'sessions').map((c) => c.label)).toContain('1 reminder');
    plan.apply();
    expect(after.stores.db.prepare('SELECT id, remind_at, reminded_at FROM session_flags ORDER BY id').all()).toEqual([
      { id: 's1', remind_at: 100, reminded_at: null },
      { id: 's2', remind_at: 999, reminded_at: null },
    ]);
  });

  it('only exports and imports the chosen sections', () => {
    const before = mac();
    const folder = tempDir();
    before.stores.projects.add(folder);
    before.stores.actions.save(null, action({ id: 'lint' }));
    const file = exportSettings(before.stores, { sections: ['actions'], preferences: DEFAULT_PREFERENCES, appVersion: '1' });
    expect(file.projects).toBeUndefined();
    expect(file.preferences).toBeUndefined();
    expect(file.actions?.global).toHaveLength(1);

    const full = roundTrip(before.stores);
    const after = mac();
    const plan = planImport(after.stores, full, { ...ALL, sections: ['projects'] });
    expect(plan.preview.sections).toEqual(['preferences', 'themes', 'profiles', 'projects', 'actions', 'schedules', 'triggers', 'prompts', 'personas', 'later', 'browser', 'choices', 'sessions']);
    expect(new Set(plan.preview.changes.map((c) => c.section))).toEqual(new Set(['projects']));
    plan.apply();
    expect(after.stores.actions.all()).toEqual([]);
  });

  it('merges by keeping your values, and replaces to match the file', () => {
    const source = mac();
    const [shared, onlyHere] = [tempDir(), tempDir()];
    source.stores.projects.add(shared);
    source.stores.projects.setIcon(shared, { kind: 'emoji', value: '🍋' });
    source.stores.projects.rename(shared, 'Lemon');
    source.stores.actions.save(null, action({ id: 'test', command: 'npm test' }));
    source.stores.actions.save(null, action({ id: 'build', command: 'npm run build' }));
    source.stores.appState.set('editor.default', 'zed');
    const file = roundTrip(source.stores, { ...DEFAULT_PREFERENCES, sidebarStyle: 'compact', colorScheme: 'light' });

    const target = mac();
    target.stores.projects.add(onlyHere);
    target.stores.projects.add(shared);
    target.stores.projects.setIcon(shared, { kind: 'emoji', value: '🍊' });
    target.stores.projects.rename(shared, 'Orange');
    target.stores.actions.save(null, action({ id: 'test', command: 'vitest' }));
    target.stores.actions.save(null, action({ id: 'build', command: 'npm run build' }));
    target.stores.actions.save(null, action({ id: 'mine', command: 'echo mine' }));
    target.stores.appState.set('editor.default', 'cursor');
    const prefs = { ...DEFAULT_PREFERENCES, colorScheme: 'dark' as const };

    const merge = planImport(target.stores, file, { ...ALL, preferences: prefs });
    const byLabel = Object.fromEntries(merge.preview.changes.map((c) => [c.label, c]));
    expect(byLabel[shared]).toMatchObject({ change: 'keep', detail: 'your name and icon differ' });
    expect(byLabel['test · all projects']).toMatchObject({ change: 'keep' });
    expect(byLabel['Default editor']).toMatchObject({ change: 'keep' });
    // Your appearance is kept; the sidebar style was still the default, so the file's fills it in.
    expect(byLabel.Appearance).toMatchObject({ change: 'keep' });
    expect(merge.apply().preferences).toEqual({ sidebarStyle: 'compact' });
    expect(target.stores.projects.list(new Map()).find((p) => p.root === shared)).toMatchObject({ name: 'Orange', icon: { kind: 'emoji', value: '🍊' } });
    expect(target.stores.actions.all().map((a) => a.action.id).sort()).toEqual(['build', 'mine', 'test']);

    const replace = planImport(target.stores, file, { ...ALL, mode: 'replace', preferences: prefs });
    expect(replace.preview.changes.filter((c) => c.change === 'remove').map((c) => c.label)).toEqual([onlyHere, 'mine · all projects']);
    expect(replace.apply().preferences).toEqual({ colorScheme: 'light', sidebarStyle: 'compact' });
    expect(target.stores.projects.addedRoots()).toEqual([shared]);
    expect(target.stores.projects.list(new Map())[0]).toMatchObject({ name: 'Lemon', icon: { kind: 'emoji', value: '🍋' } });
    const actions = Object.fromEntries(target.stores.actions.list(shared).actions.map((a) => [a.id, a]));
    expect(Object.keys(actions).sort()).toEqual(['build', 'test']);
    // A changed command needs approval; the identical one you already had stays approved.
    expect(actions.test).toMatchObject({ command: 'npm test', trusted: false });
    expect(actions.build).toMatchObject({ trusted: true });
    expect(target.stores.appState.get('editor.default')).toBe('zed');
  });

  it('imports a file link choice only when the file marks it as picked, and never lists the revision', () => {
    const importWith = (fileLinkClick: string, fileLinkClickRevision?: number) => {
      const target = mac();
      const file = roundTrip(target.stores);
      file.preferences = { fileLinkClick, ...(fileLinkClickRevision === undefined ? {} : { fileLinkClickRevision }) };
      return planImport(target.stores, file, { ...ALL, mode: 'replace' });
    };
    // An old export: "file-manager" was the default then, so it says nothing about a choice.
    const old = importWith('file-manager');
    expect(old.apply().preferences).toEqual({});
    expect(old.preview.changes.filter((c) => c.section === 'preferences')).toEqual([]);
    // A new export carries the revision; the revision itself is not a line in the preview.
    const picked = importWith('file-manager', FILE_LINK_CLICK_REVISION);
    expect(picked.apply().preferences).toEqual({ fileLinkClick: 'file-manager' });
    expect(picked.preview.changes.filter((c) => c.section === 'preferences').map((c) => c.label)).toEqual(['Clicking a file link']);
    expect(importWith('editor').apply().preferences).toEqual({ fileLinkClick: 'editor' });
  });

  it('keeps the helper model on this computer: a file never carries it and an import never sets it', () => {
    const picked = { ...DEFAULT_PREFERENCES, helperModel: { profileId: 'copilot-1', model: 'gpt-6-luna' } };
    const target = mac();
    const file = roundTrip(target.stores, picked);
    expect(file.preferences).not.toHaveProperty('helperModel');
    // A file from a build that did carry it changes nothing and has no line in the preview.
    file.preferences = { colorScheme: 'dark', helperModel: { profileId: 'other-account', model: 'x' } };
    const plan = planImport(target.stores, file, { ...ALL, mode: 'replace', preferences: picked });
    expect(plan.apply().preferences).toEqual({ colorScheme: 'dark' });
    expect(plan.preview.changes.filter((c) => c.section === 'preferences').map((c) => c.label)).toEqual(['Appearance']);
  });

  it('skips folders missing on this Mac unless they are pointed elsewhere', () => {
    const source = mac();
    const gone = tempDir();
    source.stores.projects.add(gone);
    source.stores.projects.setIcon(gone, { kind: 'emoji', value: '📦' });
    source.stores.actions.save(gone, action({ id: 'dev' }));
    const file = roundTrip(source.stores);
    rmSync(gone, { recursive: true });

    const target = mac();
    const skipped = planImport(target.stores, file, ALL);
    expect(skipped.preview.missingFolders).toEqual([gone]);
    expect(skipped.preview.changes.filter((c) => c.section !== 'preferences').map((c) => [c.section, c.change])).toEqual([
      ['projects', 'skip'],
      ['actions', 'skip'],
    ]);

    const moved = tempDir();
    const plan = planImport(target.stores, file, { ...ALL, relocate: [{ from: gone, to: moved }] });
    expect(plan.preview.missingFolders).toEqual([]);
    expect(plan.preview.changes.find((c) => c.section === 'projects')).toMatchObject({ label: moved, change: 'add', detail: `from ${gone}` });
    plan.apply();
    expect(target.stores.projects.list(new Map())[0]).toMatchObject({ root: moved, icon: { kind: 'emoji', value: '📦' } });
    expect(target.stores.actions.list(moved).actions.map((a) => a.id)).toEqual(['dev']);
  });

  it('reads a file from another platform: its folders count as missing until pointed at folders here', () => {
    const source = mac();
    const folder = tempDir();
    source.stores.projects.add(folder);
    const file = roundTrip(source.stores);
    // The same project as another platform writes it: a Mac folder on Windows, a Windows folder elsewhere.
    const foreign = process.platform === 'win32' ? '/Users/me/dev/app' : 'C:\\Users\\me\\dev\\app';
    const text = JSON.stringify(file).split(JSON.stringify(folder).slice(1, -1)).join(JSON.stringify(foreign).slice(1, -1));
    const fromElsewhere = parseSettingsFile(JSON.parse(text));
    if ('error' in fromElsewhere) throw new Error(fromElsewhere.error);

    const target = mac();
    expect(planImport(target.stores, fromElsewhere.file, ALL).preview.missingFolders).toEqual([foreign]);
    const plan = planImport(target.stores, fromElsewhere.file, { ...ALL, relocate: [{ from: foreign, to: folder }] });
    expect(plan.preview.missingFolders).toEqual([]);
    plan.apply();
    expect(target.stores.projects.list(new Map()).map((p) => p.root)).toEqual([folder]);
  });

  it('skips unreadable entries instead of refusing the file', () => {
    const folder = tempDir();
    const path = join(tempDir(), 'settings.json');
    writeFileSync(
      path,
      JSON.stringify({
        kind: 'switchboard-settings',
        format: 1,
        future: 'ignored',
        projects: [{ path: 'relative/path' }, { path: folder, icon: { kind: 'emoji', value: '✨' }, defaults: { model: 'opus', effort: 'way-too-high' } }],
        actions: { global: [{ id: 'BAD ID', name: 'Bad', command: 'x' }, { id: 'ok', name: 'OK', command: 'true' }] },
      }),
    );
    const target = mac();
    const plan = planImport(target.stores, readSettingsFile(path), ALL);
    expect(plan.preview.changes.map((c) => [c.label, c.change])).toEqual([
      ['Project 1', 'skip'],
      [folder, 'add'],
      ['Bad · all projects', 'skip'],
      ['OK · all projects', 'add'],
    ]);
    plan.apply();
    // The defaults field that no longer validates is dropped; the rest is kept.
    expect(target.stores.projects.list(new Map())[0]?.defaults).toMatchObject({ model: 'opus', effort: null });
  });

  it('refuses files that are not settings files, damaged, or from a newer version', () => {
    const dir = tempDir();
    const write = (name: string, content: string) => {
      writeFileSync(join(dir, name), content);
      return join(dir, name);
    };
    expect(() => readSettingsFile(write('a.json', 'not json'))).toThrow(/not valid JSON/);
    expect(() => readSettingsFile(write('b.json', '{"actions": []}'))).toThrow(/not a Seshboard settings file/);
    expect(() => readSettingsFile(write('c.json', '{"kind": "switchboard-settings", "format": 99}'))).toThrow(/newer version of Seshboard/);
    expect(() => readSettingsFile(write('d.json', '{"kind": "switchboard-settings", "format": 1, "projects": "nope"}'))).toThrow(/damaged/);
    expect(() => readSettingsFile(join(dir, 'missing.json'))).toThrow(/No file/);
  });

  it('keeps the newest backups', () => {
    const { stores } = mac();
    const dir = join(tempDir(), 'backups');
    mkdirSync(dir);
    const file = exportSettings(stores, { sections: BACKUP_SECTIONS, preferences: DEFAULT_PREFERENCES, appVersion: '1' });
    let last = '';
    for (let i = 0; i < 12; i++) last = writeBackup(dir, file, new Date(Date.UTC(2026, 0, 1, 0, 0, i)));
    const kept = readdirSync(dir).sort();
    expect(kept).toHaveLength(10);
    expect(join(dir, kept.at(-1)!)).toBe(last);
    expect(JSON.parse(readFileSync(last, 'utf8'))).toMatchObject({ kind: 'switchboard-settings' });
  });

  it('counts the backups named before the rename by their time, so the oldest go first', () => {
    const { stores } = mac();
    const dir = join(tempDir(), 'backups');
    mkdirSync(dir);
    const file = exportSettings(stores, { sections: BACKUP_SECTIONS, preferences: DEFAULT_PREFERENCES, appVersion: '1' });
    for (let i = 0; i < 10; i++) writeFileSync(join(dir, `switchboard-settings-before-import-2025-01-01T00-00-0${i}-000Z.json`), '{}');
    writeBackup(dir, file, new Date(Date.UTC(2026, 0, 1)));
    const kept = readdirSync(dir);
    expect(kept).toHaveLength(10);
    expect(kept).toContain('seshboard-settings-before-import-2026-01-01T00-00-00-000Z.json');
    expect(kept).not.toContain('switchboard-settings-before-import-2025-01-01T00-00-00-000Z.json');
  });

  it('carries imported themes: adds new ones, keeps or replaces one with the same name, and skips broken ones', () => {
    const nord = { name: 'Nord', version: 1, dark: { canvas: '#2e3440', accent: '#88c0d0' } };
    const paper = { name: 'Paper', version: 1, light: { canvas: '#fdf6e3', accent: '#b58900' } };
    const path = join(tempDir(), 'switchboard-settings.json');
    const exported = exportSettings(mac().stores, { sections: ['themes'], preferences: DEFAULT_PREFERENCES, themes: [nord, paper, { name: 'Broken' }], appVersion: '1.2.3' });
    // Only valid themes are written.
    expect(exported.themes).toEqual([nord, paper]);
    writeSettingsFile(path, { ...exported, themes: [nord, paper, { name: 'Bad', version: 1, dark: { colors: { bg: 'url(x)' } } }] });
    const file = readSettingsFile(path);

    const here = mac();
    const mine = { ...nord, dark: { canvas: '#000000' } };
    const merge = planImport(here.stores, file, { ...ALL, sections: ['themes'], themes: [mine] });
    expect(merge.preview.changes).toEqual([
      { section: 'themes', label: 'Nord', change: 'keep', detail: 'you have a theme with this name' },
      { section: 'themes', label: 'Paper', change: 'add', detail: null },
      { section: 'themes', label: 'Theme 3', change: 'skip', detail: expect.stringMatching(/^dark\.colors\.bg uses url/) },
    ]);
    expect(merge.apply().themes).toEqual([{ raw: paper, how: 'add' }]);

    const replace = planImport(here.stores, file, { ...ALL, sections: ['themes'], mode: 'replace', themes: [mine, paper] });
    expect(replace.preview.unchanged).toBe(1);
    expect(replace.apply().themes).toEqual([{ raw: nord, how: 'replace' }]);
  });
  it('carries Claude profiles: folders, looks, defaults, the default profile and which project uses which', () => {
    const before = mac();
    const [work, project] = [tempDir(), tempDir()];
    before.stores.projects.add(project);
    const id = before.stores.profiles.add('Work', 'blue', work);
    before.stores.profiles.setDefaults(id, { model: 'opus', effort: null, permissionMode: null, workspace: null, baseRef: null });
    before.stores.profiles.setDefault(id);
    before.stores.profiles.linkProject(project, id);

    const file = roundTrip(before.stores);
    expect(file.profiles?.list).toHaveLength(2);
    expect(file.profiles?.default).toBe(work);

    const after = mac();
    const plan = planImport(after.stores, file, ALL);
    expect(plan.preview.changes.filter((c) => c.section === 'profiles').map((c) => c.change)).toEqual(['add', 'change', 'add']);
    plan.apply();

    const snapshot = after.stores.profiles.snapshot();
    const imported = snapshot.profiles.find((p) => p.configDir === work);
    expect(imported).toMatchObject({ name: 'Work', color: 'blue', defaults: { model: 'opus' }, isDefault: true });
    expect(after.stores.profiles.projectProfile(project)).toBe(imported?.id);

    // Importing it again changes nothing; Replace removes a profile the file lacks.
    expect(planImport(after.stores, file, { ...ALL, sections: ['profiles'] }).preview.changes).toEqual([]);
    const extra = after.stores.profiles.add('Extra', 'red', tempDir());
    const replace = planImport(after.stores, file, { ...ALL, sections: ['profiles'], mode: 'replace' });
    expect(replace.preview.changes.map((c) => [c.label, c.change])).toEqual([['Extra', 'remove']]);
    replace.apply();
    expect(after.stores.profiles.has(extra)).toBe(false);
  });
});
