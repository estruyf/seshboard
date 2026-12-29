import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProjectAction, type SyncLineMode } from '@seshboard/protocol';
import { deviceScope, readScopes, scopeStore } from './ownVersions.ts';
import { lineMode, lineModes, SYNC_LINES, withLineModes } from './syncLines.ts';
import { DEFAULT_WHAT } from './syncState.ts';
import { bare, computer, git, itemOf, location, read, repoText, settle, snapshot, storeOf, write, type Computer } from './testComputers.ts';

/*
 * Shared, Own or Off for each of Seshboard's lines in What to sync, between computers, through the real wiring.
 */

const PREFS = 'seshboard:preferences';
const SCHEDULES = 'seshboard:schedule';

/** A call as the window makes it. */
const call = <M extends keyof Computer['handlers']>(c: Computer, method: M, params: Parameters<Computer['handlers'][M]>[0]): Promise<Awaited<ReturnType<Computer['handlers'][M]>>> => Promise.resolve((c.handlers[method] as (p: unknown, context: unknown) => never)(params, {}));
const set = (c: Computer, modes: Record<string, SyncLineMode>, back?: 'replace' | 'merge' | 'mine') => call(c, 'sync.setWhat', { groups: {}, profiles: {}, parts: {}, modes, back: back ?? 'merge' });
const prefs = (c: Computer, preferences: Record<string, unknown>, at = Date.now()) => void c.state.reportAppSettings(preferences, [], at);
const prefsOf = (c: Computer) => c.state.appSettings()?.preferences;
const note = (c: Computer, name: string, text: string) => write(join(c.data, 'memory', `${name}.md`), text);
const noteOf = (c: Computer, name: string) => (existsSync(join(c.data, 'memory', `${name}.md`)) ? read(join(c.data, 'memory', `${name}.md`)) : null);
const scopeOf = (shared: string, c: Computer) => scopeStore(storeOf(shared), deviceScope(c.state.deviceId()));
const ownOf = (shared: string, c: Computer, id: string) => scopeOf(shared, c).readItems().items.get(id);
const ownPrefs = (shared: string, c: Computer) => JSON.parse(ownOf(shared, c, 'seshboard/preferences')!.files!['preferences.json']!) as unknown;
const sharedPrefs = (shared: string) => JSON.parse(itemOf(shared, 'seshboard/preferences')!.files!['preferences.json']!) as unknown;
const backups = (c: Computer) => (existsSync(join(c.data, 'sync', 'backups')) ? readdirSync(join(c.data, 'sync', 'backups')) : []);

describe('the lines of What to sync', () => {
  it('reads the choices from before Own, and sets one line without touching the others', () => {
    const before = { ...DEFAULT_WHAT, groups: { ...DEFAULT_WHAT.groups, memory: false }, parts: { [SCHEDULES]: false } };
    expect(lineMode(before, SCHEDULES)).toBe('off');
    expect(lineMode(before, 'memory')).toBe('off');
    expect(lineMode(before, PREFS)).toBe('shared');
    const own = withLineModes(before, { [SCHEDULES]: 'own', memory: 'own' });
    // To anything that only knows on and off, and to an older Seshboard, a line on Own is off.
    expect(own.parts[SCHEDULES]).toBe(false);
    expect(own.groups.memory).toBe(false);
    expect(lineMode(own, 'memory')).toBe('own');
    expect(lineModes(withLineModes(own, { [SCHEDULES]: 'shared', memory: 'shared' }))).toEqual(Object.fromEntries(SYNC_LINES.map((l) => [l.key, 'shared'])));
    // With all of Seshboard's settings off, one line Shared is only that line.
    const off = { ...DEFAULT_WHAT, groups: { ...DEFAULT_WHAT.groups, seshboard: false } };
    const one = lineModes(withLineModes(off, { [PREFS]: 'shared' }));
    expect(Object.entries(one).flatMap(([key, mode]) => (key.startsWith('seshboard:') && mode !== 'off' ? [key] : []))).toEqual([PREFS]);
  });
});

describe('Shared, Own and Off between computers', () => {
  it('keeps each computer’s own version apart, in the sync under that computer', async () => {
    const shared = location();
    const [mac, office, desk] = [computer('Mac'), computer('Office'), computer('Desk')];
    prefs(mac, { theme: 'dark' });
    await mac.join(shared);
    await office.join(shared);
    await desk.join(shared);
    await settle(mac, office, desk);
    expect(prefsOf(desk)).toEqual({ theme: 'dark' });

    await set(office, { [PREFS]: 'own' });
    await set(desk, { [PREFS]: 'off' });
    prefs(office, { theme: 'office' });
    prefs(desk, { theme: 'desk' });
    prefs(mac, { theme: 'light' });
    await settle(mac, office, desk);
    expect([prefsOf(mac), prefsOf(office), prefsOf(desk)]).toEqual([{ theme: 'light' }, { theme: 'office' }, { theme: 'desk' }]);
    expect(sharedPrefs(shared)).toEqual({ theme: 'light' });
    expect(ownPrefs(shared, office)).toEqual({ theme: 'office' });
    // Off is in the sync nowhere.
    expect(readScopes(storeOf(shared)).map((s) => s.owner.name)).toEqual(['Office']);
    expect(snapshot(shared)).not.toContain('\\"desk\\"');

    const info = await call(mac, 'sync.lines', {});
    expect(info.devices.map((d) => [d.name, d.modes?.[PREFS], Object.keys(d.own)]).sort()).toEqual([['Desk', 'off', []], ['Mac', 'shared', []], ['Office', 'own', [PREFS]]]);

    const before = snapshot(shared);
    await settle(mac, office, desk);
    expect(snapshot(shared)).toBe(before);
  });

  it('each line can be Shared, Own or Off, and an item only goes where its line says', async () => {
    const shared = location();
    const [mac, office] = [computer('Mac'), computer('Office')];
    await mac.join(shared);
    await office.join(shared);
    const fill = (c: Computer, tag: string) => {
      prefs(c, { tag });
      c.state.setAppSettings({ ...c.state.appSettings()!, themes: [{ name: `t-${tag}` }], themesAt: Date.now() });
      c.stores.actions.save(null, ProjectAction.parse({ id: `action-${tag}`, name: tag, type: 'prompt', command: 'x' }));
      c.schedule(`schedule-${tag}`, null);
      c.stores.prompts.save({ name: `prompt-${tag}`, text: 'Do it', scope: { kind: 'global' } } as never);
      c.stores.browser.bookmarks.save({ id: `bm-${tag}`, url: `https://example.com/${tag}`, title: tag, favicon: null, folder: '', projectRoot: null, position: 0 } as never);
      note(c, `note-${tag}`, `memory ${tag}\n`);
      write(join(c.data, 'project-memory', `project-${tag}.md`), `project ${tag}\n`);
      write(join(c.home, 'canvases', `canvas-${tag}`, 'canvas.mjs'), `export default '${tag}';\n`);
    };
    const kinds = ['preferences', 'themes', 'action', 'schedule', 'prompt', 'bookmark'].map((k) => `seshboard:${k}`).concat('memory', 'projectMemory', 'canvases');
    for (const mode of ['own', 'off', 'shared'] as const) {
      await set(office, Object.fromEntries(kinds.map((k) => [k, mode])), 'merge');
      fill(office, mode);
      await settle(office, mac);
      const inShared = [...storeOf(shared).readItems().items.values()].filter((i) => !i.deleted).map((i) => i.id);
      const inOwn = [...scopeOf(shared, office).readItems().items.values()].filter((i) => !i.deleted).map((i) => JSON.stringify(i.files));
      const tagged = (list: string[]) => list.filter((text) => text.includes(mode)).length;
      const all = JSON.stringify([...storeOf(shared).readItems().items.values()].map((i) => [i.id, i.files]));
      if (mode === 'own') {
        expect(all).not.toContain('memory own');
        expect(all).not.toContain('schedule-own');
        expect(tagged(inOwn)).toBe(9);
      } else if (mode === 'off') {
        expect(snapshot(shared)).not.toMatch(/memory off|schedule-off|project off|prompt-off|canvas-off/);
      } else {
        expect(all).toContain('memory shared');
        expect(inShared).toContain('canvas/canvas-shared');
        expect(noteOf(mac, 'note-shared')).toBe('memory shared\n');
        expect(mac.stores.schedules.list().map((s) => s.name)).toContain('schedule-shared');
        expect(existsSync(join(mac.home, 'canvases', 'canvas-shared', 'canvas.mjs'))).toBe(true);
      }
    }
  });

  it('switching to Own starts from what is in use, and deleting there deletes nothing on the others', async () => {
    const shared = location();
    const [mac, office] = [computer('Mac'), computer('Office')];
    note(mac, 'a', 'shared a\n');
    note(mac, 'b', 'shared b\n');
    await mac.join(shared);
    await office.join(shared);
    await settle(mac, office);
    expect(noteOf(office, 'a')).toBe('shared a\n');
    await set(office, { memory: 'own' });
    await office.sync();
    expect(ownOf(shared, office, 'memory/personal/a.md')!.files).toEqual({ 'a.md': 'shared a\n' });
    rmSync(join(office.data, 'memory', 'a.md'));
    note(office, 'b', 'office b\n');
    note(mac, 'c', 'new on the mac\n');
    await settle(office, mac);
    expect([noteOf(mac, 'a'), noteOf(mac, 'b'), noteOf(office, 'c')]).toEqual(['shared a\n', 'shared b\n', null]);
    expect(ownOf(shared, office, 'memory/personal/a.md')!.deleted).toBe(true);
    // The deleted one is in this computer's own history.
    expect(scopeOf(shared, office).history('memory/personal/a.md').map((v) => v.files)).toEqual([{ 'a.md': 'shared a\n' }]);
    // A folder that is gone (a drive that is off) is never read as everything deleted.
    renameSync(join(office.data, 'memory'), join(office.data, 'memory-away'));
    await office.sync();
    expect(ownOf(shared, office, 'memory/personal/b.md')!.deleted).toBe(false);
  });

  it('switching to Shared says what changes, the shared version wins, and the own one stays', async () => {
    const shared = location();
    const [mac, office] = [computer('Mac'), computer('Office')];
    note(mac, 'same', 'shared\n');
    await mac.join(shared);
    await office.join(shared);
    await set(office, { memory: 'own' });
    note(office, 'same', 'office\n');
    note(office, 'only-office', 'office only\n');
    note(mac, 'new', 'from the mac\n');
    await settle(office, mac);

    const change = await call(office, 'sync.linesShared', { lines: ['memory'] });
    expect(change).toMatchObject({ reached: true, lines: [{ key: 'memory', replaced: [{ name: 'same.md' }], added: [{ name: 'new.md' }], sent: [{ name: 'only-office.md' }], removed: [] }] });

    // Only the shared version: what is only here leaves this computer, and reaches no other.
    await set(office, { memory: 'shared' }, 'replace');
    await settle(office, mac);
    expect([noteOf(office, 'same'), noteOf(office, 'new'), noteOf(office, 'only-office')]).toEqual(['shared\n', 'from the mac\n', null]);
    expect(noteOf(mac, 'only-office')).toBeNull();
    expect(backups(office)).toHaveLength(1);
    expect(office.state.comingBack()).toEqual({});
    expect(ownOf(shared, office, 'memory/personal/same.md')!.files).toEqual({ 'same.md': 'office\n' });
    const before = snapshot(shared);
    await settle(office, mac);
    expect(snapshot(shared)).toBe(before);

    // And back: the own version from before can come back.
    const info = await call(office, 'sync.lines', {});
    expect(info.devices.find((d) => d.thisDevice)!.own.memory!.items).toBe(2);
    await call(office, 'sync.copyOwn', { deviceId: office.state.deviceId(), lines: ['memory'] });
    expect([noteOf(office, 'same'), noteOf(office, 'only-office'), noteOf(office, 'new')]).toEqual(['office\n', 'office only\n', 'from the mac\n']);
    await settle(office, mac);
    expect(noteOf(mac, 'same')).toBe('shared\n');
    expect(noteOf(mac, 'only-office')).toBeNull();
  });

  it('Shared again with this computer’s version, or with both, deletes nothing anywhere', async () => {
    for (const back of ['mine', 'merge'] as const) {
      const shared = location();
      const [mac, office] = [computer('Mac'), computer('Office')];
      note(mac, 'same', 'shared\n');
      note(mac, 'mac-only', 'mac\n');
      prefs(mac, { theme: 'mac' });
      await mac.join(shared);
      await office.join(shared);
      await set(office, { memory: 'own', [PREFS]: 'own' });
      note(office, 'same', 'office\n');
      rmSync(join(office.data, 'memory', 'mac-only.md'));
      note(office, 'office-only', 'office\n');
      prefs(office, { theme: 'office' });
      await settle(office, mac);
      await set(office, { memory: 'shared', [PREFS]: 'shared' }, back);
      await settle(office, mac);
      const winner = back === 'mine' ? 'office' : 'shared';
      for (const c of [mac, office]) {
        expect([noteOf(c, 'same'), noteOf(c, 'mac-only'), noteOf(c, 'office-only')]).toEqual([`${winner}\n`, 'mac\n', 'office\n']);
        expect(prefsOf(c)).toEqual({ theme: back === 'mine' ? 'office' : 'mac' });
      }
      // The version that lost is in the history of the shared one, or this computer's own.
      const kept = [...storeOf(shared).history('memory/personal/same.md'), ...[ownOf(shared, office, 'memory/personal/same.md')!]].map((v) => v.files?.['same.md']);
      expect(kept).toContain(back === 'mine' ? 'shared\n' : 'office\n');
    }
  });

  it('a line that was off before takes the shared version when it goes Shared, after a backup', async () => {
    const shared = location();
    const [mac, office] = [computer('Mac'), computer('Office')];
    prefs(mac, { theme: 'mac' });
    await mac.join(shared);
    await office.join(shared);
    await set(office, { [PREFS]: 'off' });
    prefs(office, { theme: 'office' }, Date.now() + 60_000);
    await settle(office, mac);
    await set(office, { [PREFS]: 'shared' }, 'replace');
    await settle(office, mac);
    expect([prefsOf(office), prefsOf(mac)]).toEqual([{ theme: 'mac' }, { theme: 'mac' }]);
    expect(JSON.stringify(read(join(office.data, 'sync', 'backups', backups(office)[0]!)))).toContain('office');
  });

  it('copies another computer’s own version, also of one that was reinstalled, with a backup and without starting a schedule twice', async () => {
    const shared = location();
    const [mac, office] = [computer('Mac'), computer('Office')];
    await mac.join(shared);
    await office.join(shared);
    await set(mac, { [PREFS]: 'own', [SCHEDULES]: 'own', 'seshboard:action': 'own' });
    prefs(mac, { theme: 'mac' });
    const nightly = mac.schedule('Nightly', null);
    mac.stores.actions.save(null, ProjectAction.parse({ id: 'build', name: 'Build', type: 'prompt', command: 'Build it' }));
    prefs(office, { theme: 'office' });
    office.schedule('Office only', null);
    await settle(mac, office);
    // The Mac is reinstalled: a new id, and the old one is taken off the list.
    await office.service.removeDevice(mac.state.deviceId());
    const fresh = computer('Mac again');
    const found = await call(fresh, 'sync.lines', { join: { backend: { kind: 'folder', path: shared } as never, unlock: null } });
    expect(found.devices.filter((d) => Object.keys(d.own).length).map((d) => [d.name, d.listed, Object.keys(d.own).sort()])).toEqual([['Mac', false, ['seshboard:action', PREFS, SCHEDULES].sort()]]);
    await fresh.join(shared);
    const done = await call(fresh, 'sync.copyOwn', { deviceId: mac.state.deviceId(), lines: [PREFS, SCHEDULES] });
    expect(done).toEqual({ copied: 2, waiting: [] });
    expect(prefsOf(fresh)).toEqual({ theme: 'mac' });
    expect(fresh.stores.schedules.get(nightly.id)).toMatchObject({ name: 'Nightly', paused: true, pausedReason: 'Copied from another device' });
    expect(fresh.stores.schedules.get(nightly.id)!.draft.cwd).toBe(fresh.project);
    expect(lineMode(fresh.state.what(), PREFS)).toBe('own');
    expect(fresh.state.what().own['seshboard:action']).toBeUndefined();

    // On one that has its own already: what is only there stays, and the rest is in a backup.
    const there = await call(office, 'sync.copyOwn', { deviceId: mac.state.deviceId(), lines: [PREFS, SCHEDULES] });
    expect(there.copied).toBe(2);
    expect(office.stores.schedules.list().map((s) => s.name).sort()).toEqual(['Nightly', 'Office only']);
    expect(backups(office)).toHaveLength(1);
    await settle(office, fresh);
    expect(ownPrefs(shared, office)).toEqual({ theme: 'mac' });
    expect(scopeOf(shared, office).history('seshboard/preferences').map((v) => JSON.parse(v.files!['preferences.json']!))).toEqual([{ theme: 'office' }]);
    await expect(call(office, 'sync.copyOwn', { deviceId: 'nobody', lines: [PREFS] })).rejects.toThrow('isn’t in the sync any more');
  });

  it('an own version can be brought back from its history', async () => {
    const shared = location();
    const mac = computer('Mac');
    await mac.join(shared);
    await set(mac, { memory: 'own' });
    note(mac, 'a', 'first\n');
    await mac.sync();
    note(mac, 'a', 'second\n');
    await mac.sync();
    const versions = mac.service.history('memory/personal/a.md');
    expect(versions.map((v) => v.current)).toEqual([true, false]);
    await mac.service.restore('memory/personal/a.md', versions[1]!.version);
    expect(noteOf(mac, 'a')).toBe('first\n');
    expect(itemOf(shared, 'memory/personal/a.md')).toBeUndefined();
    const before = snapshot(shared);
    await settle(mac);
    expect(snapshot(shared)).toBe(before);
  });

  it('asks once about the lines that were off, and changes none by itself', async () => {
    const shared = location();
    const mac = computer('Mac');
    prefs(mac, { theme: 'mac' });
    mac.schedule('Nightly', null);
    await mac.join(shared);
    // As 1.6.0 left it: two lines unticked, and one with nothing in it.
    mac.state.setWhat({ ...mac.state.what(), parts: { [PREFS]: false, [SCHEDULES]: false, 'seshboard:trigger': false } });
    await mac.sync();
    expect((await call(mac, 'sync.lines', {})).offer).toEqual([PREFS, SCHEDULES]);
    expect(lineMode(mac.state.what(), PREFS)).toBe('off');
    await call(mac, 'sync.declineOwn', {});
    expect((await call(mac, 'sync.lines', {})).offer).toEqual([]);
    expect(lineMode(mac.state.what(), PREFS)).toBe('off');
  });

  it('a token in an own version stays here too, and says so', async () => {
    const shared = location();
    const mac = computer('Mac');
    await mac.join(shared);
    await set(mac, { memory: 'own' });
    const token = `ghp_${'a1B2c3D4e5F6'.repeat(3)}`;
    note(mac, 'secret', `The key is ${token}\n`);
    await mac.sync();
    expect(snapshot(shared)).not.toContain(token);
    expect(mac.issues().filter((i) => i.kind === 'heldItem').map((i) => i.label)).toEqual(['secret.md stays on this device']);
  });
});

/**
 * Real Git, and a lot of it: the test with four computers starts about 1,300 git processes, which took 29-79s on Windows
 * runners when it passed. Windows as in syncService.test.ts.
 */
const GIT = { timeout: process.platform === 'win32' ? 180_000 : 90_000 };

describe('own versions in a Git repository', GIT, () => {
  const four = () => {
    const clocks = [0, -86_400_000, 3_600_000, 0];
    return ['Mac', 'Office', 'Laptop', 'Desk'].map((name, i) => computer(name, { now: () => Date.now() + clocks[i]! }));
  };

  it('two computers change their own and the shared version at once, with clocks that differ; then nothing more is committed', async () => {
    const url = bare();
    const all = four();
    const [mac, office, laptop, desk] = [all[0]!, all[1]!, all[2]!, all[3]!];
    prefs(mac, { theme: 'mac' });
    for (const c of all) await c.service.setUp({ backend: { kind: 'git', url }, mode: 'merge' });
    await settle(...all);
    await Promise.all([set(office, { [PREFS]: 'own' }), set(laptop, { [PREFS]: 'own' })]);
    prefs(office, { theme: 'office' });
    prefs(laptop, { theme: 'laptop' });
    prefs(mac, { theme: 'mac 2' }, Date.now() + 5);
    await Promise.all(all.map((c) => c.sync()));
    await settle(...all);
    expect(all.map(prefsOf)).toEqual([{ theme: 'mac 2' }, { theme: 'office' }, { theme: 'laptop' }, { theme: 'mac 2' }]);
    // Both go Shared at once.
    await Promise.all([set(office, { [PREFS]: 'shared' }, 'replace'), set(laptop, { [PREFS]: 'shared' }, 'replace')]);
    await settle(...all);
    expect(all.map(prefsOf)).toEqual(Array(4).fill({ theme: 'mac 2' }));
    const readme = git(url, 'show', 'HEAD:README.md');
    expect(readme).not.toContain('### Shared or own');
    await set(desk, { [PREFS]: 'own', memory: 'off' });
    await settle(...all);
    expect(git(url, 'show', 'HEAD:README.md')).toContain('| Preferences | Own | Shared | Shared | Shared |');
    const head = git(url, 'rev-parse', 'HEAD');
    await settle(...all);
    expect(git(url, 'rev-parse', 'HEAD')).toBe(head);
  });

  it('a computer that was offline for a while keeps its own version, and changes no shared one when it goes Shared', async () => {
    const url = bare();
    const [mac, office] = [computer('Mac'), computer('Office')];
    prefs(mac, { theme: 'mac' });
    for (const c of [mac, office]) await c.service.setUp({ backend: { kind: 'git', url }, mode: 'merge' });
    await settle(mac, office);
    renameSync(url, `${url}.away`);
    await set(office, { [PREFS]: 'own' });
    prefs(office, { theme: 'office' });
    await office.sync();
    await set(office, { [PREFS]: 'shared' }, 'replace');
    await office.sync();
    renameSync(`${url}.away`, url);
    prefs(mac, { theme: 'mac 2' });
    await settle(mac, office);
    expect([prefsOf(mac), prefsOf(office)]).toEqual([{ theme: 'mac 2' }, { theme: 'mac 2' }]);
    const info = await call(mac, 'sync.lines', {});
    expect(info.devices.find((d) => d.name === 'Office')!.own[PREFS]).toMatchObject({ items: 1 });
  });

  it('an encrypted sync seals own versions and choices too, and another computer can still copy them', async () => {
    const url = bare();
    const passphrase = 'correct horse battery';
    const [mac, office] = [computer('Mac'), computer('Office')];
    await mac.service.setUp({ backend: { kind: 'git', url }, mode: 'merge', encryption: { passphrase } });
    await set(mac, { memory: 'own' });
    note(mac, 'plan', 'a private plan\n');
    await mac.sync();
    expect(repoText(url)).not.toMatch(/private plan|plan\.md|"own"|"Mac"/);
    const join_ = { backend: { kind: 'git' as const, url }, unlock: { passphrase } };
    expect((await call(office, 'sync.lines', { join: join_ })).devices.find((d) => d.name === 'Mac')!.own.memory).toMatchObject({ items: 1 });
    await office.service.setUp({ ...join_, mode: 'merge' });
    await call(office, 'sync.copyOwn', { deviceId: mac.state.deviceId(), lines: ['memory'] });
    expect(noteOf(office, 'plan')).toBe('a private plan\n');
    // Moved by hand under another computer, it doesn't open.
    const clone = join(office.home, '.seshboard', 'sync', 'scopes');
    mkdirSync(join(clone, 'device-someone'), { recursive: true });
    writeFileSync(join(clone, 'device-someone', 'scope.json'), read(join(clone, deviceScope(mac.state.deviceId()), 'scope.json')));
    expect((await call(office, 'sync.lines', {})).devices.map((d) => d.name).sort()).toEqual(['Mac', 'Office']);
  });
});
