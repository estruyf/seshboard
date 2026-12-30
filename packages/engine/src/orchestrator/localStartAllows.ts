import type { DatabaseSync } from 'node:sqlite';

/**
 * Always allow on an agent's start_session card for this computer (`start_allows`): a session of the project starts
 * others on that profile without a card. The project's settings list them, to take each back. A table of its own and not
 * a project default: those go along with device sync, a settings import and Save as project default, and this is only
 * yours to give, on a card here. Removing the profile clears its rows too (`ProfileStore.removeWithin`).
 */
export class LocalStartAllows {
  private readonly statements;

  constructor(db: DatabaseSync, private readonly now: () => number = Date.now) {
    this.statements = {
      list: db.prepare('SELECT profile_id FROM start_allows WHERE project_root = ? ORDER BY allowed_at, profile_id'),
      has: db.prepare('SELECT 1 FROM start_allows WHERE project_root = ? AND profile_id = ?'),
      add: db.prepare('INSERT OR IGNORE INTO start_allows (project_root, profile_id, allowed_at) VALUES (?, ?, ?)'),
      remove: db.prepare('DELETE FROM start_allows WHERE project_root = ? AND profile_id = ?'),
      forgetProject: db.prepare('DELETE FROM start_allows WHERE project_root = ?'),
    };
  }

  /** The profiles sessions in this project start on without a card, by id. */
  list(root: string): string[] {
    return (this.statements.list.all(root) as Array<{ profile_id: string }>).map((row) => row.profile_id);
  }

  has(root: string, profileId: string): boolean {
    return this.statements.has.get(root, profileId) !== undefined;
  }

  add(root: string, profileId: string): void {
    this.statements.add.run(root, profileId, this.now());
  }

  /** Taken back: the next start asks again. */
  remove(root: string, profileId: string): void {
    this.statements.remove.run(root, profileId);
  }

  /** The project was removed: adding the folder again asks again. */
  forgetProject(root: string): void {
    this.statements.forgetProject.run(root);
  }
}
