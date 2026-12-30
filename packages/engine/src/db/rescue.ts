import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

/**
 * The tables a damaged cache's rows are copied from: your choices and what nothing else has, by the name the notice
 * uses for them. The first ones matter most: the copy stops after `RESCUE_MS`. A new table goes here, or in the list of
 * tables that are read again in `rescue.test.ts`. `sync_base` is apart (`copyChoices`).
 */
export const RESCUED: Record<string, readonly string[]> = {
  projects: ['project_settings'],
  profiles: ['claude_profiles'],
  'project actions': ['project_actions', 'action_order', 'trusted_commands'],
  'pins and session details': [
    'session_flags', 'owned_sessions', 'continued_sessions', 'session_settings', 'session_folders', 'session_parents', 'session_github', 'orchestrators', 'orchestrator_workers', 'agent_links',
    'provider_forks', 'provider_notes', 'question_folders', 'ask_threads', 'side_questions', 'mid_turn_replies', 'session_highlights', 'highlight_collected', 'catchup',
  ],
  'app settings': ['app_state'],
  'queued prompts': ['up_next', 'later_prompts', 'later_started', 'limit_resumes', 'usage_limits'],
  'saved prompts': ['saved_prompts', 'shared_prompt_uses'],
  schedules: ['schedules', 'schedule_runs'],
  triggers: ['automation_settings', 'trigger_project_switches', 'triggers', 'trigger_events', 'trigger_sessions', 'trigger_versions', 'trigger_cleared_versions'],
  pipelines: ['pipelines', 'pipeline_runs', 'pipeline_run_steps'],
  companions: [
    'companions', 'companion_projects', 'companion_sessions', 'companion_rules', 'companion_sources', 'companion_duties', 'companion_questions', 'companion_suggestions', 'companion_cards',
    'companion_event_fires', 'companion_looks', 'companion_asks', 'companion_relays', 'companion_seen', 'companion_later', 'companion_follows', 'personas',
  ],
  'paired devices and computers': [
    'remote_devices', 'remote_computers', 'agent_access', 'remote_start_allows', 'remote_relay_allows', 'remote_started_sessions', 'remote_session_origins', 'remote_session_assignees', 'agent_outbox',
  ],
  sync: ['sync_settings', 'sync_projects', 'sync_activity'],
  'worktree clean-up': ['worktree_cleanup_settings', 'worktree_cleanup_runs'],
  'browser tabs, bookmarks and history': ['browser_profiles', 'browser_tabs', 'browser_favorites', 'browser_bookmarks', 'browser_history', 'browser_visit_icons', 'browser_visits'],
  'activity history': ['activity_summaries', 'catchup_turns', 'attention_waits', 'attention_check_ins', 'auto_routing', 'catchup_usage', 'side_question_usage', 'plan_usage'],
};

/** How long the copy may take: the window waits for it. */
const RESCUE_MS = 10_000;

/** Opens a damaged cache to read from. Without `writable_schema`, one bad entry in its list of tables hides them all. */
export function openDamaged(file: string): DatabaseSync {
  // `defensive` (on by default in a newer Node) would ignore the pragma. The connection stays read-only.
  const db = new DatabaseSync(file, { readOnly: true, defensive: false } as ConstructorParameters<typeof DatabaseSync>[1]);
  try {
    db.exec('PRAGMA busy_timeout = 2000');
    db.exec('PRAGMA writable_schema = ON');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

/**
 * Throws SQLite's corruption error when a table of your choices is damaged. Opening the cache reads none of them, so
 * without this the first query fails instead and the app doesn't start. It reads no index and none of the rebuilt
 * tables: a few milliseconds.
 */
export function checkChoices(db: DatabaseSync): void {
  for (const table of Object.values(RESCUED).flat()) db.prepare(`SELECT count(*) FROM "${table}" NOT INDEXED`).get();
}

interface Column {
  name: string;
  type: string;
}
type Row = Record<string, unknown> & { _row: number };

const columnsOf = (db: DatabaseSync, table: string) => db.prepare(`PRAGMA table_info("${table}")`).all() as unknown as Column[];

const isJson = (text: string) => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};

/** Whether a value can be what its column holds: damage SQLite doesn't notice reads as another type or cut-off JSON, which would stop the app later. */
function fits({ name, type }: Column, value: unknown): boolean {
  if (value === null) return true;
  if (type !== 'TEXT') return typeof value === 'number';
  return typeof value === 'string' && (!/^(.*_json|json|value|ids)$/.test(name) || isJson(value));
}

/** Hands each row of a table that can be read to `take`, around the damage. False when some couldn't be. */
function readRows(old: DatabaseSync, table: string, columns: string, until: number, take: (row: Row) => void): boolean {
  const select = `SELECT rowid AS _row, ${columns} FROM "${table}" NOT INDEXED`;
  /** Reads until the end, the damage, the time limit or `each` returns false. */
  const read = (sql: string, each: (row: Row) => boolean): boolean => {
    try {
      for (const row of old.prepare(sql).iterate() as Iterable<Row>) {
        if (Date.now() > until || !each(row)) return false;
      }
      return true;
    } catch {
      return false;
    }
  };
  let last = 0;
  const forward = (row: Row) => {
    last = row._row;
    take(row);
    return true;
  };
  if (read(select, forward)) return true;
  // From the end back to the damage, then one by one what is between two damaged pages.
  let first = last;
  read(`${select} ORDER BY rowid DESC`, (row) => {
    if (row._row <= last) return false;
    first = row._row;
    take(row);
    return true;
  });
  for (let id = last + 1; id < first && Date.now() <= until; id++) {
    read(`${select} WHERE rowid = ${id}`, (row) => {
      take(row);
      return true;
    });
  }
  return false;
}

/** Copies what can be read of your choices from a damaged cache into a new one at the same schema version. */
export function copyChoices(old: DatabaseSync, db: DatabaseSync): { kept: boolean; lost: string[] } {
  const until = Date.now() + RESCUE_MS;
  let kept = false;
  const copy = (table: string): boolean => {
    let complete = false;
    try {
      const there = new Set(columnsOf(old, table).map((c) => c.name));
      const columns = columnsOf(db, table).filter((c) => there.has(c.name));
      const names = columns.map((c) => `"${c.name}"`).join(', ');
      const insert = db.prepare(`INSERT INTO "${table}" (${names}) VALUES (${columns.map(() => '?').join(', ')})`);
      let skipped = false;
      const read = readRows(old, table, names, until, (row) => {
        try {
          if (!columns.every((c) => fits(c, row[c.name]))) throw new Error('damaged row');
          insert.run(...columns.map((c) => row[c.name] as SQLInputValue));
          kept = true;
        } catch {
          skipped = true;
        }
      });
      complete = read && !skipped;
    } catch {
      // The table itself is gone from the old file.
    }
    return complete;
  };
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?");
  const lost: string[] = [];
  db.exec('BEGIN');
  for (const [label, tables] of Object.entries(RESCUED)) {
    // An older schema has no tables for what came later: nothing to lose.
    const failed = tables.filter((table) => exists.get(table) && !copy(table));
    if (failed.length) lost.push(label);
    // Half of them could share a line of What to sync that you turned off, so sync goes off instead.
    if (failed.includes('sync_settings')) db.exec('DELETE FROM sync_settings');
  }
  // What sync last saw here. With it, sync takes something that didn't come over for deleted and deletes it on your
  // other computers; without it, sync brings it back.
  if (lost.length === 0 && exists.get('sync_base') && !copy('sync_base')) db.exec('DELETE FROM sync_base');
  db.exec('COMMIT');
  return { kept, lost };
}

const STARTS_BY_ITSELF = ['schedules', 'triggers', 'companions'];

/** Pauses what starts by itself when a switch or rule that kept it from starting may be lost. Returns whether it did. */
export function pauseAfterLoss(db: DatabaseSync, lost: readonly string[]): boolean {
  if (!lost.some((label) => STARTS_BY_ITSELF.includes(label))) return false;
  const reason = 'Not all of your settings came back from a damaged cache';
  db.prepare('UPDATE triggers SET paused = 1, paused_reason = ?, paused_at = ? WHERE paused = 0').run(reason, Date.now());
  db.prepare('UPDATE schedules SET paused = 1, paused_reason = ? WHERE paused = 0').run(reason);
  db.prepare('UPDATE companions SET paused = 1 WHERE paused = 0').run();
  return true;
}
