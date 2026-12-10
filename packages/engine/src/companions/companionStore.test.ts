import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openCacheDatabase } from '../db/database.ts';
import { CompanionStore } from './companionStore.ts';

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((fn) => fn()));

function open() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-companion-store-')));
  const cache = openCacheDatabase(join(dir, 'cache.sqlite'));
  cleanups.push(() => (cache.close(), rmSync(dir, { recursive: true, force: true })));
  return { db: cache.db, store: () => new CompanionStore(cache.db) };
}

const fields = (name: string) => ({ name, projects: null, profileId: null, model: null, effort: null, instructions: '' });

describe('CompanionStore: faces', () => {
  it('gives a new companion a face, the first free body and colour, and the calm voice', () => {
    const { store } = open();
    const companions = store();
    expect(companions.add('a', fields('Nova'))).toMatchObject({ appearance: 'face', body: 'blob', color: 'violet', voice: 'calm' });
    expect(companions.add('b', fields('Atlas'))).toMatchObject({ body: 'screen', color: 'teal' });
    expect(companions.add('c', { ...fields('Juno'), appearance: 'initial', body: 'cup', color: 'rose', voice: 'terse' })).toMatchObject({ appearance: 'initial', body: 'cup', color: 'rose', voice: 'terse' });
  });

  it('keeps how it looks across an edit that leaves it out, and changes it on one that says', () => {
    const { store } = open();
    const companions = store();
    companions.add('a', fields('Nova'));
    companions.update('a', fields('Nova'));
    expect(companions.get('a')).toMatchObject({ appearance: 'face', body: 'blob', color: 'violet' });
    companions.update('a', { ...fields('Nova'), appearance: 'initial', body: 'mushroom', color: 'green', voice: 'terse' });
    expect(store().get('a')).toMatchObject({ appearance: 'initial', body: 'mushroom', color: 'green', voice: 'terse' });
  });

  it('keeps its persona, empty by default, across an edit that leaves it out', () => {
    const { store } = open();
    const companions = store();
    expect(companions.add('a', fields('Nova')).persona).toBe('');
    companions.update('a', { ...fields('Nova'), persona: 'A patient senior engineer.' });
    companions.update('a', fields('Nova'));
    expect(store().get('a')?.persona).toBe('A patient senior engineer.');
  });

  it('reads a voice this version no longer has (Dramatic, from a development database) as Calm', () => {
    const { db, store } = open();
    db.prepare("INSERT INTO companions (id, name, instructions, created_at, voice) VALUES ('d', 'Nova', '', 1, 'dramatic')").run();
    expect(store().get('d')?.voice).toBe('calm');
  });

  it('gives companions stored before faces the first free bodies and colours, in the order they were made, and keeps them', () => {
    const { db, store } = open();
    db.prepare("INSERT INTO companions (id, name, instructions, created_at, body) VALUES ('old1', 'Nova', '', 1, NULL), ('old2', 'Atlas', '', 2, NULL), ('new', 'Juno', '', 3, 'blob')").run();
    expect(store().list().map((c) => [c.name, c.appearance, c.body, c.color])).toEqual([
      ['Nova', 'face', 'screen', 'violet'],
      ['Atlas', 'face', 'bowl', 'teal'],
      ['Juno', 'face', 'blob', 'amber'],
    ]);
    expect(db.prepare("SELECT body, color FROM companions WHERE id = 'old1'").get()).toEqual({ body: 'screen', color: 'violet' });
  });
});

describe('CompanionStore: pinned to the rail', () => {
  it('leaves a new companion unpinned, keeps the pin order, and unpins on delete', () => {
    const { store } = open();
    const companions = store();
    for (const [id, name] of [['a', 'Nova'], ['b', 'Atlas'], ['c', 'Juno']] as const) companions.add(id, fields(name));
    expect(companions.list().map((c) => c.railPin)).toEqual([null, null, null]);
    companions.setRailPins(['c', 'a']);
    expect(store().list().map((c) => [c.id, c.railPin])).toEqual([['a', 1], ['b', null], ['c', 0]]);
    // Reordered: the same pins, another order; the ones left out are unpinned.
    companions.setRailPins(['a', 'b']);
    expect(store().list().map((c) => c.railPin)).toEqual([0, 1, null]);
    companions.remove('a');
    companions.add('a', fields('Nova'));
    expect(store().get('a')?.railPin).toBeNull();
    expect(store().get('b')?.railPin).toBe(1);
  });
});

describe('CompanionStore: reach and folders', () => {
  it('keeps the reach of companions stored before folders, with no folders', () => {
    const { db, store } = open();
    // Rows as v94 left them: no folders column value of their own, so the migration's default.
    db.prepare("INSERT INTO companions (id, name, instructions, created_at, reach) VALUES ('p', 'Nova', '', 1, 'projects'), ('a', 'Atlas', '', 2, 'anywhere')").run();
    expect(store().list().map((c) => [c.id, c.reach, c.folders])).toEqual([
      ['p', 'projects', []],
      ['a', 'anywhere', []],
    ]);
  });

  it('stores folders with the reach, keeps them across an edit that leaves them out, and sets them alone', () => {
    const { store } = open();
    const companions = store();
    companions.add('a', { ...fields('Nova'), reach: 'folders', folders: ['/srv/tools'] });
    expect(store().get('a')).toMatchObject({ reach: 'folders', folders: ['/srv/tools'] });
    companions.update('a', fields('Nova'));
    expect(store().get('a')).toMatchObject({ reach: 'folders', folders: ['/srv/tools'] });
    companions.setReach('a', 'folders', ['/srv/tools', '/home/me/notes']);
    expect(store().get('a')).toMatchObject({ name: 'Nova', reach: 'folders', folders: ['/srv/tools', '/home/me/notes'] });
  });

  it('reads folders it can’t parse as none', () => {
    const { db, store } = open();
    db.prepare("INSERT INTO companions (id, name, instructions, created_at, reach, folders_json) VALUES ('x', 'Nova', '', 1, 'folders', 'not json'), ('y', 'Atlas', '', 2, 'folders', '[\"/ok\", 3]')").run();
    expect(store().list().map((c) => c.folders)).toEqual([[], ['/ok']]);
  });
});
