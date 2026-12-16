import type { DatabaseSync } from 'node:sqlite';

/**
 * The folder a session moved to (its own was removed, or its agent moved it with switch_folder), kept in
 * `session_folders`. Claude Code records the folder a session started in once, so without this a session would go back
 * to the old folder each time it starts again. Nothing else has it: a cache rebuild keeps it.
 */
export class SessionFolders {
  private readonly rows = new Map<string, string>();
  private readonly statements;

  constructor(db: DatabaseSync) {
    this.statements = {
      upsert: db.prepare('INSERT INTO session_folders (session_id, cwd, moved_from, moved_at) VALUES (?, ?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET cwd = excluded.cwd, moved_from = excluded.moved_from, moved_at = excluded.moved_at'),
      forget: db.prepare('DELETE FROM session_folders WHERE session_id = ?'),
    };
    for (const row of db.prepare('SELECT session_id, cwd FROM session_folders').all() as Array<{ session_id: string; cwd: string }>) this.rows.set(row.session_id, row.cwd);
  }

  /** Where the session moved to, if it did. */
  get(sessionId: string): string | undefined {
    return this.rows.get(sessionId);
  }

  set(sessionId: string, cwd: string, from: string, at = Date.now()): void {
    this.rows.set(sessionId, cwd);
    this.statements.upsert.run(sessionId, cwd, from, at);
  }

  /** The session went to the Trash. */
  forget(sessionId: string): void {
    if (this.rows.delete(sessionId)) this.statements.forget.run(sessionId);
  }
}
