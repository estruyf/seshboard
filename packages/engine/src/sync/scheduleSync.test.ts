import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ownerGone, runsOnOptions, type Schedule, type ScheduleRunsOn } from '@seshboard/protocol';
import { ActionStore } from '../actions/actionStore.ts';
import { createAppStateStore } from '../db/appState.ts';
import { openCacheDatabase, type CacheDatabase } from '../db/database.ts';
import { ProfileStore } from '../profiles/profileStore.ts';
import { ProjectRegistry } from '../projects/projectRegistry.ts';
import { HANDOVER_MS, SchedulePlaces } from '../schedules/schedulePlaces.ts';
import { Scheduler } from '../schedules/scheduler.ts';
import { ScheduleStore } from '../schedules/scheduleStore.ts';
import { ProjectLinker } from './projectLinker.ts';
import { memoryBridge, SecretVault } from './secretVault.ts';
import { SeshboardSource } from './seshboardItems.ts';
import { SharedSchedules } from './sharedSchedules.ts';
import { SyncService } from './syncService.ts';
import { SyncStateStore } from './syncState.ts';
import { lineModes } from './syncLines.ts';
import { lineOf, partOf } from './syncWiring.ts';

// Which computer runs a synced schedule, with two (or three) computers, each with its own database, scheduler and clone
// of one real Git repository. Git in here takes a while on a busy CI runner.
const GIT = { timeout: 180_000 };

const saved = { tz: process.env.TZ, global: process.env.GIT_CONFIG_GLOBAL, system: process.env.GIT_CONFIG_NOSYSTEM };
let configDir = '';
beforeAll(() => {
  configDir = mkdtempSync(join(tmpdir(), 'sb-schedule-sync-'));
  writeFileSync(join(configDir, 'gitconfig'), '');
  Object.assign(process.env, { TZ: 'Europe/Brussels', GIT_CONFIG_GLOBAL: join(configDir, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' });
});
const putBack = (key: string, value: string | undefined) => (value === undefined ? delete process.env[key] : (process.env[key] = value));
afterAll(() => {
  rmSync(configDir, { recursive: true, force: true });
  putBack('TZ', saved.tz);
  putBack('GIT_CONFIG_GLOBAL', saved.global);
  putBack('GIT_CONFIG_NOSYSTEM', saved.system);
});

const dirs: string[] = [];
const caches: CacheDatabase[] = [];
const closing: Array<{ close(): void }> = [];
afterEach(() => {
  closing.splice(0).forEach((c) => c.close());
  caches.splice(0).forEach((c) => c.close());
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true, maxRetries: 5 }));
});
const tempDir = (name: string) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `seshboard-${name}-`)));
  dirs.push(dir);
  return dir;
};
const gitIn = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' });

const SCHEDULES = 'seshboard:schedule';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Monday 14 December 2026, at a local time. */
const at = (h: number, min = 0, day = 14) => new Date(2026, 11, day, h, min).getTime();
const daily = (time: string) => ({ kind: 'daily' as const, time });

/** The world the computers share: the time, the repository they sync to, and what ran where. */
function world() {
  const url = join(tempDir('remote'), 'sync.git');
  gitIn(tempDir('cwd'), 'init', '--quiet', '--bare', url);
  const ran: string[] = [];
  const w = { now: at(9), url, ran };

  /** `old`: a Seshboard 1.6.0, which knows nothing of where a schedule runs. `was`: the same computer, updated. */
  function computer(name: string, { old = false, sync = true, was = null as { data: string; cwd: string; cache: CacheDatabase } | null } = {}) {
    const data = was?.data ?? tempDir(`data-${name}`);
    const cwd = was?.cwd ?? join(tempDir(`repo-${name}`), 'app');
    if (!was) {
      mkdirSync(cwd, { recursive: true });
      gitIn(cwd, 'init', '--quiet');
      gitIn(cwd, 'remote', 'add', 'origin', 'https://github.com/acme/app');
    }
    const cache = was?.cache ?? openCacheDatabase(join(data, 'cache.sqlite'));
    if (!was) caches.push(cache);
    const { db } = cache;
    const state = new SyncStateStore(db);
    const linker = new ProjectLinker({ state, knownFolders: () => [cwd] });
    const appState = createAppStateStore(db);
    const self = () => ({ id: state.deviceId(), name: state.deviceName() ?? name });
    const places = new SchedulePlaces(db, { self, shared: (folder) => state.backend() !== null && state.what().parts[SCHEDULES] !== false && linker.idOf(folder) !== null, now: () => w.now });
    const schedules = new ScheduleStore(db, () => w.now, old ? null : places);
    const stores = { db, appState, profiles: new ProfileStore(db, appState, { configDir: join(data, '.claude'), fromEnv: false }), projects: new ProjectRegistry(db, join(data, 'icons')), actions: new ActionStore(db), schedules };
    let changes = 0;
    const shared = new SharedSchedules({ schedules, places, self, on: () => state.backend() !== null, folders: () => [cwd], changed: () => changes++ });
    // What 1.6.0 sends and takes: it knows no `runsOn`.
    const strip = ({ runsOn: _runsOn, ...schedule }: Record<string, unknown>) => schedule;
    const seshboard = new SeshboardSource({ stores: stores as never, projects: linker, appSettings: () => state.appSettings(), applyAppSettings: (change, when) => state.applySyncedAppSettings(change, when), appVersion: old ? '1.6.0' : '1.6.1', home: data, changed: () => {}, shared: old ? { toSync: strip, fromSync: strip } : shared });
    const service = new SyncService({
      dataDir: data,
      state,
      linker,
      vault: new SecretVault(memoryBridge()),
      sources: () => (old ? [seshboard] : [seshboard, shared]),
      partOn: (id) => state.what().parts[partOf(id).key] !== false,
      ...(old ? {} : { schedules: shared, lines: { of: lineOf, modes: () => lineModes(state.what()), sources: () => [seshboard] } }),
      appVersion: old ? '1.6.0' : '1.6.1',
      platform: 'darwin',
      defaultDeviceName: name,
      log: () => {},
      changed: () => {},
      applied: () => {},
      manual: true,
      scryptCost: { N: 2 ** 10, r: 8, p: 1 },
      gh: null,
      now: () => w.now,
    });
    const scheduler = new Scheduler({
      store: schedules,
      ...(old ? {} : { places, refresh: () => service.syncNow('schedule') }),
      folderExists: () => true,
      sessionState: () => null,
      queued: () => false,
      hold: () => null,
      start: async (draft) => {
        const day = new Date(w.now);
        ran.push(`${name} ${draft.prompt} ${String(day.getHours()).padStart(2, '0')}:${String(day.getMinutes()).padStart(2, '0')}`);
        return `${name}-${ran.length}`;
      },
      queue: () => 'item',
      projectName: () => 'app',
      changed: () => {},
      ran: () => {},
      log: () => {},
      now: () => w.now,
    });
    closing.push(service, { close: () => scheduler.close() });
    const clone = join(data, 'sync', 'repo');
    return {
      name,
      data,
      cache,
      cwd,
      /** Schedules under What to sync… (the handler of `sync.setWhat` does the same). */
      tick: (on: boolean) => service.changeWhat(() => state.setWhat({ ...state.what(), parts: { [SCHEDULES]: on } }), on ? (id) => partOf(id).key === SCHEDULES : null),
      again: async () => {
        const { reached, lines } = await service.linesShared([SCHEDULES], (id) => schedules.get(id)?.paused ?? false);
        const { key: _key, ...change } = lines[0]!;
        return { reached, ...change };
      },
      state,
      places,
      schedules,
      service,
      scheduler,
      shared,
      changes: () => changes,
      join: () => service.setUp({ backend: { kind: 'git', url }, mode: 'merge' }),
      syncNow: () => service.syncNow(),
      on: (): ScheduleRunsOn => ({ kind: 'device', ...self() }),
      save: (prompt: string, time: string, extra: Record<string, unknown> = {}) => schedules.save({ name: prompt, draft: { cwd, prompt }, rule: daily(time), missed: 'run', paused: false, ...extra } as never),
      only: () => schedules.list()[0]!,
      offline: () => gitIn(clone, 'remote', 'set-url', 'origin', 'https://127.0.0.1:9/nowhere.git'),
      online: () => gitIn(clone, 'remote', 'set-url', 'origin', url),
      sync,
    };
  }
  return Object.assign(w, {
    computer,
    /** Goes on to a time, with every computer's timer looking each minute around it. */
    async until(time: number, ...computers: Array<ReturnType<typeof computer>>) {
      w.now = time;
      for (const c of computers) await c.scheduler.check();
    },
  });
}

/** Where the shared state is the same on each: a round on each changes nothing in the repository. */
async function settled(w: ReturnType<typeof world>, ...computers: Array<{ syncNow(): Promise<void> }>) {
  for (let i = 0; i < 2; i++) for (const c of computers) await c.syncNow();
  const head = gitIn(w.url, 'rev-parse', 'main');
  for (const c of computers) await c.syncNow();
  expect(gitIn(w.url, 'rev-parse', 'main')).toBe(head);
}

describe('a synced schedule runs on one computer', () => {
  it('runs where it was made, also one an agent saves there, and the other shows it', GIT, async () => {
    const w = world();
    const mac = w.computer('MacBook');
    const pc = w.computer('involv-elio');
    await mac.join();
    await pc.join();
    mac.save('from the Mac', '10:00');
    // save_schedule by an agent in a session on the PC ends in this same call on the PC, wherever it was approved.
    pc.save('from the PC', '10:00');
    await settled(w, mac, pc, mac);
    for (const c of [mac, pc]) expect(c.schedules.list().map((s) => [s.draft.prompt, s.runsOn?.kind === 'device' ? s.runsOn.name : s.runsOn, s.paused]).sort()).toEqual([['from the Mac', 'MacBook', false], ['from the PC', 'involv-elio', false]]);
    // Nothing new: a round tells nobody, since being told starts the next round.
    const told = mac.changes();
    for (let i = 0; i < 3; i++) (w.now += 1_000), await mac.syncNow();
    expect(mac.changes()).toBe(told);
    expect(mac.shared.computers().elsewhere).toEqual([mac.schedules.list().find((s) => s.draft.prompt === 'from the PC')!.id]);

    await w.until(at(10), mac, pc);
    await w.until(at(10, 1), pc, mac);
    expect(w.ran.sort()).toEqual(['MacBook from the Mac 10:00', 'involv-elio from the PC 10:00']);
    // Nothing is planned here for the other's.
    const next = pc.scheduler.nextDue();
    expect(next).toBe(at(10, 0, 15));
    mac.schedules.remove(mac.schedules.list().find((s) => s.draft.prompt === 'from the Mac')!.id);
    expect(mac.scheduler.nextDue()).toBeNull();
    // Run now runs it here, whoever owns it.
    const theirs = mac.schedules.list()[0]!;
    await mac.scheduler.runNow(theirs.id);
    expect(w.ran.at(-1)).toBe('MacBook from the PC 10:01');
  });

  it('keeps its computer through a rename, and edits, pauses and deletes from the other one', GIT, async () => {
    const w = world();
    const mac = w.computer('MacBook');
    const pc = w.computer('PC');
    await mac.join();
    await pc.join();
    const { id } = mac.save('brief', '10:00');
    await settled(w, mac, pc);
    mac.state.setDeviceName('Studio');
    w.now += 16 * MINUTE;
    await settled(w, mac, pc);
    expect(runsOnOptions(pc.shared.computers(), pc.cwd, pc.only().runsOn).map((o) => o.label)).toEqual(['PC (this computer)', 'Studio', 'Every computer']);

    w.now += MINUTE;
    pc.schedules.save({ ...pc.only(), rule: daily('11:00') } as never);
    await settled(w, pc, mac);
    expect(mac.only().rule).toMatchObject({ time: '11:00' });
    w.now += MINUTE;
    pc.schedules.setPaused(id, true);
    await settled(w, pc, mac);
    expect(mac.only()).toMatchObject({ paused: true, pausedReason: null });
    await w.until(at(11), mac, pc);
    expect(w.ran).toEqual([]);
    pc.schedules.setPaused(id, false);
    await settled(w, pc, mac);
    await w.until(at(11, 0, 15), mac, pc);
    expect(w.ran).toEqual(['MacBook brief 11:00']);
    pc.schedules.remove(id);
    await settled(w, pc, mac);
    expect(mac.schedules.list()).toEqual([]);
  });

  it('moves: the old computer runs what is due before it takes over, the new one what is due after', GIT, async () => {
    const w = world();
    const mac = w.computer('MacBook');
    const pc = w.computer('PC');
    await mac.join();
    await pc.join();
    const { id } = mac.save('brief', '10:00');
    await settled(w, mac, pc);
    // Taken over on the PC a minute before a run: that run is still the Mac's.
    w.now = at(9, 59);
    expect(pc.schedules.setRunsOn(id, pc.on())).toBe(true);
    expect(pc.only().runsOn).toMatchObject({ name: 'PC' });
    // Not in the sync yet: nothing changed who runs it.
    expect(pc.shared.computers()).toMatchObject({ elsewhere: [id], moving: [id] });
    await pc.syncNow();
    expect(pc.shared.computers()).toMatchObject({ elsewhere: [], moving: [] });
    await w.until(at(10), pc, mac);
    await w.until(at(10, 3), pc, mac);
    expect(w.ran).toEqual(['MacBook brief 10:00']);
    await w.until(at(10, 0, 15), mac, pc);
    expect(w.ran).toEqual(['MacBook brief 10:00', 'PC brief 10:00']);

    // Given away by the computer that has it.
    expect(pc.schedules.setRunsOn(id, mac.on())).toBe(true);
    await settled(w, pc, mac);
    await w.until(at(10, 0, 16), pc, mac);
    expect(w.ran.slice(2)).toEqual(['MacBook brief 10:00']);
  });

  it('looks at the sync before a run, so a move it had not heard of counts', GIT, async () => {
    const w = world();
    const mac = w.computer('MacBook');
    const pc = w.computer('PC');
    await mac.join();
    await pc.join();
    const { id } = mac.save('brief', '10:00');
    await settled(w, mac, pc);
    pc.schedules.setRunsOn(id, pc.on());
    await pc.syncNow();
    // The Mac didn't sync since: its own look finds the move.
    await w.until(at(10), mac, pc);
    expect(w.ran).toEqual(['PC brief 10:00']);
  });

  it('a move picked offline waits: the computer that had it runs it until the move is in the sync', GIT, async () => {
    const w = world();
    const mac = w.computer('MacBook');
    const pc = w.computer('PC');
    await mac.join();
    await pc.join();
    const { id } = mac.save('brief', '10:00');
    await settled(w, mac, pc);
    pc.offline();
    expect(pc.schedules.setRunsOn(id, pc.on())).toBe(true);
    await pc.syncNow();
    await w.until(at(10), pc, mac);
    expect(w.ran).toEqual(['MacBook brief 10:00']);
    pc.online();
    w.now = at(12);
    await pc.syncNow();
    await pc.syncNow();
    await settled(w, mac, pc);
    expect(mac.only().runsOn).toMatchObject({ name: 'PC' });
    await w.until(at(12, 5), pc, mac);
    expect(w.ran).toHaveLength(1);
    await w.until(at(10, 0, 15), mac, pc);
    expect(w.ran).toEqual(['MacBook brief 10:00', 'PC brief 10:00']);
  });

  it('the computer that has it is offline while it moves away: it may run once more, never from then on', GIT, async () => {
    const w = world();
    const mac = w.computer('MacBook');
    const pc = w.computer('PC');
    await mac.join();
    await pc.join();
    const { id } = mac.save('brief', '10:00');
    await settled(w, mac, pc);
    mac.offline();
    pc.schedules.setRunsOn(id, pc.on());
    await pc.syncNow();
    await w.until(at(10), mac, pc);
    // The one case that runs twice: the Mac can't know.
    expect(w.ran).toEqual(['MacBook brief 10:00', 'PC brief 10:00']);
    mac.online();
    await settled(w, mac, pc);
    await w.until(at(10, 0, 15), mac, pc);
    expect(w.ran.slice(2)).toEqual(['PC brief 10:00']);
  });

  it('two moves at once end on one computer', GIT, async () => {
    const w = world();
    const [mac, pc, mini] = [w.computer('MacBook'), w.computer('PC'), w.computer('Mini')] as const;
    for (const c of [mac, pc, mini]) await c.join();
    const { id } = mac.save('brief', '10:00');
    await settled(w, mac, pc, mini);
    // Both pick before either has synced, and both push from the same version.
    pc.schedules.setRunsOn(id, pc.on());
    w.now += 1_000;
    mini.schedules.setRunsOn(id, mini.on());
    await Promise.all([pc.syncNow(), mini.syncNow()]);
    await settled(w, pc, mini, mac);
    const owners = [mac, pc, mini].map((c) => (c.only().runsOn as { name: string }).name);
    expect(new Set(owners).size).toBe(1);
    await w.until(at(10), mac, pc, mini);
    expect(w.ran).toHaveLength(1);
    await w.until(at(10, 0, 15), mini, pc, mac);
    expect(w.ran).toHaveLength(2);
  });

  it('a run due while the change comes in is not lost', GIT, async () => {
    const w = world();
    const mac = w.computer('MacBook');
    const pc = w.computer('PC');
    await mac.join();
    await pc.join();
    mac.save('brief', '10:00');
    await settled(w, mac, pc);
    // Only its prompt changes on the PC, just before a run; the Mac hears of it just after the run was due.
    w.now = at(9, 59);
    pc.schedules.save({ ...pc.only(), draft: { ...pc.only().draft, prompt: 'changed' } } as never);
    await pc.syncNow();
    w.now = at(10, 0) + 5_000;
    await mac.syncNow();
    await w.until(at(10, 0) + 10_000, mac, pc);
    expect(w.ran).toEqual(['MacBook changed 10:00']);
  });

  it('runs on every computer when you pick that', GIT, async () => {
    const w = world();
    const mac = w.computer('MacBook');
    const pc = w.computer('PC');
    await mac.join();
    await pc.join();
    mac.save('brief', '10:00', { runsOn: { kind: 'every' } });
    await settled(w, mac, pc);
    expect(pc.shared.computers()).toMatchObject({ elsewhere: [], ask: null });
    await w.until(at(10), mac, pc);
    expect(w.ran).toEqual(['MacBook brief 10:00', 'PC brief 10:00']);
    // Back to one.
    pc.schedules.setRunsOn(pc.only().id, pc.on());
    await settled(w, pc, mac);
    await w.until(at(10, 0, 15), mac, pc);
    expect(w.ran.slice(2)).toEqual(['PC brief 10:00']);
  });

  it('without sync it runs on this computer, and a move counts at once', () => {
    const w = world();
    const mac = w.computer('MacBook');
    const { id } = mac.save('brief', '10:00');
    mac.shared.alone();
    expect(mac.only().runsOn).toEqual(mac.on());
    expect(mac.shared.computers()).toMatchObject({ synced: false, elsewhere: [], ask: null });
    expect(runsOnOptions(mac.shared.computers(), mac.cwd, mac.only().runsOn)).toEqual([]);
    expect(mac.schedules.setRunsOn(id, { kind: 'every' })).toBe(false);
  });
});

describe('schedules from before they had a computer', () => {
  /** Forgets where a schedule runs, as in a database an older Seshboard left. */
  const before = (c: ReturnType<ReturnType<typeof world>['computer']>) => c.schedules.list().forEach((s) => c.places.forget(s.id));

  it('go to this computer without a question when it is the only one', GIT, async () => {
    const w = world();
    const mac = w.computer('MacBook');
    mac.save('brief', '10:00');
    before(mac);
    await mac.join();
    await settled(w, mac);
    expect(mac.only().runsOn).toEqual(mac.on());
    expect(mac.shared.computers().ask).toBeNull();
  });

  it('go to the computer that made them when no other ran them later', GIT, async () => {
    const w = world();
    const mac = w.computer('MacBook', { old: false });
    const pc = w.computer('PC');
    mac.save('brief', '10:00');
    before(mac);
    // Both joined while neither knew of computers: the schedule came to the PC undecided.
    await mac.service.setUp({ backend: { kind: 'git', url: w.url }, mode: 'merge' });
    await pc.join();
    await settled(w, mac, pc);
    expect(mac.only().runsOn).toEqual(mac.on());
    expect(pc.only().runsOn).toEqual(mac.on());
  });

  it('are asked about once, together, when both ran them, and run as before until you answer', GIT, async () => {
    const w = world();
    const oldMac = w.computer('MacBook', { old: true });
    const oldPc = w.computer('PC', { old: true });
    await oldMac.join();
    await oldPc.join();
    oldMac.save('one', '10:00');
    oldPc.save('two', '10:00');
    await settled(w, oldMac, oldPc, oldMac);
    await w.until(at(10), oldMac, oldPc);
    expect(w.ran).toHaveLength(4);
    // Both update: the same databases with the new Seshboard are simulated by new computers holding the same schedules.
    const mac = w.computer('MacBook 2');
    const pc = w.computer('PC 2');
    for (const c of [mac, pc]) for (const s of oldMac.schedules.list()) {
      c.schedules.restore({ ...s, runsOn: null, draft: { ...s.draft, cwd: c.cwd } });
      c.schedules.setLastRun(s.id, { at: at(10), result: 'started', sessionId: 'x', itemId: null, reason: null });
    }
    w.now = at(11);
    await mac.join();
    await pc.join();
    await settled(w, mac, pc);
    // The old two are gone from the week by now only in name: they count as computers too, so it isn't clear.
    const ask = mac.shared.computers().ask!;
    expect(ask.ids).toHaveLength(2);
    expect(ask.twice).toBe(2);
    expect(pc.shared.computers().ask).toEqual(ask);
    w.ran.length = 0;
    await w.until(at(10, 0, 15), mac, pc);
    expect(w.ran).toHaveLength(4);
    // One answer, on either computer, for all of them.
    for (const id of ask.ids) pc.schedules.setRunsOn(id, pc.on());
    await settled(w, pc, mac);
    expect(mac.shared.computers().ask).toBeNull();
    w.ran.length = 0;
    await w.until(at(10, 0, 16), mac, pc);
    expect(w.ran.sort()).toEqual(['PC 2 one 10:00', 'PC 2 two 10:00']);
  });
});

describe('with a Seshboard 1.6.0 in the sync', () => {
  it('that one gets it paused, and the pause never comes back', GIT, async () => {
    const w = world();
    const mac = w.computer('MacBook');
    const old = w.computer('Old PC', { old: true });
    await mac.join();
    await old.join();
    mac.save('brief', '10:00');
    await settled(w, mac, old);
    expect(old.only()).toMatchObject({ paused: true, pausedReason: 'Runs on MacBook. Update Seshboard on this computer.' });
    expect(mac.only()).toMatchObject({ paused: false, pausedReason: null });
    expect(mac.shared.computers().others).toMatchObject([{ name: 'Old PC', old: true }]);
    await w.until(at(10), old, mac);
    expect(w.ran).toEqual(['MacBook brief 10:00']);

    // An edit there comes over without its pause.
    w.now += MINUTE;
    old.schedules.save({ ...old.only(), rule: daily('11:00') } as never);
    await settled(w, old, mac);
    expect(mac.only()).toMatchObject({ rule: { time: '11:00' }, paused: false });
    // Resumed there: it goes back to paused, and this one goes on.
    w.now += MINUTE;
    old.schedules.setPaused(old.only().id, false);
    await settled(w, old, mac);
    expect(old.only().paused).toBe(true);
    expect(mac.only().paused).toBe(false);
    // A pause here stays a pause, and Resume here resumes it.
    w.now += MINUTE;
    mac.schedules.setPaused(mac.only().id, true);
    await settled(w, mac, old);
    expect(mac.only().paused).toBe(true);
    mac.schedules.setPaused(mac.only().id, false);
    await settled(w, mac, old);
    expect(mac.only().paused).toBe(false);
    await w.until(at(11), old, mac);
    expect(w.ran.slice(1)).toEqual(['MacBook brief 11:00']);
  });

  it('a schedule made there goes on there, and a deleted one goes on both', GIT, async () => {
    const w = world();
    const mac = w.computer('MacBook');
    const old = w.computer('Old PC', { old: true });
    await mac.join();
    await old.join();
    old.save('theirs', '10:00');
    await settled(w, old, mac);
    expect(mac.only().runsOn).toMatchObject({ name: 'Old PC' });
    expect(old.only().paused).toBe(false);
    await w.until(at(10), old, mac);
    expect(w.ran).toEqual(['Old PC theirs 10:00']);
    old.schedules.remove(old.only().id);
    await settled(w, old, mac);
    expect(mac.schedules.list()).toEqual([]);
  });

  it('once it is updated, it knows where each runs and the pause is gone', GIT, async () => {
    const w = world();
    const mac = w.computer('MacBook');
    const old = w.computer('Old PC', { old: true });
    await mac.join();
    await old.join();
    mac.save('brief', '10:00');
    await settled(w, mac, old);
    // What 1.6.0 had in its database, now read by the new one.
    const pc = w.computer('New PC');
    pc.schedules.restore({ ...old.only(), runsOn: null, draft: { ...old.only().draft, cwd: pc.cwd } });
    // Its copy counts as the newer one, so the pause would win if it went out.
    w.now += MINUTE;
    pc.schedules.setPaused(pc.only().id, true, old.only().pausedReason);
    await pc.join();
    await settled(w, pc, mac);
    expect(mac.only().paused).toBe(false);
    expect(pc.only()).toMatchObject({ paused: false, pausedReason: null, runsOn: { name: 'MacBook' } });
    await w.until(at(10), pc, mac);
    expect(w.ran).toEqual(['MacBook brief 10:00']);
  });
});

describe('a computer that is gone', () => {
  it('says so once it missed runs, and never takes over by itself', GIT, async () => {
    const w = world();
    const mac = w.computer('MacBook');
    const mystic = w.computer('mystic');
    await mac.join();
    await mystic.join();
    mystic.save('brief', '10:00');
    await settled(w, mystic, mac);
    const gone = () => ownerGone(mac.only() as Schedule, mac.shared.computers());
    expect(gone()).toBeNull();
    await w.until(at(9, 0, 17), mac);
    await mac.syncNow();
    expect(gone()).toMatchObject({ name: 'mystic', missed: 3 });
    expect(w.ran).toEqual([]);
    mac.schedules.setRunsOn(mac.only().id, mac.on());
    await mac.syncNow();
    expect(gone()).toBeNull();
    await w.until(at(10, 0, 17), mac);
    expect(w.ran).toEqual(['MacBook brief 10:00']);
    // Back after days, it looks at the sync first, and makes up for nothing that is the Mac's now.
    await w.until(at(10, 5, 17), mystic);
    expect(w.ran.filter((r) => r.startsWith('mystic'))).toHaveLength(1);
    await w.until(at(10, 0, 18), mystic, mac);
    expect(w.ran.at(-1)).toBe('MacBook brief 10:00');
    expect(w.ran).toHaveLength(3);
  });

  it('gives a move time to arrive', () => {
    expect(HANDOVER_MS).toBeLessThan(HOUR);
  });
});

describe('Schedules ticked again under What to sync…', () => {
  /**
   * The case this is for: both on 1.6.0 and running everything, Schedules unticked on the Mac, the PC's schedules paused
   * there so they don't run twice, then both updated (the PC first), or only the Mac.
   */
  async function unticked(w: ReturnType<typeof world>, { madeBy = 'involv-elio', both = true }: { madeBy?: 'MacBook' | 'involv-elio'; both?: boolean } = {}) {
    const oldMac = w.computer('MacBook', { old: true });
    const oldPc = w.computer('involv-elio', { old: true });
    await oldMac.join();
    await oldPc.join();
    const { id } = (madeBy === 'MacBook' ? oldMac : oldPc).save('brief', '10:00');
    await settled(w, oldMac, oldPc, oldMac);
    await w.until(at(10), oldMac, oldPc);
    expect(w.ran.splice(0)).toHaveLength(2);
    await oldMac.tick(false);
    w.now += MINUTE;
    oldMac.schedules.setPaused(id, true);
    await settled(w, oldMac, oldPc);
    expect(oldPc.only().paused).toBe(false);
    w.now += MINUTE;
    const pc = both ? w.computer('involv-elio', { was: oldPc }) : oldPc;
    await settled(w, pc);
    const mac = w.computer('MacBook', { was: oldMac });
    await settled(w, mac, pc);
    return { id, mac, pc };
  }

  it('unticked, paused here, on there, updated, ticked again: the pause stays here, and the other computer keeps it', GIT, async () => {
    const w = world();
    const { id, mac, pc } = await unticked(w);
    // It made it and runs it, so it is the PC's without a question.
    expect(pc.only().runsOn).toEqual(pc.on());
    expect(mac.only().paused).toBe(true);

    w.now += MINUTE;
    expect(await mac.again()).toEqual({ reached: true, replaced: [{ id, name: 'brief', pause: 'resumed' }], removed: [], added: [], sent: [] });
    // Looking changed nothing.
    expect(mac.only().paused).toBe(true);
    await mac.tick(true);
    await settled(w, mac, pc);
    expect(mac.state.comingBack()).toEqual({});
    for (const c of [mac, pc]) expect(c.only()).toMatchObject({ paused: false, runsOn: { name: 'involv-elio' } });
    expect(mac.shared.computers()).toMatchObject({ elsewhere: [id], ask: null });
    await w.until(at(10, 0, 15), mac, pc);
    expect(w.ran).toEqual(['involv-elio brief 10:00']);

    // The Mac's own is in the history, and one click puts it back, then on both.
    const lost = mac.service.activity(50).filter((a) => a.kind === 'conflict');
    expect(lost.map((a) => a.itemId)).toEqual([`shared-schedule/${id}`]);
    await mac.service.restoreMine(lost[0]!.itemId!);
    await settled(w, mac, pc);
    expect(pc.only()).toMatchObject({ paused: true, runsOn: { name: 'involv-elio' } });
  });

  it.each(['MacBook', 'involv-elio'] as const)('nobody has it yet, made on %s: asks, and neither takes it nor runs it here until you pick', GIT, async (madeBy) => {
    const w = world();
    const { id, mac, pc } = await unticked(w, { madeBy, both: false });
    // While it was off, the copy here was this computer's own.
    expect(mac.only().runsOn).toEqual(mac.on());
    w.now += MINUTE;
    await mac.tick(true);
    await settled(w, mac, pc);
    expect(pc.only().paused).toBe(false);
    expect(mac.only()).toMatchObject({ paused: false, runsOn: null });
    expect(mac.shared.computers()).toMatchObject({ elsewhere: [id], ask: { ids: [id] } });
    await w.until(at(10, 0, 15), mac, pc);
    expect(w.ran.splice(0)).toEqual(['involv-elio brief 10:00']);
    // Picked here: from then on, without making up for what the PC ran.
    w.now = at(12, 0, 15);
    mac.schedules.setRunsOn(id, mac.on());
    await settled(w, mac, pc);
    await w.until(at(12, 10, 15), mac, pc);
    expect(w.ran).toEqual([]);
    await w.until(at(10, 0, 16), mac, pc);
    expect(w.ran).toEqual(['MacBook brief 10:00']);
  });

  it('deleted, edited, made or deleted on one side meanwhile: the sync wins, and only what is only here goes out', GIT, async () => {
    const w = world();
    const mac = w.computer('MacBook');
    const pc = w.computer('PC');
    await mac.join();
    await pc.join();
    const byName = (c: typeof mac, name: string) => c.schedules.list().find((s) => s.name === name);
    for (const name of ['deleted here', 'edited here', 'deleted there', 'same']) pc.save(name, '10:00');
    await settled(w, pc, mac);
    await mac.tick(false);
    w.now += MINUTE;
    mac.schedules.remove(byName(mac, 'deleted here')!.id);
    mac.schedules.save({ ...byName(mac, 'edited here')!, rule: daily('12:00') } as never);
    pc.schedules.remove(byName(pc, 'deleted there')!.id);
    mac.save('only here', '10:00');
    pc.save('new there', '10:00');
    await settled(w, mac, pc);
    expect(pc.schedules.list().map((s) => s.name).sort()).toEqual(['deleted here', 'edited here', 'new there', 'same']);

    const change = await mac.again();
    const names = (list: Array<{ name: string }>) => list.map((s) => s.name).sort();
    expect([names(change.replaced), names(change.removed), names(change.added), names(change.sent)]).toEqual([['edited here'], ['deleted there'], ['deleted here', 'new there'], ['only here']]);
    await mac.tick(true);
    await settled(w, mac, pc);
    for (const c of [mac, pc]) {
      expect(c.schedules.list().map((s) => [s.name, (s.runsOn as { name: string }).name]).sort()).toEqual([['deleted here', 'PC'], ['edited here', 'PC'], ['new there', 'PC'], ['only here', 'MacBook'], ['same', 'PC']]);
      expect(byName(c, 'edited here')!.rule).toMatchObject({ time: '10:00' });
    }
    const id = byName(mac, 'edited here')!.id;
    await mac.service.restoreMine(`seshboard/schedule/${id}`);
    await settled(w, mac, pc);
    expect(pc.schedules.get(id)!.rule).toMatchObject({ time: '12:00' });
  });

  it('ticked offline: nothing changes on either side until the sync answers', GIT, async () => {
    const w = world();
    const { mac, pc } = await unticked(w);
    mac.offline();
    expect((await mac.again()).reached).toBe(false);
    await mac.tick(true);
    await mac.syncNow();
    expect(mac.only().paused).toBe(true);
    expect(mac.state.comingBack()).not.toEqual({});
    mac.online();
    await settled(w, mac, pc);
    for (const c of [mac, pc]) expect(c.only()).toMatchObject({ paused: false, runsOn: { name: 'involv-elio' } });
  });
});
