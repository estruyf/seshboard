import type { DatabaseSync, StatementSync } from 'node:sqlite';

/** A project here whose sessions agents start on a paired computer without a card. */
export interface StartAllow {
  /** The project's folder here. */
  root: string;
  /** Its name when you allowed it, for Settings › Remote. */
  name: string;
}

/**
 * Always allow on an agent's start_session card for another computer (`remote_start_allows`): per paired computer and
 * project here, the start goes without asking. Settings › Remote lists them under the computer, to take each back.
 */
export class StartAllows {
  private readonly statements: Record<'list' | 'has' | 'add' | 'remove' | 'forget', StatementSync>;

  constructor(db: DatabaseSync, private readonly now: () => number = Date.now) {
    this.statements = {
      list: db.prepare('SELECT project_root, project_name FROM remote_start_allows WHERE computer_id = ? ORDER BY project_name COLLATE NOCASE'),
      has: db.prepare('SELECT 1 FROM remote_start_allows WHERE computer_id = ? AND project_root = ?'),
      add: db.prepare('INSERT OR REPLACE INTO remote_start_allows (computer_id, project_root, project_name, allowed_at) VALUES (?, ?, ?, ?)'),
      remove: db.prepare('DELETE FROM remote_start_allows WHERE computer_id = ? AND project_root = ?'),
      forget: db.prepare('DELETE FROM remote_start_allows WHERE computer_id = ?'),
    };
  }

  list(computerId: string): StartAllow[] {
    return (this.statements.list.all(computerId) as Array<{ project_root: string; project_name: string }>).map((row) => ({ root: row.project_root, name: row.project_name }));
  }

  has(computerId: string, root: string): boolean {
    return this.statements.has.get(computerId, root) !== undefined;
  }

  add(computerId: string, root: string, name: string): void {
    this.statements.add.run(computerId, root, name, this.now());
  }

  /** True when there was one to take back. */
  remove(computerId: string, root: string): boolean {
    return Number(this.statements.remove.run(computerId, root).changes) > 0;
  }

  /** The computer was forgotten: a new pairing asks again. */
  forget(computerId: string): void {
    this.statements.forget.run(computerId);
  }
}
