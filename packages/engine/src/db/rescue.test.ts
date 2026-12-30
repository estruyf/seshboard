import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { CACHE_RESET_KEY, type CacheReset } from '@seshboard/protocol';
import { createAppStateStore } from './appState.ts';
import { openCacheDatabase, schemaVersion, type CacheDatabase } from './database.ts';
import { migrations } from './migrations.ts';
import { RESCUED } from './rescue.ts';

const dirs: string[] = [];
const open: Array<{ close(): void }> = [];
afterEach(() => {
  open.splice(0).forEach((db) => db.close());
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
});
const tempPath = () => {
  const dir = mkdtempSync(join(tmpdir(), 'seshboard-rescue-'));
  dirs.push(dir);
  return join(dir, 'cache.sqlite');
};

const PAGE = 4096;

/** A cache at schema `version` filled by `fill`, closed; returns its tables' and indexes' root pages. */
function cacheWith(path: string, fill: (db: DatabaseSync) => void, version = migrations.length): Record<string, number> {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = OFF; BEGIN');
  for (const migration of migrations.slice(0, version)) db.exec(migration);
  db.exec(`PRAGMA user_version = ${version}`);
  fill(db);
  db.exec('COMMIT');
  const roots = db.prepare('SELECT name, rootpage FROM sqlite_master WHERE rootpage > 0').all() as Array<{ name: string; rootpage: number }>;
  db.close();
  return Object.fromEntries(roots.map((r) => [r.name, r.rootpage]));
}

/** Damages the file where SQLite reads its table list, so it is corrupt on open, plus whatever `more` breaks. */
function damage(path: string, more: (file: Buffer) => void = () => {}): Buffer {
  const file = readFileSync(path);
  // In place: the table's own row in the schema is no SQL any more. `projects` is unused since v2.
  // Everywhere: a page that is no longer in use can hold an older copy.
  const text = 'CREATE TABLE projects';
  expect(file.includes(text)).toBe(true);
  for (let at = file.indexOf(text); at >= 0; at = file.indexOf(text, at)) file.write('CRXATE', at);
  more(file);
  writeFileSync(path, file);
  return file;
}
const breakPage = (file: Buffer, page: number) => file.fill(0x5a, (page - 1) * PAGE, page * PAGE);
/** The leaf pages of a table whose root is an interior page. */
const leaves = (file: Buffer, root: number) => {
  const start = (root - 1) * PAGE;
  expect(file[start]).toBe(5);
  return Array.from({ length: file.readUInt16BE(start + 3) }, (_, i) => file.readUInt32BE(start + file.readUInt16BE(start + 12 + i * 2)));
};

const reopen = (path: string): CacheDatabase => {
  const cache = openCacheDatabase(path);
  open.push(cache);
  return cache;
};
const rows = (cache: CacheDatabase, sql: string) => cache.db.prepare(sql).all().map((row) => ({ ...row }));
const reset = (cache: CacheDatabase) => createAppStateStore(cache.db).get(CACHE_RESET_KEY) as unknown as CacheReset;
const asides = (path: string) => readdirSync(join(path, '..')).filter((f) => /\.broken-\d+$/.test(f)).map((f) => join(path, '..', f));

const choices = (db: DatabaseSync) => {
  db.exec("INSERT INTO session_flags (id, pinned, note) VALUES ('s1', 1, 'the tests')");
  db.exec("INSERT INTO project_settings (root, added_at, name) VALUES ('/repo', 5, 'Repo')");
  db.exec("INSERT INTO claude_profiles (id, name, color, config_dir, created_at) VALUES ('work', 'Work', 'blue', '/home/me/.claude-work', 1)");
  db.exec("INSERT INTO project_actions (id, project_id, name, type, command) VALUES ('test', '/repo', 'Test', 'shell', 'npm test')");
  db.exec("INSERT INTO triggers (id, project_root, name, source_json, prompt, draft_json, state_labels_json, created_at, updated_at) VALUES ('t', '/repo', 'Issues', '{}', 'Fix it', '{}', '{}', 1, 1)");
  db.exec("INSERT INTO app_state (key, value) VALUES ('ui.sidebar', '{\"width\":300}')");
  db.exec("INSERT INTO sync_base (item_id, version, hash, synced_at) VALUES ('action', 'v', 'h', 1)");
};

describe('a damaged cache', () => {
  it('keeps your choices in the new one, leaves the old file as it was, and says so', () => {
    const path = tempPath();
    cacheWith(path, choices);
    const before = damage(path);
    const cache = reopen(path);
    expect([cache.recovered, cache.fallback, cache.path, schemaVersion(cache.db)]).toEqual([true, null, path, migrations.length]);
    expect(rows(cache, 'SELECT id, pinned, note FROM session_flags')).toEqual([{ id: 's1', pinned: 1, note: 'the tests' }]);
    expect(rows(cache, 'SELECT root, name FROM project_settings')).toEqual([{ root: '/repo', name: 'Repo' }]);
    expect(rows(cache, 'SELECT id, config_dir FROM claude_profiles')).toEqual([{ id: 'work', config_dir: '/home/me/.claude-work' }]);
    expect(rows(cache, 'SELECT id, command FROM project_actions')).toEqual([{ id: 'test', command: 'npm test' }]);
    expect(rows(cache, 'SELECT id, paused FROM triggers')).toEqual([{ id: 't', paused: 0 }]);
    expect(rows(cache, 'SELECT item_id FROM sync_base')).toEqual([{ item_id: 'action' }]);
    expect(createAppStateStore(cache.db).get('ui.sidebar')).toEqual({ width: 300 });
    const [aside] = asides(path);
    expect(reset(cache)).toEqual({ file: aside, kept: true, lost: [], paused: false });
    expect(readFileSync(aside!).equals(before)).toBe(true);
    expect(readdirSync(join(path, '..')).filter((f) => f.includes('.new'))).toEqual([]);
  });

  it('keeps the rows around the damage in a table, pauses what starts by itself, and lets sync bring the rest back', () => {
    const path = tempPath();
    const roots = cacheWith(path, (db) => {
      choices(db);
      const add = db.prepare("INSERT INTO companion_seen (companion_id, job_id, seen_at) VALUES ('c', ?, 1)");
      for (let i = 0; i < 2000; i++) add.run(`job-${i}-${'x'.repeat(40)}`);
      db.exec("INSERT INTO companions (id, name, created_at) VALUES ('c', 'Nova', 1)");
      db.exec("INSERT INTO schedules (id, name, draft_json, rule_json, checked_at, created_at, updated_at) VALUES ('d', 'Daily', '{}', '{}', 1, 1, 1)");
    });
    damage(path, (file) => {
      const pages = leaves(file, roots.companion_seen!);
      // Two bad pages with good ones between them.
      breakPage(file, pages[3]!);
      breakPage(file, pages[8]!);
      // An index is never read: its damage costs nothing.
      breakPage(file, roots.sqlite_autoindex_session_flags_1!);
      breakPage(file, roots.claude_profiles!);
    });
    const cache = reopen(path);
    const [{ n }] = rows(cache, 'SELECT count(*) AS n FROM companion_seen') as [{ n: number }];
    expect(n).toBeGreaterThan(1750);
    expect(n).toBeLessThan(2000);
    expect(rows(cache, 'SELECT id FROM session_flags')).toEqual([{ id: 's1' }]);
    expect(rows(cache, 'SELECT id FROM claude_profiles')).toEqual([]);
    expect(reset(cache)).toMatchObject({ kept: true, lost: ['profiles', 'companions'], paused: true });
    // A lost rule or switch would let them start what you had stopped.
    for (const table of ['triggers', 'schedules', 'companions']) expect(rows(cache, `SELECT paused FROM ${table}`)).toEqual([{ paused: 1 }]);
    // With a base, sync would take what is missing here for deleted and delete it on your other computers.
    expect(rows(cache, 'SELECT * FROM sync_base')).toEqual([]);
  });

  it('notices a damaged table of your choices on open, though the rest of the file is fine', () => {
    const path = tempPath();
    const roots = cacheWith(path, choices);
    const file = readFileSync(path);
    breakPage(file, roots.session_flags!);
    writeFileSync(path, file);
    const cache = reopen(path);
    expect(cache.recovered).toBe(true);
    expect(rows(cache, 'SELECT root FROM project_settings')).toEqual([{ root: '/repo' }]);
    expect(reset(cache).lost).toEqual(['pins and session details']);
  });

  it('skips a row that reads as something its column can’t hold, which would stop the app later', () => {
    const path = tempPath();
    cacheWith(path, (db) => {
      choices(db);
      db.exec(`INSERT INTO app_state (key, value) VALUES ('broken', '{"wid')`);
      db.exec("INSERT INTO session_flags (id, viewed_at) VALUES ('s2', 'not a time')");
    });
    damage(path);
    const cache = reopen(path);
    expect(rows(cache, "SELECT key FROM app_state WHERE key != 'cache.reset'")).toEqual([{ key: 'ui.sidebar' }]);
    expect(rows(cache, 'SELECT id FROM session_flags')).toEqual([{ id: 's1' }]);
    expect(reset(cache).lost).toEqual(['pins and session details', 'app settings']);
  });

  it('syncs nothing when a part of the sync settings is gone, so no line you turned off is sent', () => {
    const path = tempPath();
    cacheWith(path, (db) => db.exec(`INSERT INTO sync_settings (key, value) VALUES ('backend', '{"kind":"git"}'), ('what', '{"groups')`));
    damage(path);
    const cache = reopen(path);
    expect(rows(cache, 'SELECT * FROM sync_settings')).toEqual([]);
    expect(reset(cache).lost).toEqual(['sync']);
  });

  it('brings an older schema up to date with its rows in it', () => {
    const path = tempPath();
    // v13 renamed settled_at to archived_at and dropped the old archived_at.
    cacheWith(path, (db) => db.exec("INSERT INTO session_flags (id, pinned, settled_at, archived_at) VALUES ('a', 1, 42, NULL), ('b', 0, 3, 9)"), 12);
    damage(path);
    const cache = reopen(path);
    expect(schemaVersion(cache.db)).toBe(migrations.length);
    expect(rows(cache, 'SELECT id, pinned, archived_at FROM session_flags')).toEqual([{ id: 'a', pinned: 1, archived_at: 42 }, { id: 'b', pinned: 0, archived_at: 9 }]);
    expect(reset(cache).lost).toEqual([]);
  });

  it('takes the columns both know from a newer schema', () => {
    const path = tempPath();
    cacheWith(path, (db) => {
      choices(db);
      db.exec(`ALTER TABLE session_flags ADD COLUMN later TEXT; PRAGMA user_version = ${migrations.length + 1}`);
    });
    damage(path);
    const cache = reopen(path);
    expect(schemaVersion(cache.db)).toBe(migrations.length);
    expect(rows(cache, 'SELECT id, pinned FROM session_flags')).toEqual([{ id: 's1', pinned: 1 }]);
  });

  it('reads the last commits from the WAL beside it', () => {
    const path = tempPath();
    cacheWith(path, choices);
    damage(path);
    // A copy of the files of a cache that is open: its last commit is only in the WAL.
    const live = join(path, '..', 'live');
    copyFileSync(path, live);
    const db = new DatabaseSync(live, { defensive: false } as object);
    db.exec("PRAGMA writable_schema = ON; PRAGMA journal_mode = WAL; UPDATE session_flags SET note = 'from the WAL'");
    for (const suffix of ['', '-wal']) copyFileSync(`${live}${suffix}`, `${path}${suffix}`);
    db.close();
    const cache = reopen(path);
    expect(cache.recovered).toBe(true);
    expect(rows(cache, 'SELECT note FROM session_flags')).toEqual([{ note: 'from the WAL' }]);
  });

  it('starts empty from a file that is no database, and names everything as lost', () => {
    const path = tempPath();
    writeFileSync(path, 'SQLite format 3\u0000' + 'garbage'.repeat(1000));
    const cache = reopen(path);
    expect(reset(cache)).toEqual({ file: asides(path)[0], kept: false, lost: Object.keys(RESCUED), paused: true });
    cache.close();
    open.pop();
    // Said until you dismiss it, and the cache is a normal one from here on.
    const again = reopen(path);
    expect(again.recovered).toBe(false);
    expect(reset(again).kept).toBe(false);
  });

  it('starts the rescue again after the app went down during it', () => {
    const path = tempPath();
    cacheWith(path, choices);
    damage(path);
    // Moved aside, the new one half made.
    renameSync(path, `${path}.broken-5`);
    writeFileSync(`${path}.new`, 'half');
    const cache = reopen(path);
    expect(cache.recovered).toBe(true);
    expect(rows(cache, 'SELECT id FROM session_flags')).toEqual([{ id: 's1' }]);
    expect(existsSync(`${path}.new`)).toBe(false);
  });

  it('is not brought back by a cache you removed yourself', () => {
    const path = tempPath();
    cacheWith(`${path}.broken-5`, choices);
    const cache = reopen(path);
    expect(cache.recovered).toBe(false);
    expect(rows(cache, 'SELECT id FROM session_flags')).toEqual([]);
  });

  // Only Windows refuses to move a file another process has open.
  it.runIf(process.platform === 'win32')('works on a side file with your choices while another program holds the damaged one', () => {
    const path = tempPath();
    cacheWith(path, choices);
    const before = damage(path);
    const holder = new DatabaseSync(path, { readOnly: true });
    const cache = reopen(path);
    expect(cache.path).toBe(`${path}.v${migrations.length}`);
    expect(rows(cache, 'SELECT id FROM session_flags')).toEqual([{ id: 's1' }]);
    expect(reset(cache)).toMatchObject({ file: path, lost: [] });
    expect(readFileSync(path).equals(before)).toBe(true);
    expect(readdirSync(join(path, '..')).filter((f) => f.includes('broken') || f.includes('.new'))).toEqual([]);
    holder.close();
    cache.close();
    open.pop();
    const next = reopen(path);
    expect([next.path, next.recovered]).toEqual([path, true]);
    expect(rows(next, 'SELECT id FROM session_flags')).toEqual([{ id: 's1' }]);
  });

  it('knows for every table whether it is rescued', () => {
    /** Read again from the agents' files, the web or another computer: a rebuild may drop them. */
    const derived = ['projects', 'sessions', 'transcript_fts', 'transcript_indexed', 'memory_fts', 'memory_indexed', 'usage_files', 'usage_messages', 'usage_prompts', 'usage_sessions', 'session_usage', 'session_links', 'session_prs', 'loose_ends', 'remote_project_icons'];
    const cache = reopen(tempPath());
    const tables = rows(cache, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%\\_fts\\_%' ESCAPE '\\'").map((r) => String(r.name));
    expect([...Object.values(RESCUED).flat(), 'sync_base', ...derived].sort()).toEqual(tables.sort());
  });
});
