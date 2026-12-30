import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { AutomationSwitch } from '@seshboard/protocol';
import { AgentAccess } from '../remote/agentAccess.ts';
import { AutomationSettingsStore } from '../triggers/automationSettings.ts';
import { CleanupStore } from '../worktreeCleanup/cleanupStore.ts';
import { createAppStateStore } from './appState.ts';

/**
 * The tables a damaged cache's rows are copied from: your choices and what nothing else has, by the name the notice
 * uses for them. A new table goes here, or in the list of tables that are read again in `rescue.test.ts`. When a missing
 * row in it means "allowed" or "on", `turnOffAfterLoss` needs to know it too. `sync_base` is apart (`copyChoices`).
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

/** How long looking for readable rows behind damage may take in all: the window waits for it. What isn't damaged is always read to its end. */
const SEARCH_MS = 10_000;

/** SQLite's own verdict that the file is damaged or not a database (SQLITE_CORRUPT, SQLITE_NOTADB), as opposed to busy, read-only or a failed migration. */
export function isCorruptionError(error: unknown): boolean {
  const { errcode, message } = (error ?? {}) as { errcode?: unknown; message?: unknown };
  // Extended result codes keep the primary code in the low byte.
  if (typeof errcode === 'number' && ((errcode & 0xff) === 11 || (errcode & 0xff) === 26)) return true;
  return typeof message === 'string' && /file is not a database|database disk image is malformed/i.test(message);
}

/**
 * Whether trying again would fail the same way: damage, or rows the schema or a migration refuses (SQLITE_ERROR,
 * SQLITE_CONSTRAINT, SQLITE_MISMATCH). Anything else (a full disk, a file in use) may pass, so it must not cost a row.
 */
export function failsForGood(error: unknown): boolean {
  return isCorruptionError(error) || [1, 19, 20].includes(Number((error as { errcode?: unknown } | null)?.errcode) & 0xff);
}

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
 * Throws a corruption error when a table of your choices is damaged, its indexes and long values too. Opening the cache
 * reads none of them, so without this it only shows when something asks for them. Not the rebuilt tables, which are the
 * big ones: damage there stops the start at most once (`CacheDatabase.startFailed`).
 */
export function checkChoices(db: DatabaseSync): void {
  for (const table of Object.values(RESCUED).flat()) {
    const { quick_check: found } = db.prepare(`PRAGMA quick_check("${table}")`).get() as { quick_check: string };
    if (found !== 'ok') throw new Error(`database disk image is malformed: ${table}: ${found}`);
  }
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

/** Hands each row of a table that can be read to `take`, around the damage. False when some couldn't be. `timeLeft`: whether it may still look behind damage. */
function readRows(old: DatabaseSync, table: string, columns: string, timeLeft: () => boolean, take: (row: Row) => void): boolean {
  const from = old.prepare(`SELECT rowid AS _row, ${columns} FROM "${table}" NOT INDEXED WHERE rowid >= ? ORDER BY rowid`);
  const attempt = (read: () => void): boolean => {
    try {
      read();
      return true;
    } catch (error) {
      if (!failsForGood(error)) throw error;
      return false;
    }
  };
  let next = 0;
  const readOn = () => {
    for (const row of from.iterate(next) as Iterable<Row>) {
      // Damaged links between pages can lead back to one that was read.
      if (row._row < next) throw new Error('database disk image is malformed');
      next = row._row + 1;
      take(row);
    }
  };
  if (attempt(readOn)) return true;
  do {
    // The next row id SQLite can read from: one by one, then in steps that grow with the damage, as ids can have gaps
    // of millions; then back to the first one that works, so no step jumps over rows.
    let bad = next;
    let good = next + 1;
    for (let tries = 1, step = 1; !attempt(() => void from.get(good)); tries++) {
      if (tries % 100 === 0) step *= 2;
      bad = good;
      good += step;
      if (!Number.isSafeInteger(good) || !timeLeft()) return false;
    }
    while (good - bad > 1) {
      const middle = Math.floor((good + bad) / 2);
      if (attempt(() => void from.get(middle))) good = middle;
      else bad = middle;
    }
    next = good;
  } while (!attempt(readOn));
  return false;
}

/** What came over: whether any row did, the labels of `RESCUED` that aren't complete, and the tables that aren't. */
export interface Copied {
  kept: boolean;
  lost: string[];
  tables: string[];
}

/** Copies what can be read of your choices from a damaged cache into a new one at the same schema version. */
export function copyChoices(old: DatabaseSync, db: DatabaseSync): Copied {
  const until = Date.now() + SEARCH_MS;
  let kept = false;
  const copy = (table: string): boolean => {
    let skipped = false;
    try {
      const there = new Set(columnsOf(old, table).map((c) => c.name));
      const columns = columnsOf(db, table).filter((c) => there.has(c.name));
      const names = columns.map((c) => `"${c.name}"`).join(', ');
      const insert = db.prepare(`INSERT INTO "${table}" (${names}) VALUES (${columns.map(() => '?').join(', ')})`);
      const read = readRows(old, table, names, () => Date.now() <= until, (row) => {
        if (!columns.every((c) => fits(c, row[c.name]))) {
          skipped = true;
          return;
        }
        try {
          insert.run(...columns.map((c) => row[c.name] as SQLInputValue));
          kept = true;
        } catch (error) {
          if (!failsForGood(error)) throw error;
          skipped = true;
        }
      });
      return read && !skipped;
    } catch (error) {
      if (!failsForGood(error)) throw error;
      // The table itself is gone from the old file.
      return false;
    }
  };
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?");
  const lost: string[] = [];
  const tables: string[] = [];
  db.exec('BEGIN');
  for (const [label, names] of Object.entries(RESCUED)) {
    // An older schema has no tables for what came later: nothing to lose.
    const failed = names.filter((table) => exists.get(table) && !copy(table));
    if (failed.length) lost.push(label);
    tables.push(...failed);
  }
  // What sync last saw here. With it, sync takes something that didn't come over for deleted and deletes it on your
  // other computers; without it, sync brings it back.
  if (lost.length === 0 && exists.get('sync_base') && !copy('sync_base')) db.exec('DELETE FROM sync_base');
  db.exec('COMMIT');
  return { kept, lost, tables };
}

/** Losing some of these changes nothing about what may run. */
const HARMLESS = ['saved prompts', 'browser tabs, bookmarks and history', 'activity history'];

/**
 * Ends each choice that may be lost on its strict side, where a missing row means "allowed" or "on": a switch you
 * turned off, a limit, a pin that keeps a worktree, a trust question you never answered. Returns what it turned off, in
 * the words of the notice.
 */
export function turnOffAfterLoss(db: DatabaseSync, { kept, lost, tables }: Copied): string[] {
  // With nothing kept, nothing is there to run either.
  if (!kept || lost.every((label) => HARMLESS.includes(label))) return [];
  const off: string[] = [];
  const some = (sql: string) => db.prepare(`SELECT 1 FROM ${sql} LIMIT 1`).get() !== undefined;
  const synced = tables.includes('sync_settings') || some("sync_settings WHERE key = 'backend'");
  // A project kept on this computer, or a line of What to sync you turned off, would be sent.
  if (synced && (tables.includes('sync_settings') || tables.includes('sync_projects'))) {
    db.exec('DELETE FROM sync_settings');
    off.push('sync');
  }
  // The switches over all of them, not a pause on each: they also hold what sync brings back.
  const automation = new AutomationSettingsStore(db);
  const stays = ({ on, offUntil }: AutomationSwitch) => !on && offUntil === null;
  if ((synced || some('triggers')) && !stays(automation.globalSwitch())) {
    automation.setGlobalSwitch(false);
    off.push('triggers');
  }
  if ((synced || some('schedules')) && !stays(automation.schedulesSwitch())) {
    automation.setSchedulesSwitch(false);
    off.push('schedules');
  }
  // Without a row, a companion works in all of your projects.
  if (tables.includes('companion_projects')) db.exec('UPDATE companions SET no_projects = 1 WHERE id NOT IN (SELECT companion_id FROM companion_projects)');
  if (db.prepare('UPDATE companions SET paused = 1 WHERE paused = 0').run().changes) off.push('companions');
  const cleanup = new CleanupStore(db);
  if (cleanup.settings().enabled) {
    cleanup.save({ enabled: false });
    off.push('worktree clean-up');
  }
  if (tables.includes('agent_access')) {
    const access = new AgentAccess(db);
    const peers = db.prepare(`SELECT 'in' AS direction, id FROM remote_devices WHERE kind = 'computer' UNION ALL SELECT 'out', id FROM remote_computers
      EXCEPT SELECT direction, peer_id FROM agent_access`).all() as Array<{ direction: 'in' | 'out'; id: string }>;
    for (const { direction, id } of peers) access.set(direction, id, { level: 'off', projects: [], modeCap: 'default' });
    if (peers.length) off.push('agents across computers');
  }
  const appState = createAppStateStore(db);
  if (tables.includes('app_state') && appState.get('clone.untrusted') === null) {
    // Which clones still wait for the trust question isn't known any more: each project is asked about once more, and one
    // without hooks, MCP servers or settings of its own never is (`CloneService.trustNeeded`).
    appState.set('clone.untrusted', (db.prepare('SELECT root FROM project_settings').all() as Array<{ root: string }>).map((row) => row.root));
  }
  return off;
}
