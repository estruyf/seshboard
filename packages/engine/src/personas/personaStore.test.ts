import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BUILT_IN_PERSONAS } from '@seshboard/protocol';
import { CompanionStore } from '../companions/companionStore.ts';
import { openCacheDatabase } from '../db/database.ts';
import { migrations } from '../db/migrations.ts';
import { PersonaStore } from './personaStore.ts';

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((fn) => fn()));
const tempDir = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-personas-')));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const open = (path = join(tempDir(), 'cache.sqlite')) => {
  const cache = openCacheDatabase(path);
  cleanups.unshift(() => cache.close());
  return cache.db;
};
const draft = { name: 'Mine', tagline: 'Short', traits: ['calm', 'kind'], kind: 'general' as const, text: 'You are calm.' };

describe('PersonaStore', () => {
  it('lists the built-in ones, then yours by name', () => {
    const store = new PersonaStore(open());
    store.save({ ...draft, name: 'Zed' });
    store.save({ ...draft, name: 'abe' });
    expect(store.list().map((p) => p.name)).toEqual([...BUILT_IN_PERSONAS.map((p) => p.name), 'abe', 'Zed']);
    expect(store.own().every((p) => !p.builtIn)).toBe(true);
  });

  it('creates, changes and deletes one, and tells who links to it before it goes', () => {
    let now = 10;
    const db = open();
    const store = new PersonaStore(db, () => now);
    const made = store.save(draft);
    expect(made).toMatchObject({ ...draft, builtIn: false, basedOn: null, createdAt: 10, updatedAt: 10 });
    now = 20;
    expect(store.save({ ...draft, id: made.id, text: 'You are calmer.' })).toMatchObject({ id: made.id, text: 'You are calmer.', createdAt: 10, updatedAt: 20 });
    const heard: string[] = [];
    store.onRemove = (p) => heard.push(`${p.text} ${new PersonaStore(db).get(p.id) ? 'still here' : 'gone'}`);
    store.remove(made.id);
    store.remove(made.id);
    expect(heard).toEqual(['You are calmer. still here']);
    expect(store.own()).toEqual([]);
    // Undo: the same one again, under its own id.
    expect(store.save({ ...draft, id: made.id }).id).toBe(made.id);
  });

  it('never changes a built-in: your copy keeps what it is based on, also when an edit leaves it out', () => {
    const store = new PersonaStore(open());
    expect(() => store.save({ ...draft, id: 'builtin:tester' })).toThrow('built-in');
    const copy = store.save({ ...draft, basedOn: 'builtin:tester' });
    expect(store.save({ ...draft, id: copy.id }).basedOn).toBe('builtin:tester');
    store.remove('builtin:tester');
    expect(store.get('builtin:tester')?.name).toBe('Tester');
  });
});

describe('the migration to personas', () => {
  it('keeps what you wrote as a companion’s persona as its own text, linked to nothing', () => {
    const path = join(tempDir(), 'cache.sqlite');
    const before = migrations.findIndex((m) => m.includes('CREATE TABLE personas'));
    const old = new DatabaseSync(path);
    for (const migration of migrations.slice(0, before)) old.exec(migration);
    old.exec(`PRAGMA user_version = ${before}`);
    const text = 'Blunt reviewer.\n\n- Asks for tests first, "always".';
    old.prepare("INSERT INTO companions (id, name, instructions, created_at, persona) VALUES ('a', 'Nova', '', 1, ?), ('b', 'Atlas', '', 2, '')").run(text);
    old.close();
    const db = open(path);
    expect(new CompanionStore(db).list().map((c) => [c.name, c.persona, c.personaId])).toEqual([
      ['Nova', text, null],
      ['Atlas', '', null],
    ]);
    expect(new PersonaStore(db).own()).toEqual([]);
  });
});
