import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { createAppStateStore } from './appState.ts';
import { isCorruptionError, openCacheDatabase, schemaVersion } from './database.ts';
import { migrations } from './migrations.ts';
import { CompanionStore } from '../companions/companionStore.ts';
import { UpNextStore } from '../host/upNextStore.ts';
import { CleanupStore } from '../worktreeCleanup/cleanupStore.ts';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'seshboard-db-'));
  dirs.push(dir);
  return dir;
};

/**
 * A cache file at schema `version`, built by running the first `version` migrations in one
 * transaction without syncing to disk. One sync per statement took a Windows runner over 30s
 * for a hundred migrations, and only the upgrade that follows is under test.
 */
const cacheAt = (path: string, version: number): DatabaseSync => {
  const old = new DatabaseSync(path);
  old.exec('PRAGMA synchronous = OFF');
  old.exec('BEGIN');
  for (const migration of migrations.slice(0, version)) old.exec(migration);
  old.exec(`PRAGMA user_version = ${version}`);
  old.exec('COMMIT');
  return old;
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
    const old = cacheAt(path, 2);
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
    // A page the disk can't read, but not a disk that is full or a failed write.
    expect([266, 522, 13, 778].map((errcode) => isCorruptionError({ errcode, message: 'disk I/O error' }))).toEqual([true, true, false, false]);
    expect(isCorruptionError({ errcode: 5, message: 'database is locked' })).toBe(false);
    expect(isCorruptionError(new Error('Cache schema v99 is newer than this build'))).toBe(false);
  });

  it('folds settled and archived sessions into one archived moment, the later of the two', () => {
    const path = join(tempDir(), 'cache.sqlite');
    const old = cacheAt(path, 12);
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
    const old = cacheAt(path, 97);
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
    const old = cacheAt(path, 98);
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
    const old = cacheAt(path, 99);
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
    const old = cacheAt(path, 101);
    old.exec("INSERT INTO trigger_events (id, trigger_id, key, kind, title, url, fields_json, status, created_at) VALUES ('e', 't', 'k', 'issue', 'One', '', '{}', 'failed', 5)");
    old.close();
    const cache = openCacheDatabase(path);
    expect(cache.db.prepare('SELECT id, failed_at FROM trigger_events').all()).toEqual([{ id: 'e', failed_at: null }]);
    cache.close();
  });

  it('upgrades a cache at v102 with Watch only off for the triggers from before', () => {
    const path = join(tempDir(), 'cache.sqlite');
    const old = cacheAt(path, 102);
    const columns = (old.prepare('PRAGMA table_info(triggers)').all() as Array<{ name: string }>).map((c) => c.name);
    old.close();
    expect(columns).not.toContain('watch_only');
    const cache = openCacheDatabase(path);
    const after = cache.db.prepare('PRAGMA table_info(triggers)').all() as Array<{ name: string; dflt_value: string | null }>;
    expect(after.find((c) => c.name === 'watch_only')?.dflt_value).toBe('0');
    cache.close();
  });

  it('upgrades a cache at v106 (1.6.0-beta.35) with companions, keeping them and reading how they work from their looks', () => {
    const path = join(tempDir(), 'cache.sqlite');
    const old = cacheAt(path, 106);
    old.exec(`INSERT INTO companions (id, name, instructions, session_id, look_json, look_since, last_look_at, created_at, look_skip_at, look_skip_reason) VALUES
      ('every', 'Nova', 'Be brief', 's1', '{"kind":"every","hours":4}', 1, 2, 10, 3, 'usage'),
      ('daily', 'Ada', '', 's2', '{"kind":"at","rule":{"kind":"weekly","days":[1,2,3,4,5],"time":"09:00"}}', 1, NULL, 20, NULL, NULL),
      ('off', 'Bo', '', NULL, NULL, NULL, NULL, 30, NULL, NULL)`);
    old.exec("INSERT INTO companion_looks (companion_id, at, tokens, suggestions) VALUES ('every', 5, 1200, 2)");
    old.exec("INSERT INTO companion_rules (companion_id, project_root, tool, choice) VALUES ('every', '', 'Bash', 'ask')");
    old.exec("INSERT INTO companion_suggestions (id, companion_id, text, created_at) VALUES ('sg', 'every', 'Look at #12', 6)");
    old.close();
    const cache = openCacheDatabase(path);
    expect(cache.fallback).toBeNull();
    expect(schemaVersion(cache.db)).toBe(migrations.length);
    // The looks from before become briefs with no cards; the rest of what companions stored stays.
    expect(cache.db.prepare('SELECT companion_id, tokens, suggestions, kind, ref, cards FROM companion_looks').all()).toEqual([{ companion_id: 'every', tokens: 1200, suggestions: 2, kind: 'brief', ref: null, cards: 0 }]);
    expect(cache.db.prepare('SELECT COUNT(*) AS n FROM companion_rules').get()).toEqual({ n: 1 });
    expect(cache.db.prepare('SELECT COUNT(*) AS n FROM companion_suggestions').get()).toEqual({ n: 1 });
    for (const table of ['companion_cards', 'companion_event_fires', 'companion_sources', 'companion_duties']) expect(cache.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    const store = new CompanionStore(cache.db);
    const byId = Object.fromEntries(store.list().map((c) => [c.id, c]));
    expect(Object.keys(byId).sort()).toEqual(['daily', 'every', 'off']);
    expect(byId.every!.instructions).toBe('Be brief');
    expect(byId.every!.instructionsAt).toBeNull();
    expect([byId.every!.work.mode, byId.every!.workStored]).toEqual(['check-in', false]);
    expect(byId.daily!.work.mode).toBe('check-in');
    expect(byId.daily!.work.brief).toEqual({ kind: 'weekdays', time: '09:00' });
    expect(byId.off!.work.mode).toBe('on-demand');
    cache.close();
  });

  it('marks only companions with a duty on, to tell them once that duties run On demand (v132)', () => {
    const path = join(tempDir(), 'cache.sqlite');
    const old = cacheAt(path, 131);
    for (const id of ['on', 'off', 'none']) old.prepare('INSERT INTO companions (id, name, instructions, created_at) VALUES (?, ?, ?, ?)').run(id, id, '', 1);
    const duty = old.prepare("INSERT INTO companion_duties (id, companion_id, name, sentence, when_json, outcome, on_, created_at) VALUES (?, ?, 'x', 'x', '{\"kind\":\"every\",\"hours\":2}', 'tell', ?, 1)");
    duty.run('d1', 'on', 1);
    duty.run('d2', 'off', 0);
    old.close();
    const cache = openCacheDatabase(path);
    expect(Object.fromEntries(new CompanionStore(cache.db).list().map((c) => [c.id, c.dutiesUntold]))).toEqual({ on: true, off: false, none: false });
    cache.close();
  });

  it('moves companions whose limits are all still the old defaults to no limits, and keeps limits you changed (v112)', () => {
    const path = join(tempDir(), 'cache.sqlite');
    const old = cacheAt(path, 111);
    const work = (limits: unknown) => JSON.stringify({ mode: 'check-in', brief: { kind: 'weekdays', time: '08:30' }, events: {}, limits });
    const oldDefaults = { quiet: { from: '20:00', to: '07:00', weekends: false }, wakes: 6, tokens: 200_000 };
    const insert = old.prepare('INSERT INTO companions (id, name, instructions, work_json, created_at) VALUES (?, ?, ?, ?, ?)');
    insert.run('untouched', 'Nova', '', work(oldDefaults), 1);
    insert.run('wakes', 'Ada', '', work({ ...oldDefaults, wakes: 3 }), 2);
    insert.run('weekends', 'Bo', '', work({ ...oldDefaults, quiet: { ...oldDefaults.quiet, weekends: true } }), 3);
    insert.run('quietOff', 'Cy', '', work({ ...oldDefaults, quiet: null }), 4);
    insert.run('unsaved', 'Di', '', null, 5);
    old.close();
    const cache = openCacheDatabase(path);
    expect(schemaVersion(cache.db)).toBe(migrations.length);
    const byId = Object.fromEntries(new CompanionStore(cache.db).list().map((c) => [c.id, c.work.limits]));
    expect(byId.untouched).toEqual({ quiet: null, wakes: null, tokens: null });
    expect(byId.wakes).toEqual({ ...oldDefaults, wakes: 3 });
    expect(byId.weekends).toEqual({ ...oldDefaults, quiet: { ...oldDefaults.quiet, weekends: true } });
    expect(byId.quietOff).toEqual({ ...oldDefaults, quiet: null });
    // Never saved: read from its look, with the new defaults.
    expect(byId.unsaved).toEqual({ quiet: null, wakes: null, tokens: null });
    // The rest of what it stored stays.
    const row = cache.db.prepare("SELECT work_json FROM companions WHERE id = 'untouched'").get() as { work_json: string };
    expect(JSON.parse(row.work_json)).toMatchObject({ mode: 'check-in', brief: { kind: 'weekdays', time: '08:30' } });
    cache.close();
  });

  it('gives a GitHub source from before v114 its projects only, and keeps what you pick after', () => {
    const path = join(tempDir(), 'cache.sqlite');
    const old = cacheAt(path, 113);
    const insert = old.prepare("INSERT INTO companion_sources (id, companion_id, kind, ref, level, notes, created_at) VALUES (?, 'c1', 'builtin', ?, 'act', 'mine', ?)");
    insert.run('gh', 'github', 1);
    insert.run('web', 'web', 2);
    old.close();
    const cache = openCacheDatabase(path);
    const store = new CompanionStore(cache.db);
    const [github, web] = store.sourcesOf('c1');
    expect(github).toMatchObject({ id: 'gh', level: 'act', notes: 'mine', repos: { reach: 'projects', names: [] } });
    expect(web).not.toHaveProperty('repos');
    store.setSource({ ...github!, repos: { reach: 'named', names: ['estruyf/teleport'] } });
    expect(store.sourcesOf('c1')[0]!.repos).toEqual({ reach: 'named', names: ['estruyf/teleport'] });
    cache.close();
  });

  it('upgrades a cache from before the worktree clean-up (v115): off, without a history, and everything else kept', () => {
    const path = join(tempDir(), 'cache.sqlite');
    const old = cacheAt(path, 115);
    old.exec("INSERT INTO automation_settings (key, value) VALUES ('triggers', '{}')");
    old.exec("INSERT INTO session_folders (session_id, cwd, moved_from, moved_at) VALUES ('s', '/work', '/gone', 1)");
    old.close();
    const cache = openCacheDatabase(path);
    expect(cache.fallback).toBeNull();
    expect(cache.db.prepare('SELECT count(*) AS n FROM automation_settings').get()).toEqual({ n: 1 });
    expect(cache.db.prepare('SELECT count(*) AS n FROM session_folders').get()).toEqual({ n: 1 });
    const store = new CleanupStore(cache.db);
    expect([store.saved(), store.settings().enabled, store.runs()]).toEqual([null, false, []]);
    store.save({ enabled: true, afterDays: 30 });
    store.keep({ ...store.start('hand'), finishedAt: 5 });
    cache.close();
    const again = openCacheDatabase(path);
    const kept = new CleanupStore(again.db);
    expect(kept.saved()).toEqual({ enabled: true, repeat: 'weekly', day: 1, time: '09:00', afterDays: 30, deleteBranches: false });
    expect(kept.runs()).toMatchObject([{ how: 'hand', finishedAt: 5 }]);
    again.close();
  });

  it('upgrades a cache at v116 through every version since: companions in Detailed, a waiting message not counted as yours, no answers yet, its persona its own text', () => {
    const path = join(tempDir(), 'cache.sqlite');
    const old = cacheAt(path, 116);
    old.exec("INSERT INTO companions (id, name, instructions, created_at, persona) VALUES ('c1', 'Nova', '', 1, 'A patient senior engineer.')");
    old.exec("INSERT INTO companion_questions (id, companion_id, question, choices_json, state, asked_at) VALUES ('q1', 'c1', 'Which one?', '[\"A\",\"B\"]', 'open', 1)");
    old.exec("INSERT INTO up_next (id, session_id, position, text, attachments_json, created_at) VALUES ('u1', 's', 0, 'Then the tests', '[]', 1)");
    old.close();
    const cache = openCacheDatabase(path);
    expect(cache.fallback).toBeNull();
    expect(schemaVersion(cache.db)).toBe(migrations.length);
    const store = new CompanionStore(cache.db);
    expect(store.list()).toMatchObject([{ id: 'c1', persona: 'A patient senior engineer.', personaId: null, projects: null, chat: { chatStyle: 'detailed', canvas: null } }]);
    expect(store.questionsOf('c1')).toMatchObject([{ id: 'q1', choices: ['A', 'B'], state: 'open' }]);
    expect(new UpNextStore(cache.db).list('s')).toEqual([{ id: 'u1', text: 'Then the tests', attachments: [], createdAt: 1 }]);
    expect(cache.db.prepare('SELECT count(*) AS n FROM mid_turn_replies').get()).toEqual({ n: 0 });
    expect(cache.db.prepare('SELECT count(*) AS n FROM personas').get()).toEqual({ n: 0 });
    cache.close();
  });

  it('upgrades a cache at v120 and reads the sessions again whose index has a compaction’s summary as your words', () => {
    const path = join(tempDir(), 'cache.sqlite');
    const old = cacheAt(path, 120);
    const said = old.prepare("INSERT INTO transcript_fts (session_id, uuid, role, at, text) VALUES (?, 'u', ?, 1, ?)");
    said.run('compacted', 'user', 'This session is being continued from a previous conversation that ran out of context.');
    said.run('quoted', 'assistant', 'It says: This session is being continued from a previous conversation.');
    said.run('plain', 'user', 'Continue the previous session');
    for (const id of ['compacted', 'quoted', 'plain']) old.prepare("INSERT INTO transcript_indexed (session_id, version, messages, prefix) VALUES (?, 'v', 4, 'p')").run(id);
    old.close();
    const cache = openCacheDatabase(path);
    expect(cache.db.prepare("SELECT session_id AS id FROM transcript_indexed WHERE version = ''").all()).toEqual([{ id: 'compacted' }]);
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
