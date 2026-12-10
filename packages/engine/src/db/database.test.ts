import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { createAppStateStore } from './appState.ts';
import { isCorruptionError, openCacheDatabase, schemaVersion } from './database.ts';
import { migrations } from './migrations.ts';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'seshboard-db-'));
  dirs.push(dir);
  return dir;
};

describe('cache database', () => {
  it('creates the full schema and records its version', () => {
    const cache = openCacheDatabase(join(tempDir(), 'cache.sqlite'));
    expect(schemaVersion(cache.db)).toBe(migrations.length);
    const tables = (cache.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name);
    expect(tables).toEqual(expect.arrayContaining(['projects', 'sessions', 'transcript_fts', 'transcript_indexed', 'project_actions', 'trusted_commands', 'app_state']));
    expect(cache.recovered).toBe(false);
    cache.close();
  });

  it('reopens an existing database without re-running migrations', () => {
    const path = join(tempDir(), 'cache.sqlite');
    const first = openCacheDatabase(path);
    createAppStateStore(first.db).set('k', 1);
    first.close();
    const second = openCacheDatabase(path);
    expect(createAppStateStore(second.db).get('k')).toBe(1);
    expect(second.recovered).toBe(false);
    second.close();
  });

  it('moves a corrupt file aside and rebuilds', () => {
    const dir = tempDir();
    const path = join(dir, 'cache.sqlite');
    writeFileSync(path, 'this is not a sqlite file, just garbage bytes '.repeat(200));
    const cache = openCacheDatabase(path);
    expect(cache.recovered).toBe(true);
    expect(schemaVersion(cache.db)).toBe(migrations.length);
    expect(readdirSync(dir).some((f) => f.startsWith('cache.sqlite.broken-'))).toBe(true);
    expect(cache.fallback).toBeNull();
    cache.close();
  });

  it('moves the WAL along with a corrupt file instead of deleting it', () => {
    const dir = tempDir();
    const path = join(dir, 'cache.sqlite');
    writeFileSync(path, 'garbage '.repeat(500));
    writeFileSync(`${path}-wal`, 'recent commits');
    const cache = openCacheDatabase(path);
    expect(cache.recovered).toBe(true);
    const aside = readdirSync(dir).find((f) => /^cache\.sqlite\.broken-\d+$/.test(f))!;
    expect(readFileSync(join(dir, `${aside}-wal`), 'utf8')).toBe('recent commits');
    cache.close();
  });

  it('leaves a cache from a newer build untouched and works on a side file', () => {
    const dir = tempDir();
    const path = join(dir, 'cache.sqlite');
    const newer = openCacheDatabase(path);
    newer.db.exec("INSERT INTO owned_sessions (id, created_at) VALUES ('mine', 1)");
    newer.db.exec(`PRAGMA user_version = ${migrations.length + 1}`);
    newer.close();

    const older = openCacheDatabase(path);
    expect(older.recovered).toBe(false);
    expect(older.fallback).toMatchObject({ newerSchema: migrations.length + 1 });
    expect(older.path).not.toBe(path);
    expect(schemaVersion(older.db)).toBe(migrations.length);
    older.db.exec("INSERT INTO owned_sessions (id, created_at) VALUES ('side', 2)");
    older.close();
    expect(readdirSync(dir).some((f) => f.includes('broken'))).toBe(false);

    // The newer build finds its file, and the user's choices in it, as it left them.
    const raw = new DatabaseSync(path);
    expect(schemaVersion(raw)).toBe(migrations.length + 1);
    expect(raw.prepare('SELECT id FROM owned_sessions').all()).toEqual([{ id: 'mine' }]);
    raw.close();

    // The older build keeps its side file between launches.
    const again = openCacheDatabase(path);
    expect(again.db.prepare('SELECT id FROM owned_sessions').all()).toEqual([{ id: 'side' }]);
    again.close();
  });

  it('keeps the file when a migration fails, instead of treating it as corrupt', () => {
    const dir = tempDir();
    const path = join(dir, 'cache.sqlite');
    const old = new DatabaseSync(path);
    for (const migration of migrations.slice(0, 2)) old.exec(migration);
    old.exec('PRAGMA user_version = 2');
    // v3 creates owned_sessions; a table already in the way makes that migration fail.
    old.exec('CREATE TABLE owned_sessions (id TEXT)');
    old.close();
    const cache = openCacheDatabase(path);
    expect(cache.recovered).toBe(false);
    expect(cache.fallback).toMatchObject({ newerSchema: null });
    cache.close();
    const raw = new DatabaseSync(path);
    expect(schemaVersion(raw)).toBe(2);
    raw.close();
    // Every migration runs again in the side file; on a busy Windows runner that has taken 9s.
  }, 30_000);

  it('tells corruption apart from other SQLite errors', () => {
    expect(isCorruptionError({ errcode: 26, message: 'file is not a database' })).toBe(true);
    expect(isCorruptionError({ errcode: 11 | (1 << 8), message: 'x' })).toBe(true);
    expect(isCorruptionError({ errcode: 5, message: 'database is locked' })).toBe(false);
    expect(isCorruptionError(new Error('Cache schema v99 is newer than this build'))).toBe(false);
  });

  it('folds settled and archived sessions into one archived moment, the later of the two', () => {
    const path = join(tempDir(), 'cache.sqlite');
    const old = new DatabaseSync(path);
    for (const migration of migrations.slice(0, 12)) old.exec(migration);
    old.exec('PRAGMA user_version = 12');
    old.exec("INSERT INTO session_flags (id, pinned, settled_at, archived_at) VALUES ('a', 1, NULL, NULL), ('b', 0, 42, NULL), ('c', 0, NULL, 7), ('d', 0, 3, 9)");
    old.close();
    const cache = openCacheDatabase(path);
    expect(cache.db.prepare('SELECT id, pinned, archived_at FROM session_flags ORDER BY id').all()).toEqual([
      { id: 'a', pinned: 1, archived_at: null },
      { id: 'b', pinned: 0, archived_at: 42 },
      { id: 'c', pinned: 0, archived_at: 7 },
      { id: 'd', pinned: 0, archived_at: 9 },
    ]);
    cache.close();
  });

  it('upgrades a cache at v97 with session folders, keeping what companions stored', () => {
    const path = join(tempDir(), 'cache.sqlite');
    const old = new DatabaseSync(path);
    for (const migration of migrations.slice(0, 97)) old.exec(migration);
    old.exec('PRAGMA user_version = 97');
    old.exec("INSERT INTO companion_seen (companion_id, job_id, seen_at) VALUES ('c1', 'j1', 42)");
    old.close();
    const cache = openCacheDatabase(path);
    expect(cache.fallback).toBeNull();
    expect(schemaVersion(cache.db)).toBe(migrations.length);
    expect(cache.db.prepare('SELECT companion_id, job_id, seen_at FROM companion_seen').all()).toEqual([{ companion_id: 'c1', job_id: 'j1', seen_at: 42 }]);
    cache.db.prepare('INSERT INTO session_folders (session_id, cwd, moved_from, moved_at) VALUES (?, ?, ?, ?)').run('s1', '/repo', '/repo/.wt', 1);
    expect(cache.db.prepare('SELECT session_id, cwd, moved_from FROM session_folders').all()).toEqual([{ session_id: 's1', cwd: '/repo', moved_from: '/repo/.wt' }]);
    cache.close();
  });

  it('upgrades a cache at v98 with the jobs companions started read, so they don’t all come back to review', () => {
    const path = join(tempDir(), 'cache.sqlite');
    const old = new DatabaseSync(path);
    for (const migration of migrations.slice(0, 98)) old.exec(migration);
    old.exec('PRAGMA user_version = 98');
    old.exec("INSERT INTO companion_sessions (companion_id, session_id, project_root, title, kind, started_at) VALUES ('c1', 'job', '/repo', 'Job', 'worker', 1), ('c1', 'chat', '/c1', 'Nova', 'own', 1), ('c1', 'seen', '/repo', 'Seen', 'worker', 1)");
    old.exec("INSERT INTO session_flags (id, pinned, viewed_at) VALUES ('seen', 1, 99999999999999), ('other', 0, 5)");
    old.close();
    const before = Date.now();
    const cache = openCacheDatabase(path);
    const rows = cache.db.prepare('SELECT id, pinned, viewed_at FROM session_flags ORDER BY id').all() as Array<{ id: string; pinned: number; viewed_at: number }>;
    expect(rows.map((r) => r.id)).toEqual(['job', 'other', 'seen']);
    expect(rows[0]!.viewed_at).toBeGreaterThanOrEqual(Math.floor(before / 1000) * 1000);
    // A later look and the other flags stay; sessions no companion started are left alone, and so is its own chat.
    expect(rows[1]).toEqual({ id: 'other', pinned: 0, viewed_at: 5 });
    expect(rows[2]).toEqual({ id: 'seen', pinned: 1, viewed_at: 99999999999999 });
    cache.close();
  });

  it('upgrades a cache at v99 so sessions in Done from a merge keep "Merged #…" and the handled marker', () => {
    const path = join(tempDir(), 'cache.sqlite');
    const old = new DatabaseSync(path);
    for (const migration of migrations.slice(0, 99)) old.exec(migration);
    old.exec('PRAGMA user_version = 99');
    old.exec("INSERT INTO session_flags (id, archived_at, done_pr) VALUES ('done', 7, 12), ('reopened', NULL, 13), ('plain', 8, NULL)");
    old.close();
    const cache = openCacheDatabase(path);
    expect(cache.db.prepare('SELECT id, done_pr, merged_at FROM session_flags ORDER BY id').all()).toEqual([
      { id: 'done', done_pr: 12, merged_at: 7 },
      { id: 'plain', done_pr: null, merged_at: null },
      { id: 'reopened', done_pr: 13, merged_at: null },
    ]);
    cache.close();
  });

  it('upgrades a cache at v101 with failed_at on trigger events, empty for the events from before', () => {
    const path = join(tempDir(), 'cache.sqlite');
    const old = new DatabaseSync(path);
    for (const migration of migrations.slice(0, 101)) old.exec(migration);
    old.exec('PRAGMA user_version = 101');
    old.exec("INSERT INTO trigger_events (id, trigger_id, key, kind, title, url, fields_json, status, created_at) VALUES ('e', 't', 'k', 'issue', 'One', '', '{}', 'failed', 5)");
    old.close();
    const cache = openCacheDatabase(path);
    expect(cache.db.prepare('SELECT id, failed_at FROM trigger_events').all()).toEqual([{ id: 'e', failed_at: null }]);
    cache.close();
  });

  it('upgrades a cache at v102 with Watch only off for the triggers from before', () => {
    const path = join(tempDir(), 'cache.sqlite');
    const old = new DatabaseSync(path);
    for (const migration of migrations.slice(0, 102)) old.exec(migration);
    old.exec('PRAGMA user_version = 102');
    const columns = (old.prepare('PRAGMA table_info(triggers)').all() as Array<{ name: string }>).map((c) => c.name);
    old.close();
    expect(columns).not.toContain('watch_only');
    const cache = openCacheDatabase(path);
    const after = cache.db.prepare('PRAGMA table_info(triggers)').all() as Array<{ name: string; dflt_value: string | null }>;
    expect(after.find((c) => c.name === 'watch_only')?.dflt_value).toBe('0');
    cache.close();
  });

  it('supports full-text search', () => {
    const cache = openCacheDatabase(join(tempDir(), 'cache.sqlite'));
    cache.db.prepare('INSERT INTO transcript_fts (session_id, uuid, role, at, text) VALUES (?, ?, ?, ?, ?)').run('s1', 'u1', 'user', null, 'Please rewind the worktree changes');
    const hits = cache.db.prepare("SELECT session_id FROM transcript_fts WHERE transcript_fts MATCH 'rewinding'").all();
    expect(hits).toEqual([{ session_id: 's1' }]);
    cache.close();
  });
});

describe('app state', () => {
  it('round-trips JSON values and returns null for missing keys', () => {
    const cache = openCacheDatabase(join(tempDir(), 'cache.sqlite'));
    const state = createAppStateStore(cache.db);
    expect(state.get('missing')).toBeNull();
    state.set('prefs', { editor: 'vscode', recent: ['/a', '/b'], zoom: 1.1, compact: false });
    expect(state.get('prefs')).toEqual({ editor: 'vscode', recent: ['/a', '/b'], zoom: 1.1, compact: false });
    state.set('prefs', 'replaced');
    expect(state.get('prefs')).toBe('replaced');
    cache.close();
  });
});
