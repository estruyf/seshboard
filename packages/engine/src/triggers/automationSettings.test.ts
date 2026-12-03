import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openCacheDatabase } from '../db/database.ts';
import { removeDir } from '../util/removeDir.ts';
import { AutomationSettingsStore, switchEnded } from './automationSettings.ts';

const dirs: string[] = [];
const databases: { close(): void }[] = [];
afterEach(async () => {
  databases.splice(0).forEach((db) => db.close());
  await Promise.all(dirs.splice(0).map((d) => removeDir(d)));
});

function open(dir: string, now: () => number) {
  const cache = openCacheDatabase(join(dir, 'cache.sqlite'));
  databases.push(cache);
  return { cache, store: new AutomationSettingsStore(cache.db, now) };
}

describe('when switches were last off', () => {
  it('keeps each switch’s last time off, and forgets a removed project’s', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-automation-')));
    dirs.push(dir);
    const { store } = open(dir, () => 1_000);
    store.recordOff({ kind: 'all' }, { since: 100, until: 200 });
    store.recordOff({ kind: 'project', root: '/a' }, { since: 150, until: 300 });
    store.recordOff({ kind: 'project', root: '/b' }, { since: null, until: 400 });
    store.forgetProject('/a');
    store.forgetProject('/never-off');
    expect(store.lastOff({ kind: 'project', root: '/a' })).toBeNull();
    expect(store.lastOff({ kind: 'project', root: '/b' })).toEqual({ since: null, until: 400 });
    expect(store.lastOff({ kind: 'all' })).toEqual({ since: 100, until: 200 });
  });
});

describe('Triggers settings and switches', () => {
  it('starts with everything on and the defaults, saves a change without touching the rest, and keeps it across a restart', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-automation-')));
    dirs.push(dir);
    let now = 1_000;
    const { cache, store } = open(dir, () => now);
    expect(store.triggerSettings()).toMatchObject({ switch: { on: true, offSince: null, offUntil: null }, whenOnAgain: 'start', maxAtOnce: null, newTriggers: { waiting: 'none' } });
    expect(store.schedulesSwitch()).toEqual({ on: true, offSince: null, offUntil: null });
    expect(store.projectSwitches()).toEqual([]);

    store.saveTriggerSettings({ maxStartsPerDay: 20, activeHours: { days: [1, 2, 3, 4, 5], from: '09:00', to: '18:00' } });
    store.saveTriggerSettings({ usageGuardPercent: 80 });
    expect(store.triggerSettings()).toMatchObject({ maxStartsPerDay: 20, usageGuardPercent: 80, activeHours: { from: '09:00' } });
    // One field of what new triggers start with keeps the others.
    store.saveTriggerSettings({ newTriggers: { waiting: 'list', maxWaiting: 4, stateLabels: true } });
    store.saveTriggerSettings({ newTriggers: { intervalMinutes: 15 } });
    expect(store.triggerSettings().newTriggers).toMatchObject({ waiting: 'list', maxWaiting: 4, stateLabels: true, intervalMinutes: 15 });

    // Off for a while; off again keeps when it first went off.
    expect(store.setGlobalSwitch(false, 5_000)).toEqual({ on: false, offSince: 1_000, offUntil: 5_000 });
    now = 2_000;
    expect(store.setGlobalSwitch(false)).toEqual({ on: false, offSince: 1_000, offUntil: null });
    // Saving settings never changes the switch.
    store.saveTriggerSettings({ maxAtOnce: 2 });
    expect(store.globalSwitch().on).toBe(false);
    store.setProjectSwitch('/a', false, 3_000);
    store.setProjectSwitch('/b', false);
    store.setSchedulesSwitch(false);
    cache.close();
    databases.pop();

    const again = open(dir, () => now).store;
    expect(again.triggerSettings()).toMatchObject({ maxAtOnce: 2, maxStartsPerDay: 20, switch: { on: false, offSince: 1_000 } });
    expect(again.projectSwitches().map((p) => [p.root, p.switch.offUntil])).toEqual([
      ['/a', 3_000],
      ['/b', null],
    ]);
    expect(switchEnded(again.projectSwitch('/a'), 3_000)).toBe(true);
    expect(switchEnded(again.projectSwitch('/b'), 3_000)).toBe(false);
    again.setProjectSwitch('/a', true);
    expect(again.projectSwitches().map((p) => p.root)).toEqual(['/b']);
    expect(again.projectSwitch('/a')).toEqual({ on: true, offSince: null, offUntil: null });
    expect(again.schedulesSwitch()).toMatchObject({ on: false, offSince: 2_000 });
  });
});
