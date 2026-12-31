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
  ['companion_questions', 'job'],
  ['companion_asks', 'companion_session_id'],
  ['companion_asks', 'from_session_id'],
  ['companion_relays', 'chat_session_id'],
  ['companion_relays', 'session_id'],
  ['trigger_sessions', 'session_id'],
  ['session_prs', 'session_id'],
  ['session_github', 'session_id'],
  ['remote_session_origins', 'session_id'],
  ['remote_session_assignees', 'session_id'],
  ['remote_started_sessions', 'session_id'],
  ['limit_resumes', 'session_id'],
  // A pinned browser tab's owner is a session id (or the shared owner, which no session has).
  ['browser_tabs', 'owner'],
  // A folder added in the Access panel belongs to a session id, or to a project's root (which no session has as its id).
  ['access_folders', 'owner'],
  // A canvas may message the session without asking; a companion's id, in the same column, is no session's.
  ['canvas_send_allows', 'target_id'],
];

/**
 * Moves what those tables hold for `from` to `to`, and the sender of the agent messages waiting for a computer that is
 * away (`agent_outbox`). The caller wraps it in the move's transaction and refreshes what it cached. A column the new id
 * already has rows in is left alone, never overwritten: the `table.column` names it skipped.
 */
export function moveSessionRows(db: DatabaseSync, from: string, to: string): string[] {
  const skipped: string[] = [];
  if (from === to) return skipped;
  for (const [table, column] of SESSION_COLUMNS) {
    if (db.prepare(`SELECT 1 FROM ${table} WHERE ${column} = ? LIMIT 1`).get(to)) skipped.push(`${table}.${column}`);
    else db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`).run(to, from);
  }
  db.prepare("UPDATE agent_outbox SET params_json = json_set(params_json, '$.agent.sessionId', ?) WHERE json_extract(params_json, '$.agent.sessionId') = ?").run(to, from);
  return skipped;
}

/**
 * Which session each one that /clear left went on as, for the engine's lifetime: a computer that links the old id (its
 * `agent_links` row there was never told) still sends to it, and A to B to C is followed to C.
 */
export class ContinuedSessions {
  private readonly next = new Map<string, string>();

  set(from: string, to: string): void {
    if (from !== to && this.resolve(to) !== from) this.next.set(from, to);
  }

  /** The session an id went on as, the last of a chain; the id itself when it didn't. */
  resolve(id: string): string {
    let current = id;
    // A chain never loops (`set` refuses it); the bound is for a map that was filled some other way.
    for (let step = 0; step < 1_000 && this.next.has(current); step++) current = this.next.get(current)!;
    return current;
  }

  /** The ids a session had before, over every /clear. */
  before(id: string): string[] {
    return [...this.next.keys()].filter((from) => from !== id && this.resolve(from) === id);
  }
}
