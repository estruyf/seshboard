import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { changesWhatRuns, type AutomationSwitch } from '@seshboard/protocol';
import { AgentAccess } from '../remote/agentAccess.ts';
import { AutomationSettingsStore } from '../triggers/automationSettings.ts';
import { ASK_TRUST_KEY } from '../projects/cloneService.ts';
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
    'session_flags', 'owned_sessions', 'continued_sessions', 'session_settings', 'session_folders', 'access_folders', 'session_parents', 'session_github', 'orchestrators', 'orchestrator_workers', 'agent_links',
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
    'companion_event_fires', 'companion_looks', 'companion_asks', 'companion_relays', 'companion_seen', 'companion_later', 'companion_follows', 'personas', 'canvas_send_allows', 'canvas_companions',
  ],
  'paired devices and computers': [
    'remote_devices', 'remote_computers', 'agent_access', 'start_allows', 'remote_start_allows', 'remote_relay_allows', 'remote_started_sessions', 'remote_session_origins', 'remote_session_assignees', 'agent_outbox',
  ],
  sync: ['sync_settings', 'sync_projects', 'sync_activity'],
  'worktree clean-up': ['worktree_cleanup_settings', 'worktree_cleanup_runs'],
  'browser tabs, bookmarks and history': ['browser_profiles', 'browser_tabs', 'browser_favorites', 'browser_bookmarks', 'browser_history', 'browser_visit_icons', 'browser_visits'],
  'activity history': ['activity_summaries', 'catchup_turns', 'attention_waits', 'attention_check_ins', 'auto_routing', 'catchup_usage', 'side_question_usage', 'plan_usage'],
};

/** How long looking for readable rows behind damage may take in all: the window waits for it. What isn't damaged is always read to its end. */
const SEARCH_MS = 10_000;

/** What the disk says about a page it can't read: SQLITE_IOERR_READ, _SHORT_READ, _DATA and _CORRUPTFS. */
const UNREADABLE = [266, 522, 8202, 8458];

/** The file is damaged, can't be read from the disk or is not a database (SQLITE_CORRUPT, SQLITE_NOTADB), as opposed to busy, read-only or a failed migration. */
export function isCorruptionError(error: unknown): boolean {
  const { errcode, message } = (error ?? {}) as { errcode?: unknown; message?: unknown };
  // Extended result codes keep the primary code in the low byte.
  if (typeof errcode === 'number' && ((errcode & 0xff) === 11 || (errcode & 0xff) === 26 || UNREADABLE.includes(errcode))) return true;
  return typeof message === 'string' && /file is not a database|database disk image is malformed/i.test(message);
}

/**
 * Whether trying again would fail the same way: damage, a number Node can't hold, or rows the schema or a migration
 * refuses (SQLITE_ERROR, SQLITE_CONSTRAINT, SQLITE_MISMATCH). Anything else doesn't cost a row at once: it never does
 * when it is known to pass (`mayPass`), and only on the last try when it isn't (`RESCUE_TRIES`).
 */
export function failsForGood(error: unknown): boolean {
  const { errcode, code } = (error ?? {}) as { errcode?: unknown; code?: unknown };
  return isCorruptionError(error) || code === 'ERR_OUT_OF_RANGE' || [1, 19, 20].includes(Number(errcode) & 0xff);
}

/**
 * Whether the cause goes away without anything being wrong with the file: a full disk, a file in use or one that can't be
 * opened now (SQLITE_BUSY, _LOCKED, _FULL and _CANTOPEN, and what the file system says). Nothing is given up for these,
 * however many starts it takes.
 */
export function mayPass(error: unknown): boolean {
  const { errcode, code } = (error ?? {}) as { errcode?: unknown; code?: unknown };
  return [5, 6, 13, 14].includes(Number(errcode) & 0xff) || ['ENOSPC', 'EBUSY', 'EPERM', 'EACCES'].includes(String(code));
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
 * big ones: damage there shows when it is hit (`CacheDatabase.onDamaged`).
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

/** Hands each row of a table that can be read to `take`, around the damage. False when some couldn't be. `timeLeft`: whether it may still look behind damage; `skips`: whether an error costs a row, or ends the rescue. */
function readRows(old: DatabaseSync, table: string, columns: string, timeLeft: () => boolean, skips: (error: unknown) => boolean, take: (row: Row) => void): boolean {
  const from = old.prepare(`SELECT rowid AS _row, ${columns} FROM "${table}" NOT INDEXED WHERE rowid >= ? ORDER BY rowid`);
  const attempt = (read: () => void): boolean => {
    try {
      read();
      return true;
    } catch (error) {
      if (!skips(error)) throw error;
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

/** Copies what can be read of your choices from a damaged cache into a new one at the same schema version. `lastTry`: an error nobody knows costs its row too. */
export function copyChoices(old: DatabaseSync, db: DatabaseSync, lastTry = false): Copied {
  const skips = (error: unknown) => failsForGood(error) || (lastTry && !mayPass(error));
  const until = Date.now() + SEARCH_MS;
  let kept = false;
  const copy = (table: string): boolean => {
    let skipped = false;
    try {
      const there = new Set(columnsOf(old, table).map((c) => c.name));
      const columns = columnsOf(db, table).filter((c) => there.has(c.name));
      const names = columns.map((c) => `"${c.name}"`).join(', ');
      const insert = db.prepare(`INSERT INTO "${table}" (${names}) VALUES (${columns.map(() => '?').join(', ')})`);
      const read = readRows(old, table, names, () => Date.now() <= until, skips, (row) => {
        if (!columns.every((c) => fits(c, row[c.name]))) {
          skipped = true;
          return;
        }
        try {
          insert.run(...columns.map((c) => row[c.name] as SQLInputValue));
          kept = true;
        } catch (error) {
          if (!skips(error)) throw error;
          skipped = true;
        }
      });
      return read && !skipped;
    } catch (error) {
      if (!skips(error)) throw error;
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

/**
 * Ends each choice that may be lost on its strict side, where a missing row means "allowed" or "on": a switch you
 * turned off, a limit, a trust question you never answered. Returns what it turned off, in the words of the notice.
 * Removing sessions and worktrees isn't turned off here but held (`holdsDeletion`): sync would turn it on again.
 */
export function turnOffAfterLoss(db: DatabaseSync, { kept, lost, tables }: Copied): string[] {
  // Which clones still wait for the trust question isn't known any more, so every folder is asked about once.
  if (!kept || tables.includes('app_state')) createAppStateStore(db).set(ASK_TRUST_KEY, []);
  // With nothing kept, nothing is there to run either.
  if (!kept || !changesWhatRuns(lost)) return [];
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
  if (tables.includes('agent_access')) {
    const access = new AgentAccess(db);
    const peers = db.prepare(`SELECT 'in' AS direction, id FROM remote_devices WHERE kind = 'computer' UNION ALL SELECT 'out', id FROM remote_computers
      EXCEPT SELECT direction, peer_id FROM agent_access`).all() as Array<{ direction: 'in' | 'out'; id: string }>;
    for (const { direction, id } of peers) access.set(direction, id, { level: 'off', projects: [], modeCap: 'default' });
    if (peers.length) off.push('agents across computers');
  }
  return off;
}
