import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TRIGGER_VERSIONS_KEPT, type TriggerSave } from '@seshboard/protocol';
import { openCacheDatabase } from '../db/database.ts';
import { removeDir } from '../util/removeDir.ts';
import { TriggerStore } from './triggerStore.ts';

const dirs: string[] = [];
const databases: { close(): void }[] = [];
afterEach(async () => {
  databases.splice(0).forEach((db) => db.close());
  await Promise.all(dirs.splice(0).map((d) => removeDir(d)));
});

function setup() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-trigger-versions-')));
  dirs.push(dir);
  const { db } = openCacheDatabase(join(dir, 'cache.sqlite'));
  databases.push(db);
  let now = 1_000_000;
  const store = new TriggerStore(db, () => now);
  const base: TriggerSave = { projectRoot: dir, name: 'Issues', source: { kind: 'issues', label: 'seshboard', assignee: null, collaboratorsOnly: true }, prompt: 'Work on {{event.title}}', paused: false };
  return { dir, db, store, base, tick: (ms = 1000) => (now += ms) };
}

describe('trigger versions', () => {
  it('keeps a version per save, newest first, with who made it', () => {
    const { store, base, tick } = setup();
    const first = store.save(base);
    tick();
    store.save({ ...first, name: 'Renamed' }, {}, 'agent');
    tick();
    store.save({ ...first, name: 'Renamed again' }, {}, 'sync');
    const history = store.history(first.id);
    expect(history.map((v) => [v.by, v.trigger.name])).toEqual([['sync', 'Renamed again'], ['agent', 'Renamed'], ['you', 'Issues']]);
    expect(history[0]!.triggerId).toBe(first.id);
    expect(history[0]!.at).toBeGreaterThan(history[1]!.at);
    // Without what its checks keep.
    expect(Object.keys(history[0]!.trigger)).not.toContain('lastCheckedAt');
    expect(Object.keys(history[0]!.trigger)).not.toContain('seededAt');
  });

  it('makes no version for a save that changes nothing, a pause, a priority or a check', () => {
    const { store, base, tick } = setup();
    const trigger = store.save(base);
    tick();
    store.save({ ...store.get(trigger.id)! });
    store.setPaused(trigger.id, true);
    store.setPaused(trigger.id, false);
    store.setPriority(trigger.id, 'high');
    store.checked(trigger.id, { at: 5, seen: { '#1': 'match' }, seeded: true });
    store.rename(trigger.id, 'Changed in place');
    expect(store.history(trigger.id)).toHaveLength(1);
    // A save after those changes is a version, even when only the priority differs from the newest version.
    store.save({ ...store.get(trigger.id)!, name: 'Issues' });
    expect(store.history(trigger.id)).toHaveLength(2);
    expect(store.history(trigger.id)[0]!.trigger).toMatchObject({ priority: 'high', name: 'Issues' });
  });

  it('keeps the last 20 per trigger and leaves other triggers alone', () => {
    const { store, base, tick } = setup();
    const trigger = store.save(base);
    const other = store.save({ ...base, name: 'Other' });
    for (let i = 1; i <= TRIGGER_VERSIONS_KEPT + 5; i++) {
      tick();
      store.save({ ...trigger, name: `Name ${i}` });
    }
    const history = store.history(trigger.id);
    expect(history).toHaveLength(TRIGGER_VERSIONS_KEPT);
    expect(history[0]!.trigger.name).toBe(`Name ${TRIGGER_VERSIONS_KEPT + 5}`);
    expect(history.at(-1)!.trigger.name).toBe('Name 6');
    expect(store.history(other.id)).toHaveLength(1);
  });

  it('goes with the trigger, and comes back for the same trigger', () => {
    const { store, base, tick } = setup();
    const trigger = store.save(base);
    tick();
    store.save({ ...trigger, name: 'Two' });
    const versions = store.history(trigger.id);
    store.remove(trigger.id);
    expect(store.history(trigger.id)).toEqual([]);
    // Versions of a trigger that isn't there are not kept.
    store.addVersions(versions);
    expect(store.history(trigger.id)).toEqual([]);
    store.restore(trigger);
    store.addVersions(versions);
    store.addVersions(versions);
    expect(store.history(trigger.id).map((v) => v.id)).toEqual(versions.map((v) => v.id));
  });

  it('survives a reopened database', () => {
    const { dir, store, base } = setup();
    const trigger = store.save(base);
    const { db } = openCacheDatabase(join(dir, 'cache.sqlite'));
    databases.push(db);
    expect(new TriggerStore(db).history(trigger.id)).toHaveLength(1);
  });
});
