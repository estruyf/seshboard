import type { DatabaseSync, StatementSync } from 'node:sqlite';

/** A project here whose sessions agents start on a paired computer without a card. */
export interface StartAllow {
  /** The project's folder here. */
  root: string;
  /** Its name there when you allowed it, as the card showed it, for Settings › Remote. */
  name: string;
}

/**
 * Always allow on an agent's start_session card for another computer (`remote_start_allows`): per paired computer and
 * project here, the start goes without asking, while that project here still matches the same project there (its id
 * there, `projectId`). Settings › Remote lists them under the computer, to take each back. The same rule, in a table of
 * its own (`remote_relay_allows`), covers passing on your approvals to the sessions agents started there.
 */
export class StartAllows {
  private readonly statements: Record<'list' | 'has' | 'add' | 'remove' | 'forget' | 'forgetRoot', StatementSync>;

  constructor(db: DatabaseSync, private readonly now: () => number = Date.now, table: 'remote_start_allows' | 'remote_relay_allows' = 'remote_start_allows') {
    this.statements = {
      list: db.prepare(`SELECT project_root, project_name FROM ${table} WHERE computer_id = ? ORDER BY project_name COLLATE NOCASE, project_root`),
      has: db.prepare(`SELECT 1 FROM ${table} WHERE computer_id = ? AND project_root = ? AND remote_project_id = ?`),
      add: db.prepare(`INSERT OR REPLACE INTO ${table} (computer_id, project_root, remote_project_id, project_name, allowed_at) VALUES (?, ?, ?, ?, ?)`),
      remove: db.prepare(`DELETE FROM ${table} WHERE computer_id = ? AND project_root = ?`),
      forget: db.prepare(`DELETE FROM ${table} WHERE computer_id = ?`),
      forgetRoot: db.prepare(`DELETE FROM ${table} WHERE project_root = ?`),
    };
  }

  list(computerId: string): StartAllow[] {
    return (this.statements.list.all(computerId) as Array<{ project_root: string; project_name: string }>).map((row) => ({ root: row.project_root, name: row.project_name }));
  }

  /** True only when the project here still matches the project there that you allowed (`projectId`, its id there). */
  has(computerId: string, root: string, projectId: string): boolean {
    return this.statements.has.get(computerId, root, projectId) !== undefined;
  }

  add(computerId: string, root: string, projectId: string, name: string): void {
    this.statements.add.run(computerId, root, projectId, name, this.now());
  }

  /** True when there was one to take back. */
  remove(computerId: string, root: string): boolean {
    return Number(this.statements.remove.run(computerId, root).changes) > 0;
  }

  /** The computer was forgotten or replaced: its allows go with it. Pairing the same computer (its key) again keeps them. */
  forget(computerId: string): void {
    this.statements.forget.run(computerId);
  }

  /** The project was removed here: no computer keeps an allow for its folder. True when there was one. */
  forgetRoot(root: string): boolean {
    return Number(this.statements.forgetRoot.run(root).changes) > 0;
  }
}
