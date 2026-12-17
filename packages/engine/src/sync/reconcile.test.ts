import { describe, expect, it } from 'vitest';
import { contentHash, newVersion, type SyncItem } from './itemFormat.ts';
import { firstSyncGroups, reconcile, type BaseEntry, type LocalItem, type ReconcileInput } from './reconcile.ts';

const ID = 'memory/personal/a.md';
const local = (text: string, modified: number): LocalItem => ({ id: ID, label: 'a.md', files: { 'a.md': text }, modified });
const remote = (text: string | null, updatedAt: number, deviceId = 'other'): SyncItem => newVersion({ id: ID, files: text === null ? null : { 'a.md': text }, updatedAt, deviceId, label: 'a.md' });
const baseOf = (item: SyncItem): BaseEntry => ({ version: item.version, hash: item.hash });

function run(input: { L?: LocalItem | null; R?: SyncItem | null; B?: BaseEntry | null; firstSync?: 'merge' | 'replace' }) {
  const args: ReconcileInput = {
    local: new Map(input.L ? [[ID, input.L]] : []),
    remote: new Map(input.R ? [[ID, input.R]] : []),
    base: new Map(input.B ? [[ID, input.B]] : []),
    inScope: () => true,
    firstSync: input.firstSync ?? 'merge',
    deviceId: 'me',
    now: 1000,
  };
  return reconcile(args);
}

describe('reconcile', () => {
  it('sends a change made here, and brings one made there', () => {
    const synced = remote('one', 1);
    expect(run({ L: local('two', 5), R: synced, B: baseOf(synced) })).toMatchObject([{ type: 'export', files: { 'a.md': 'two' }, updatedAt: 5 }]);
    const newer = remote('three', 6);
    expect(run({ L: local('one', 1), R: newer, B: baseOf(synced) })).toMatchObject([{ type: 'import', item: { version: newer.version } }]);
  });

  it('settles a clash by the newer change, the same on both devices', () => {
    const synced = remote('one', 1);
    const theirs = remote('theirs', 10);
    expect(run({ L: local('mine', 20), R: theirs, B: baseOf(synced) })).toMatchObject([{ type: 'export', lost: { version: theirs.version } }]);
    expect(run({ L: local('mine', 5), R: theirs, B: baseOf(synced) })).toMatchObject([{ type: 'import', localLost: { files: { 'a.md': 'mine' } } }]);
  });

  it('deletes with a tombstone, and an edit beats a delete', () => {
    const synced = remote('one', 1);
    expect(run({ L: null, R: synced, B: baseOf(synced) })).toMatchObject([{ type: 'export', files: null }]);
    const tomb = remote(null, 5);
    expect(run({ L: local('one', 1), R: tomb, B: baseOf(synced) })).toMatchObject([{ type: 'import', item: { deleted: true } }]);
    // Changed here after the base, deleted there: written again over the tombstone, later than it.
    expect(run({ L: local('edited', 3), R: tomb, B: baseOf(synced) })).toMatchObject([{ type: 'export', files: { 'a.md': 'edited' }, updatedAt: 6 }]);
    // Deleted here, changed there: the change comes back.
    expect(run({ L: null, R: remote('changed', 4), B: baseOf(synced) })).toMatchObject([{ type: 'import' }]);
  });

  it('never reads a missing file in the sync as a delete', () => {
    const synced = remote('one', 1);
    expect(run({ L: local('one', 1), R: null, B: baseOf(synced) })).toMatchObject([{ type: 'export', files: { 'a.md': 'one' } }]);
  });

  it('first sync: Merge keeps what is only here and takes the newer of two; Replace takes the synced one', () => {
    expect(run({ L: local('only here', 1) })).toMatchObject([{ type: 'export' }]);
    expect(run({ L: local('only here', 1), firstSync: 'replace' })).toMatchObject([{ type: 'remove' }]);
    const theirs = remote('theirs', 10);
    expect(run({ L: local('mine', 20), R: theirs })).toMatchObject([{ type: 'export' }]);
    expect(run({ L: local('mine', 20), R: theirs, firstSync: 'replace' })).toMatchObject([{ type: 'import', localLost: { files: { 'a.md': 'mine' } } }]);
    // The same on both sides: only the base is set.
    expect(run({ L: local('theirs', 1), R: theirs })).toMatchObject([{ type: 'settle' }]);
  });

  it('first sync: a local version whose history is unknown (time 0) never wins over the synced one', () => {
    const theirs = remote('theirs', 0, 'aaa');
    // Even when this device's id sorts after the other's.
    expect(run({ L: local('mine', 0), R: theirs })).toMatchObject([{ type: 'import' }]);
  });

  it("never synced here: the synced preferences and themes win, also over a later change here; after that the newer wins", () => {
    for (const id of ['seshboard/preferences', 'seshboard/themes']) {
      const theirs = newVersion({ id, files: { 'x.json': 'theirs' }, updatedAt: 10, deviceId: 'other', label: id });
      const mine: LocalItem = { id, label: id, files: { 'x.json': 'mine' }, modified: 20 };
      const go = (remote: SyncItem | null, base: BaseEntry | null) => reconcile({ local: new Map([[id, mine]]), remote: new Map(remote ? [[id, remote]] : []), base: new Map(base ? [[id, base]] : []), inScope: () => true, firstSync: 'merge', deviceId: 'me', now: 1000 });
      expect(go(theirs, null)).toMatchObject([{ type: 'import', localLost: { files: { 'x.json': 'mine' } } }]);
      expect(firstSyncGroups(new Map([[id, mine]]), new Map([[id, theirs]]), () => true, 'me').different).toMatchObject([{ newer: 'synced' }]);
      // The first device of a sync still sends its own, and a change after the first sync goes out.
      expect(go(null, null)).toMatchObject([{ type: 'export' }]);
      expect(go(theirs, baseOf(theirs))).toMatchObject([{ type: 'export', updatedAt: 20 }]);
    }
  });

  it('a line turned on again: the synced version wins, also its delete, and only what was never synced goes out', () => {
    const id = 'seshboard/schedule/a';
    const local = (text: string): LocalItem => ({ id, label: 'a', files: { 'a.json': text }, modified: 99 });
    const item = (text: string | null) => newVersion({ id, files: text === null ? null : { 'a.json': text }, updatedAt: 10, deviceId: 'other', label: 'a' });
    const go = (mine: LocalItem | null, theirs: SyncItem | null, base: SyncItem | null) =>
      reconcile({ local: new Map(mine ? [[id, mine]] : []), remote: new Map(theirs ? [[id, theirs]] : []), base: new Map(base ? [[id, { version: base.version, hash: base.hash }]] : []), inScope: () => true, firstSync: 'merge', deviceId: 'me', now: 1000, mergeable: () => true, comingBack: () => 'merge' });
    const synced = item('synced');
    expect(go(local('mine'), synced, synced)).toMatchObject([{ type: 'import', localLost: { files: { 'a.json': 'mine' } } }]);
    expect(go(local('mine'), synced, null)).toMatchObject([{ type: 'import', localLost: {} }]);
    expect(go(local('synced'), item('newer'), synced)).toMatchObject([{ type: 'import', localLost: null }]);
    expect(go(null, synced, synced)).toMatchObject([{ type: 'import', localLost: null }]);
    expect(go(local('mine'), item(null), synced)).toMatchObject([{ type: 'import', item: { deleted: true }, localLost: {} }]);
    expect(go(local('mine'), item(null), null)).toMatchObject([{ type: 'export' }]);
    expect(go(local('mine'), null, null)).toMatchObject([{ type: 'export' }]);
  });

  it('merges a JSON settings file both sides changed, or a first sync with Merge, but not with Replace', () => {
    const id = 'claude/personal/settings.json';
    const item = (text: string, at: number) => newVersion({ id, files: { 'settings.json': text }, updatedAt: at, deviceId: 'other', label: 'settings.json' });
    const synced = item('{}', 1);
    const args = (L: LocalItem, R: SyncItem, B: BaseEntry | null, firstSync: 'merge' | 'replace' = 'merge'): ReconcileInput => ({ local: new Map([[id, L]]), remote: new Map([[id, R]]), base: new Map(B ? [[id, B]] : []), inScope: () => true, firstSync, deviceId: 'me', now: 10, mergeable: (x) => x === id });
    const mine = { id, label: 'settings.json', files: { 'settings.json': '{"a":1}' }, modified: 5 };
    const theirs = item('{"b":2}', 6);
    expect(reconcile(args(mine, theirs, baseOf(synced)))).toMatchObject([{ type: 'merge', base: { version: synced.version } }]);
    expect(reconcile(args(mine, theirs, null))).toMatchObject([{ type: 'merge', base: null }]);
    expect(reconcile(args(mine, theirs, null, 'replace'))).toMatchObject([{ type: 'import' }]);
    // One side only changed: no merge.
    expect(reconcile(args({ ...mine, files: { 'settings.json': '{}' } }, theirs, baseOf(synced)))).toMatchObject([{ type: 'import' }]);
  });

  it('leaves items out of scope alone (a project not linked here)', () => {
    const synced = remote('one', 1);
    expect(reconcile({ local: new Map(), remote: new Map([[ID, synced]]), base: new Map([[ID, baseOf(synced)]]), inScope: () => false, firstSync: 'merge', deviceId: 'me', now: 1 })).toEqual([]);
  });

  it('groups the first sync preview', () => {
    const groups = firstSyncGroups(
      new Map<string, LocalItem>([
        ['memory/personal/a.md', { id: 'memory/personal/a.md', label: 'a', files: { 'a.md': 'x' }, modified: 9 }],
        ['memory/personal/b.md', { id: 'memory/personal/b.md', label: 'b', files: { 'b.md': 'same' }, modified: 1 }],
        ['memory/personal/c.md', { id: 'memory/personal/c.md', label: 'c', files: { 'c.md': 'mine' }, modified: 1 }],
      ]),
      new Map(
        [newVersion({ id: 'memory/personal/a.md', files: { 'a.md': 'y' }, updatedAt: 5, deviceId: 'o', label: 'a' }), newVersion({ id: 'memory/personal/b.md', files: { 'b.md': 'same' }, updatedAt: 5, deviceId: 'o', label: 'b' }), newVersion({ id: 'memory/personal/d.md', files: { 'd.md': 'new' }, updatedAt: 5, deviceId: 'o', label: 'd' })].map((i) => [i.id, i]),
      ),
      () => true,
      'me',
    );
    expect(groups).toEqual({
      different: [{ id: 'memory/personal/a.md', label: 'a', newer: 'here' }],
      incoming: [{ id: 'memory/personal/d.md', label: 'd' }],
      onlyHere: [{ id: 'memory/personal/c.md', label: 'c' }],
      same: [{ id: 'memory/personal/b.md', label: 'b' }],
    });
    expect(contentHash({ 'b.md': 'same' })).toHaveLength(64);
  });

  it('reads files with the same content in another format as no change on either side', () => {
    const synced = remote('{"a":1,"b":2}', 1);
    const equivalent = () => true;
    const args = (L: LocalItem, R: SyncItem, B: BaseEntry | null): ReconcileInput => ({ local: new Map([[ID, L]]), remote: new Map([[ID, R]]), base: new Map(B ? [[ID, B]] : []), inScope: () => true, firstSync: 'merge', deviceId: 'me', now: 1000, equivalent });
    // Rewritten here in another order since the last sync: nothing is sent.
    expect(reconcile(args(local('{"b":2,"a":1}', 9), synced, baseOf(synced)))).toEqual([]);
    // A new version there that is the same as this device's file: only the base moves.
    const again = remote('{ "b": 2, "a": 1 }', 5);
    expect(reconcile(args(local('{"a":1,"b":2}', 1), again, baseOf(synced)))).toMatchObject([{ type: 'settle', item: { version: again.version } }]);
    // Without the check, the same files in another order are a clash.
    expect(reconcile({ ...args(local('{"b":2,"a":1}', 9), synced, baseOf(synced)), equivalent: undefined })).toMatchObject([{ type: 'export' }]);
  });
});
