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
    const { db, store, base, tick } = setup();
    const trigger = store.save(base);
    tick();
    store.save({ ...store.get(trigger.id)! });
    store.setPaused(trigger.id, true);
    store.setPaused(trigger.id, false);
    store.setPriority(trigger.id, 'high');
    store.checked(trigger.id, { at: 5, seen: { '#1': 'match' }, seeded: true });
    store.rename(trigger.id, 'Changed in place');
    // A save that only pauses, or only changes the priority, is no new version either.
    store.save({ ...store.get(trigger.id)!, name: 'Issues', paused: true });
    store.save({ ...store.get(trigger.id)!, name: 'Issues', priority: 'low' });
    expect(store.history(trigger.id)).toHaveLength(1);
    // A save that changes what you edit is one; the switch and the priority are not part of a version.
    store.save({ ...store.get(trigger.id)!, name: 'Another name' });
    expect(store.history(trigger.id)).toHaveLength(2);
    const stored = (db.prepare('SELECT trigger_json FROM trigger_versions WHERE trigger_id = ?').all(trigger.id) as Array<{ trigger_json: string }>).map((r) => Object.keys(JSON.parse(r.trigger_json) as object));
    for (const keys of stored) expect(keys).not.toEqual(expect.arrayContaining(['paused']));
    for (const keys of stored) expect(keys).not.toEqual(expect.arrayContaining(['priority']));
  });

  it('keeps the choice after a pause in a version, and a change of it alone makes one', () => {
    const { store, base, tick } = setup();
    const trigger = store.save(base);
    tick();
    store.save({ ...store.get(trigger.id)!, afterPause: 'skip' });
    expect(store.history(trigger.id).map((v) => v.trigger.afterPause)).toEqual(['skip', 'default']);
  });

  it('gives a trigger that has no history yet its current state as the first version, before the first save changes it', () => {
    const { store, base, tick } = setup();
    // As a trigger from before history, or one brought back after a restart: saved, with no version.
    const trigger = store.save(base, {}, null);
    expect(store.history(trigger.id)).toEqual([]);
    tick();
    store.save({ ...trigger, name: 'Changed' });
    expect(store.history(trigger.id).map((v) => [v.by, v.trigger.name, v.at])).toEqual([['you', 'Changed', 1_001_000], ['you', 'Issues', trigger.updatedAt]]);
    // A save that changes nothing on one with no history keeps just that first version.
    const other = store.save({ ...base, name: 'Other' }, {}, null);
    store.save({ ...other });
    expect(store.history(other.id)).toHaveLength(1);
    // A new trigger has nothing before its first save.
    expect(store.history(store.save({ ...base, name: 'New' }).id)).toHaveLength(1);
  });

  it('orders versions by when they were made here, not by the clock of the computer a backup came from', () => {
    const { store, base, tick } = setup();
    const trigger = store.save(base);
    const [mine] = store.history(trigger.id);
    // Newest first, but with the times of a computer whose clock is a year ahead for the oldest ones.
    const theirs = [
      { ...mine!, id: 'new', at: 10, trigger: { ...mine!.trigger, name: 'Newest' } },
      { ...mine!, id: 'old', at: 99_000_000_000_000, trigger: { ...mine!.trigger, name: 'Oldest' } },
    ];
    store.addVersions(theirs);
    expect(store.history(trigger.id).map((v) => v.trigger.name)).toEqual(['Newest', 'Oldest', 'Issues']);
    tick();
    store.save({ ...trigger, name: 'Now' });
    expect(store.history(trigger.id).map((v) => v.trigger.name)).toEqual(['Now', 'Newest', 'Oldest', 'Issues']);
    // The cap drops the oldest added, whatever the times say.
    for (let i = 0; i < TRIGGER_VERSIONS_KEPT - 3; i++) store.save({ ...trigger, name: `Later ${i}` });
    const names = store.history(trigger.id).map((v) => v.trigger.name);
    expect(names).toHaveLength(TRIGGER_VERSIONS_KEPT);
    expect(names.at(-1)).toBe('Oldest');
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
    store.restore(trigger);
    store.addVersions(versions);
    store.addVersions(versions);
    expect(store.history(trigger.id).map((v) => v.id)).toEqual(versions.map((v) => v.id));
  });

  it('never brings back a version Clear history removed, also not from an older backup or after the trigger was deleted', () => {
    const { store, base, tick } = setup();
    const trigger = store.save(base);
    tick();
    store.save({ ...trigger, prompt: 'With a token: abc123' });
    const before = store.history(trigger.id);
    expect(before).toHaveLength(2);
    store.clearHistory(trigger.id);
    expect(store.history(trigger.id)).toEqual([]);
    // An older backup's history: the cleared versions are skipped, a version this computer never had still goes in.
    const elsewhere = { ...before[0]!, id: 'from-another-computer', trigger: { ...before[0]!.trigger, prompt: 'Made elsewhere' } };
    store.addVersions([elsewhere, ...before]);
    expect(store.history(trigger.id).map((v) => v.id)).toEqual(['from-another-computer']);
    // Deleted, then brought back with its old history (Undo, or an import): still not the cleared ones.
    store.remove(trigger.id);
    store.restore(trigger);
    store.addVersions(before);
    expect(store.history(trigger.id)).toEqual([]);
  });

  it('keeps versions it puts back as a save keeps them, so a save that changes nothing after adds none', () => {
    const { store, base, tick } = setup();
    const trigger = store.save(base);
    tick();
    const two = store.save({ ...trigger, name: 'Two' });
    const versions = store.history(trigger.id);
    store.remove(trigger.id);
    // Undo of the delete: the trigger as it was, and its history.
    store.restore(two);
    store.addVersions(versions);
    tick();
    store.save({ ...store.get(trigger.id)!, paused: false });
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
