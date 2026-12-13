import type { DatabaseSync } from 'node:sqlite';

/**
 * Every table that keys something by a session id, other than the ones whose store moves them itself (pipeline runs,
 * agent links, session settings, flags). When a session goes on under another id (/clear), what each of these holds for
 * the old id is the new one's now: an orchestrator that is none, a companion chat that is gone, a worker that reports
 * to nobody are all the same bug as sending to the old id.
 */
const SESSION_COLUMNS: ReadonlyArray<readonly [table: string, column: string]> = [
  ['orchestrators', 'session_id'],
  ['orchestrator_workers', 'orchestrator_id'],
  ['orchestrator_workers', 'session_id'],
  ['companions', 'session_id'],
  ['companion_sessions', 'session_id'],
  ['companion_asks', 'companion_session_id'],
  ['companion_asks', 'from_session_id'],
  ['companion_relays', 'chat_session_id'],
  ['companion_relays', 'session_id'],
  ['trigger_sessions', 'session_id'],
  ['session_prs', 'session_id'],
  ['session_github', 'session_id'],
  ['remote_session_origins', 'session_id'],
  ['remote_started_sessions', 'session_id'],
  // A pinned browser tab's owner is a session id (or the shared owner, which no session has).
  ['browser_tabs', 'owner'],
];

/** Moves what those tables hold for `from` to `to`. The caller wraps it in the move's transaction and refreshes what it cached. */
export function moveSessionRows(db: DatabaseSync, from: string, to: string): void {
  for (const [table, column] of SESSION_COLUMNS) db.prepare(`UPDATE OR REPLACE ${table} SET ${column} = ? WHERE ${column} = ?`).run(to, from);
}
