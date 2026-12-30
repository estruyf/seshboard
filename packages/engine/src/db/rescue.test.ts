import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CACHE_RESET_KEY, type CacheReset } from '@seshboard/protocol';
import { createAppStateStore } from './appState.ts';
import { openCacheDatabase, schemaVersion, type CacheDatabase } from './database.ts';
import { migrations } from './migrations.ts';
import { AgentAccess } from '../remote/agentAccess.ts';
import { AutomationSettingsStore } from '../triggers/automationSettings.ts';
import { copyChoices, mayPass, RESCUED } from './rescue.ts';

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
/** Breaks pages of a file SQLite can still open. */
const breakPages = (path: string, pages: (file: Buffer) => number[]) => {
  const file = readFileSync(path);
  for (const page of pages(file)) breakPage(file, page);
  writeFileSync(path, file);
};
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
    expect(reset(cache)).toEqual({ file: aside, kept: true, lost: [], off: [] });
    expect(readFileSync(aside!).equals(before)).toBe(true);
    expect(readdirSync(join(path, '..')).filter((f) => f.includes('.new'))).toEqual([]);
    cache.started();
    expect(existsSync(`${path}.damaged`)).toBe(false);
  });

  it('keeps the rows around the damage in a table, turns off what starts by itself, and lets sync bring the rest back', () => {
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
      // Bad pages with good ones between them, and the last one, so there is nothing to read back from.
      for (const page of [pages[3]!, pages[8]!, pages.at(-1)!, file.readUInt32BE((roots.companion_seen! - 1) * PAGE + 8)]) breakPage(file, page);
      // The rescue reads no index: its damage costs nothing.
      breakPage(file, roots.sqlite_autoindex_session_flags_1!);
      breakPage(file, roots.claude_profiles!);
    });
    const cache = reopen(path);
    const [{ n }] = rows(cache, 'SELECT count(*) AS n FROM companion_seen') as [{ n: number }];
    expect(n).toBeGreaterThan(1650);
    expect(n).toBeLessThan(2000);
    expect(rows(cache, 'SELECT id FROM session_flags')).toEqual([{ id: 's1' }]);
    expect(rows(cache, 'SELECT id FROM claude_profiles')).toEqual([]);
    expect(reset(cache)).toMatchObject({ kept: true, lost: ['profiles', 'companions'], off: ['triggers', 'schedules', 'companions'] });
    // A lost rule or switch would let them start what you had stopped.
    const switches = new AutomationSettingsStore(cache.db);
    expect([switches.globalSwitch().on, switches.schedulesSwitch().on]).toEqual([false, false]);
    expect(rows(cache, 'SELECT paused FROM companions')).toEqual([{ paused: 1 }]);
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

  it.each<[string, (roots: Record<string, number>, file: Buffer) => number]>([
    ['an index', (roots) => roots.sqlite_autoindex_app_state_1!],
    // The last page of the long value: page content after its 4-byte link is all z.
    ['the rest of a long value', (_, file) => file.indexOf('z'.repeat(4000), file.indexOf('z'.repeat(4000)) + 2 * PAGE) / PAGE + 1 | 0],
  ])('notices damage in %s of a table of your choices', (_, page) => {
    const path = tempPath();
    const roots = cacheWith(path, (db) => {
      choices(db);
      db.prepare('INSERT INTO app_state (key, value) VALUES (?, ?)').run('long', JSON.stringify('z'.repeat(40_000)));
    });
    breakPages(path, (file) => [page(roots, file)]);
    const cache = reopen(path);
    expect(cache.recovered).toBe(true);
    expect(createAppStateStore(cache.db).get('ui.sidebar')).toEqual({ width: 300 });
    expect(rows(cache, 'SELECT root FROM project_settings')).toEqual([{ root: '/repo' }]);
  });

  it('makes a new one on the next open after a query met damage, and never a second one before the engine started on it', () => {
    const path = tempPath();
    cacheWith(path, choices);
    const breakLooseEnds = () => {
      const db = new DatabaseSync(path);
      const { rootpage } = db.prepare("SELECT rootpage FROM sqlite_master WHERE name = 'loose_ends'").get() as { rootpage: number };
      db.close();
      breakPages(path, () => [rootpage]);
    };
    /** One run of an engine that reads loose ends, `before` it says it started or after: whether its cache was new, and how often it heard of damage. */
    const run = (before: boolean, starts = !before) => {
      const cache = openCacheDatabase(path);
      let heard = 0;
      cache.onDamaged(() => heard++);
      const read = () => {
        for (const sql of ['SELECT * FROM loose_ends', "INSERT INTO loose_ends (owner, root, ends_json, at) VALUES ('a', '/r', '{}', 1)"]) {
          try {
            cache.db.prepare(sql).run();
          } catch {
            // Whoever catches it: the cache has seen it.
          }
        }
      };
      if (before) read();
      if (starts) cache.started();
      if (!before) read();
      cache.close();
      return [cache.recovered, heard];
    };
    expect([run(true), run(false)]).toEqual([[false, 0], [false, 0]]);
    breakLooseEnds();
    expect(run(true)).toEqual([false, 1]);
    // Damaged again before the engine started on the new one: it stays.
    expect(run(true)).toEqual([true, 0]);
    breakLooseEnds();
    expect([run(true), run(true)]).toEqual([[false, 0], [false, 0]]);
    expect(asides(path)).toHaveLength(1);
    // It started on it: damage from later on gets its own new cache.
    expect(run(false)).toEqual([false, 1]);
    expect(run(false)).toEqual([true, 0]);
    expect(asides(path)).toHaveLength(2);
    // Met on the way, by something that goes on without it.
    breakLooseEnds();
    expect([run(true, true), run(true, true)]).toEqual([[false, 1], [true, 0]]);
    expect(rows(reopen(path), 'SELECT id FROM session_flags')).toEqual([{ id: 's1' }]);
  });

  it('keeps what an earlier notice named until you dismiss it', () => {
    const path = tempPath();
    const roots = cacheWith(path, choices);
    breakPages(path, () => [roots.session_flags!]);
    const first = openCacheDatabase(path);
    first.started();
    const { rootpage } = first.db.prepare("SELECT rootpage FROM sqlite_master WHERE name = 'browser_visits'").get() as { rootpage: number };
    first.close();
    breakPages(path, () => [rootpage]);
    const cache = reopen(path);
    expect(asides(path)).toHaveLength(2);
    expect(reset(cache)).toEqual({ file: asides(path).sort()[1], kept: true, lost: ['pins and session details', 'browser tabs, bookmarks and history'], off: ['triggers'] });
  });

  it('skips a row with a number Node can’t hold', () => {
    const path = tempPath();
    cacheWith(path, (db) => {
      choices(db);
      db.exec("INSERT INTO session_flags (id, viewed_at) VALUES ('s2', 9007199254740993), ('s3', 1)");
    });
    damage(path);
    const cache = reopen(path);
    expect(rows(cache, 'SELECT id FROM session_flags')).toEqual([{ id: 's1' }, { id: 's3' }]);
    expect(reset(cache).lost).toEqual(['pins and session details']);
  });

  it('reads no row twice when damaged links lead back to an earlier page', () => {
    const path = tempPath();
    const roots = cacheWith(path, (db) => {
      const add = db.prepare("INSERT INTO plan_usage (scope, at, kind, percent, source) VALUES (?, 1, 'five_hour', 1.5, 'usage')");
      for (let i = 0; i < 600; i++) add.run(`${i}-${'y'.repeat(60)}`);
    });
    const file = readFileSync(path);
    const root = (roots.plan_usage! - 1) * PAGE;
    const cell = (i: number) => root + file.readUInt16BE(root + 12 + i * 2);
    file.writeUInt32BE(file.readUInt32BE(cell(1)), cell(4));
    writeFileSync(path, file);
    const [{ n, different }] = rows(reopen(path), 'SELECT count(*) AS n, count(DISTINCT scope) AS different FROM plan_usage') as [{ n: number; different: number }];
    expect(n).toBeGreaterThan(400);
    expect(n).toBe(different);
  });

  it('starts from a cache cut off to nothing, and says so', () => {
    const path = tempPath();
    writeFileSync(path, '');
    const cache = reopen(path);
    expect([cache.recovered, cache.path]).toEqual([true, path]);
    expect(reset(cache)).toMatchObject({ kept: false, lost: Object.keys(RESCUED), off: [] });
  });

  it('looks behind the damage over a gap of millions of rows, without losing the first ones after it', () => {
    const path = tempPath();
    const roots = cacheWith(path, (db) => {
      choices(db);
      const add = db.prepare("INSERT INTO plan_usage (rowid, scope, at, kind, percent, source) VALUES (?, ?, 1, 'five_hour', 1.5, 'usage')");
      for (let i = 0; i < 600; i++) {
        const id = i < 300 ? i + 1 : 50_000_000 + i;
        add.run(id, 'y'.repeat(60));
      }
    });
    // The page with the last rows before the gap and the first ones after it.
    let expected = 600;
    breakPages(path, (file) => {
      const count = (page: number) => file.readUInt16BE((page - 1) * PAGE + 3);
      let before = 0;
      const page = leaves(file, roots.plan_usage!).find((leaf) => (before += count(leaf)) > 300)!;
      expected -= count(page);
      return [page];
    });
    const started = Date.now();
    const cache = reopen(path);
    expect(rows(cache, 'SELECT count(*) AS n FROM plan_usage')).toEqual([{ n: expected }]);
    expect(Date.now() - started).toBeLessThan(8_000);
    expect(reset(cache)).toMatchObject({ lost: ['activity history'], off: [] });
  });

  it('stops looking behind damage when time is up, and still reads every other table', () => {
    const path = tempPath();
    const roots = cacheWith(path, (db) => {
      choices(db);
      const add = db.prepare("INSERT INTO session_highlights (session_id, updated_at) VALUES (?, 1)");
      for (let i = 0; i < 2000; i++) add.run(`s-${i}-${'x'.repeat(40)}`);
    });
    breakPages(path, (file) => [leaves(file, roots.session_highlights!)[3]!]);
    let now = 1;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => (now += 6_000));
    const cache = reopen(path);
    clock.mockRestore();
    const [{ n }] = rows(cache, 'SELECT count(*) AS n FROM session_highlights') as [{ n: number }];
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(500);
    expect(rows(cache, 'SELECT id FROM project_actions')).toEqual([{ id: 'test' }]);
    expect(rows(cache, "SELECT key FROM app_state WHERE key = 'ui.sidebar'")).toHaveLength(1);
  });

  it('ends what may be lost on its strict side: off, paused, or asked again', () => {
    const path = tempPath();
    const roots = cacheWith(path, (db) => {
      choices(db);
      db.exec("INSERT INTO remote_devices (id, name, public_key, created_at, kind) VALUES ('d1', 'Mac', 'k', 1, 'computer'), ('phone', 'Phone', 'p', 1, 'phone')");
      db.exec("INSERT INTO remote_computers (id, name, engine_key, address, device_id, paired_at) VALUES ('c1', 'Mac', 'k', 'a', 'd', 1)");
      db.exec("INSERT INTO agent_access (direction, peer_id, level, projects_json, mode_cap) VALUES ('in', 'd1', 'off', '[]', 'default')");
      db.exec(`INSERT INTO sync_settings (key, value) VALUES ('backend', '{"kind":"git"}')`);
      db.exec("INSERT INTO sync_projects (project_id, path, how, linked_at) VALUES ('p', '/repo', 'local-only', 1)");
      db.exec("INSERT INTO companions (id, name, created_at) VALUES ('c', 'Nova', 1), ('d', 'Milo', 1)");
      db.exec("INSERT INTO companion_projects (companion_id, project_root) VALUES ('c', '/repo')");
    });
    breakPages(path, () => ['agent_access', 'sync_projects', 'companion_projects', 'app_state'].map((table) => roots[table]!));
    const cache = reopen(path);
    expect(reset(cache).off).toEqual(['sync', 'triggers', 'schedules', 'companions', 'agents across computers']);
    const access = new AgentAccess(cache.db);
    const none = { level: 'off', projects: [], modeCap: 'default', companionWork: false, relayApprovals: false };
    expect([access.get('in', 'd1'), access.get('out', 'c1')]).toEqual([none, none]);
    expect(rows(cache, 'SELECT peer_id FROM agent_access')).toHaveLength(2);
    expect(rows(cache, 'SELECT * FROM sync_settings')).toEqual([]);
    expect(rows(cache, 'SELECT paused, no_projects FROM companions')).toEqual([{ paused: 1, no_projects: 1 }, { paused: 1, no_projects: 1 }]);
    expect(createAppStateStore(cache.db).get('clone.askTrust')).toEqual([]);
  });

  it('keeps the agents’ limits that did come over', () => {
    const path = tempPath();
    cacheWith(path, (db) => {
      db.exec("INSERT INTO remote_computers (id, name, engine_key, address, device_id, paired_at) VALUES ('c1', 'Mac', 'k', 'a', 'd', 1), ('c2', 'PC', 'k2', 'a', 'd', 1)");
      db.exec(`INSERT INTO agent_access (direction, peer_id, level, projects_json, mode_cap) VALUES ('out', 'c1', 'read', '"all"', 'none'), ('out', 'c2', 'read', '"al', 'none')`);
    });
    damage(path);
    const access = new AgentAccess(reopen(path).db);
    expect([access.get('out', 'c1').level, access.get('out', 'c2').level]).toEqual(['read', 'off']);
  });

  it.each(['triggers', 'schedules', 'project_settings', 'session_flags', 'trigger_project_switches'])('turns off what starts by itself when %s is damaged', (table) => {
    const path = tempPath();
    const roots = cacheWith(path, (db) => {
      choices(db);
      db.exec(`INSERT INTO sync_settings (key, value) VALUES ('backend', '{"kind":"git"}')`);
    });
    breakPages(path, () => [roots[table]!]);
    const cache = reopen(path);
    // Sync brings a lost trigger back, so the switch is what holds it.
    expect(reset(cache).off).toEqual(['triggers', 'schedules']);
    expect(new AutomationSettingsStore(cache.db).globalSwitch()).toMatchObject({ on: false, offUntil: null });
  });

  it('leaves everything on when only history is lost, and names nothing that was off already', () => {
    const history = tempPath();
    const pages = cacheWith(history, choices);
    breakPages(history, () => [pages.browser_visits!]);
    const cache = reopen(history);
    expect(reset(cache)).toMatchObject({ lost: ['browser tabs, bookmarks and history'], off: [] });
    expect(new AutomationSettingsStore(cache.db).globalSwitch().on).toBe(true);

    const path = tempPath();
    const roots = cacheWith(path, (db) => {
      choices(db);
      new AutomationSettingsStore(db).setGlobalSwitch(false);
      // Off until a set time goes on by itself, so that one is turned off for good.
      new AutomationSettingsStore(db).setSchedulesSwitch(false, 5);
      db.exec("INSERT INTO schedules (id, name, draft_json, rule_json, checked_at, created_at, updated_at) VALUES ('d', 'Daily', '{}', '{}', 1, 1, 1)");
      db.exec("INSERT INTO companions (id, name, paused, created_at) VALUES ('c', 'Nova', 1, 1)");
    });
    breakPages(path, () => [roots.session_flags!]);
    const other = reopen(path);
    expect(reset(other)).toMatchObject({ lost: ['pins and session details'], off: ['schedules'] });
    expect(new AutomationSettingsStore(other.db).schedulesSwitch()).toMatchObject({ on: false, offUntil: null });
  });

  it('drops what sync last saw when only a part of it can be read', () => {
    const path = tempPath();
    const roots = cacheWith(path, (db) => {
      choices(db);
      const add = db.prepare("INSERT INTO sync_base (item_id, version, hash, synced_at) VALUES (?, 'v', 'h', 1)");
      for (let i = 0; i < 2000; i++) add.run(`item-${i}-${'x'.repeat(40)}`);
    });
    damage(path, (file) => breakPage(file, leaves(file, roots.sync_base!)[3]!));
    const cache = reopen(path);
    expect(reset(cache).lost).toEqual([]);
    expect(rows(cache, 'SELECT * FROM sync_base')).toEqual([]);
  });

  /** One run of the engine on `path`: what it found, and its note about the damaged file after it. */
  const startOn = (path: string) => {
    const cache = openCacheDatabase(path);
    cache.started();
    const found = { path: cache.path, fallback: cache.fallback !== null, notice: reset(cache), flags: rows(cache, 'SELECT id FROM session_flags'), asksTrust: createAppStateStore(cache.db).get('clone.askTrust'), note: existsSync(`${path}.damaged`) ? readFileSync(`${path}.damaged`, 'utf8') : null };
    cache.db.exec("INSERT INTO session_flags (id) VALUES ('not kept')");
    cache.close();
    return found;
  };

  it('works on an empty cache that isn’t kept while the damaged one is in use, however many starts that takes', () => {
    const path = tempPath();
    cacheWith(path, choices);
    damage(path);
    const aside = `${path}.broken-5`;
    renameSync(path, aside);
    // Two starts failed for another reason: this one would be the last.
    writeFileSync(`${path}.damaged`, 'cache.sqlite.broken-5\n\n');
    const locked = <T>(run: () => T): T => {
      const holder = new DatabaseSync(aside, { defensive: false } as object);
      holder.exec('PRAGMA writable_schema = ON; PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT');
      try {
        return run();
      } finally {
        holder.close();
      }
    };
    const start = () => startOn(path);
    // Which clones wait for the trust question isn't known there either.
    const without = { path: `${path}.temporary`, fallback: true, notice: { file: aside, kept: false, state: 'temporary' }, flags: [], asksTrust: [], note: 'cache.sqlite.broken-5' };
    expect(locked(start)).toMatchObject(without);
    expect(existsSync(path)).toBe(false);
    // Nothing of that run is in the next one.
    expect(locked(start)).toMatchObject(without);
    expect(start()).toMatchObject({ path, fallback: false, notice: { kept: true, lost: [] }, flags: [{ id: 's1' }] });
    expect(existsSync(`${path}.temporary`)).toBe(false);
  }, 40_000);

  it('keeps your choices through any number of starts on a full disk, and rescues them once there is room', () => {
    const path = tempPath();
    cacheWith(path, (db) => {
      choices(db);
      db.prepare('INSERT INTO app_state (key, value) VALUES (?, ?)').run('long', JSON.stringify('z'.repeat(400_000)));
    });
    const empty = `${path}.empty`;
    cacheWith(empty, () => {});
    const room = readFileSync(empty).length / PAGE + 5;
    damage(path);
    renameSync(path, `${path}.broken-5`);
    writeFileSync(`${path}.damaged`, 'cache.sqlite.broken-5\n\n');
    // Room for the new cache's tables, but not for the rows.
    const exec = DatabaseSync.prototype.exec;
    const full = vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementation(function (this: DatabaseSync, sql) {
      exec.call(this, sql);
      if (this.location()?.endsWith('.new')) exec.call(this, `PRAGMA max_page_count = ${room}`);
    });
    for (let i = 0; i < 4; i++) {
      expect(startOn(path)).toMatchObject({ path: `${path}.temporary`, notice: { state: 'temporary' }, note: 'cache.sqlite.broken-5' });
      expect([existsSync(path), existsSync(`${path}.new`)]).toEqual([false, false]);
    }
    full.mockRestore();
    expect(startOn(path)).toMatchObject({ path, fallback: false, notice: { kept: true, lost: [] }, flags: [{ id: 's1' }] });
  }, 40_000);

  it('knows which causes pass: a file in use, a full disk, no access now', () => {
    const passes = [{ errcode: 5 }, { errcode: 261 }, { errcode: 6 }, { errcode: 13 }, { errcode: 14 }, ...['ENOSPC', 'EBUSY', 'EPERM', 'EACCES'].map((code) => ({ code }))];
    expect(passes.filter((error) => !mayPass(error))).toEqual([]);
    expect([{ errcode: 11 }, { errcode: 1 }, { errcode: 10 }, { code: 'ENOENT' }, new Error('odd'), null].filter(mayPass)).toEqual([]);
  });

  it('gives up what it can’t read on the third start that fails for a reason nobody knows', () => {
    const path = tempPath();
    writeFileSync(`${path}.broken-5`, 'x');
    writeFileSync(`${path}.damaged`, 'cache.sqlite.broken-5');
    const exec = DatabaseSync.prototype.exec;
    const odd = vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementation(function (this: DatabaseSync, sql) {
      if (sql === 'PRAGMA writable_schema = ON') throw new Error('odd');
      exec.call(this, sql);
    });
    expect([startOn(path).path, startOn(path).path, startOn(path).path]).toEqual([`${path}.temporary`, `${path}.temporary`, path]);
    odd.mockRestore();
  }, 40_000);

  it('starts on the temporary cache too when the side file beside a newer cache is the damaged one', () => {
    const path = tempPath();
    cacheWith(path, (db) => db.exec(`PRAGMA user_version = ${migrations.length + 1}`));
    writeFileSync(`${path}.broken-5`, 'x');
    writeFileSync(`${path}.v${migrations.length}.damaged`, 'cache.sqlite.broken-5');
    const exec = DatabaseSync.prototype.exec;
    const odd = vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementation(function (this: DatabaseSync, sql) {
      if (sql === 'PRAGMA writable_schema = ON') throw new Error('odd');
      exec.call(this, sql);
    });
    const cache = reopen(path);
    odd.mockRestore();
    expect([cache.path, cache.fallback?.newerSchema, reset(cache).state]).toEqual([`${path}.temporary`, migrations.length + 1, 'temporary']);
  });

  it.each(['get', 'all', 'run'] as const)('hears of damage that %s meets', (how) => {
    const path = tempPath();
    const roots = cacheWith(path, choices);
    breakPages(path, () => [roots.loose_ends!]);
    const cache = reopen(path);
    const heard = vi.fn();
    cache.onDamaged(heard);
    expect(() => cache.db.prepare('SELECT * FROM loose_ends')[how]()).toThrow(/malformed/);
    expect(heard).toHaveBeenCalledOnce();
  });

  it('doesn’t take a full disk for rows that can’t be read', () => {
    const path = tempPath();
    cacheWith(path, (db) => db.prepare('INSERT INTO app_state (key, value) VALUES (?, ?)').run('long', JSON.stringify('z'.repeat(400_000))));
    const [old, full] = [new DatabaseSync(path), new DatabaseSync(':memory:')];
    open.push(old, full);
    for (const migration of migrations) full.exec(migration);
    full.exec(`PRAGMA max_page_count = ${(full.prepare('PRAGMA page_count').get() as { page_count: number }).page_count + 5}`);
    // On the last try either.
    for (const lastTry of [false, true]) expect(() => copyChoices(old, full, lastTry)).toThrow(/full/);
  });

  it('gives up only the row on the last try when an error it doesn’t know keeps coming back', () => {
    const path = tempPath();
    cacheWith(path, choices);
    const made = () => {
      const db = new DatabaseSync(':memory:');
      open.push(db);
      for (const migration of migrations) db.exec(migration);
      db.function('odd', () => {
        throw new Error('odd');
      });
      db.exec('CREATE TRIGGER odd BEFORE INSERT ON session_flags BEGIN SELECT odd(); END');
      return db;
    };
    const old = new DatabaseSync(path);
    open.push(old);
    expect(() => copyChoices(old, made())).toThrow(/odd/);
    const db = made();
    expect(copyChoices(old, db, true)).toMatchObject({ kept: true, lost: ['pins and session details'] });
    expect(db.prepare('SELECT count(*) AS n FROM project_settings').get()).toMatchObject({ n: 1 });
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
    expect(rows(cache, "SELECT key FROM app_state WHERE key IN ('ui.sidebar', 'broken')")).toEqual([{ key: 'ui.sidebar' }]);
    expect(rows(cache, 'SELECT id FROM session_flags')).toEqual([{ id: 's1' }]);
    expect(reset(cache).lost).toEqual(['pins and session details', 'app settings']);
  });

  it('syncs nothing when a part of the sync settings is gone, so no line you turned off is sent', () => {
    const path = tempPath();
    cacheWith(path, (db) => db.exec(`INSERT INTO sync_settings (key, value) VALUES ('backend', '{"kind":"git"}'), ('what', '{"groups')`));
    damage(path);
    const cache = reopen(path);
    expect(rows(cache, 'SELECT * FROM sync_settings')).toEqual([]);
    expect(reset(cache)).toMatchObject({ lost: ['sync'], off: ['sync', 'triggers', 'schedules'] });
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
    expect(reset(cache)).toEqual({ file: asides(path)[0], kept: false, lost: Object.keys(RESCUED), off: [] });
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
    // Moved aside, the new one half made. A clock set back gave this one a lower number than an older one.
    renameSync(path, `${path}.broken-5`);
    cacheWith(`${path}.broken-9`, () => {});
    writeFileSync(`${path}.damaged`, 'cache.sqlite.broken-5');
    writeFileSync(`${path}.new`, 'half');
    const cache = reopen(path);
    expect(cache.recovered).toBe(true);
    expect(rows(cache, 'SELECT id FROM session_flags')).toEqual([{ id: 's1' }]);
    expect(existsSync(`${path}.new`)).toBe(false);
  });

  it('takes the WAL along when the app went down before it was moved', () => {
    const path = tempPath();
    cacheWith(path, choices);
    const live = new DatabaseSync(path);
    live.exec("PRAGMA journal_mode = WAL; UPDATE session_flags SET note = 'from the WAL'");
    copyFileSync(path, `${path}.broken-5`);
    copyFileSync(`${path}-wal`, `${path}.kept`);
    live.close();
    rmSync(path);
    renameSync(`${path}.kept`, `${path}-wal`);
    writeFileSync(`${path}.damaged`, 'cache.sqlite.broken-5');
    expect(rows(reopen(path), 'SELECT note FROM session_flags')).toEqual([{ note: 'from the WAL' }]);
    // Left where it was, SQLite would read it into the new cache.
    expect(readFileSync(`${path}.broken-5-wal`).length).toBeGreaterThan(0);
  });

  it('is not brought back by a cache you removed yourself', () => {
    const path = tempPath();
    cacheWith(`${path}.broken-5`, choices);
    const cache = reopen(path);
    expect(cache.recovered).toBe(false);
    expect(rows(cache, 'SELECT id FROM session_flags')).toEqual([]);
  });

  // Only Windows refuses to move a file another process has open.
  it.runIf(process.platform === 'win32')('works on an empty cache while another program holds the damaged one, and rescues it after', () => {
    const path = tempPath();
    cacheWith(path, choices);
    // Damage only a query met, in the run before.
    writeFileSync(`${path}.damaged`, '');
    const before = readFileSync(path);
    const holder = new DatabaseSync(path, { readOnly: true });
    const cache = reopen(path);
    expect(cache.path).toBe(`${path}.temporary`);
    expect(rows(cache, 'SELECT id FROM session_flags')).toEqual([]);
    expect(reset(cache)).toMatchObject({ file: path, state: 'temporary' });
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
