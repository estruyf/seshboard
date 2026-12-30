import type { DatabaseSync } from 'node:sqlite';

export type FolderScope = 'session' | 'project';

/**
 * The folders you added in the Access panel (`access_folders`): for one session, by its id, or for every session of a
 * project, by its root. Kept here and not in Claude Code's settings files, which are yours; each process gets them from
 * its host (`SessionHost.sendFolders`).
 */
export class AddedFolders {
  private readonly statements;

  constructor(db: DatabaseSync) {
    this.statements = {
      list: db.prepare('SELECT path FROM access_folders WHERE scope = ? AND owner = ? ORDER BY added_at, path'),
      add: db.prepare('INSERT OR IGNORE INTO access_folders (scope, owner, path, added_at) VALUES (?, ?, ?, ?)'),
      remove: db.prepare('DELETE FROM access_folders WHERE scope = ? AND owner = ? AND path = ?'),
      forget: db.prepare('DELETE FROM access_folders WHERE scope = ? AND owner = ?'),
    };
  }

  list(scope: FolderScope, owner: string): string[] {
    return (this.statements.list.all(scope, owner) as Array<{ path: string }>).map((row) => row.path);
  }

  /** True when it wasn't there yet. */
  add(scope: FolderScope, owner: string, path: string, at = Date.now()): boolean {
    return Number(this.statements.add.run(scope, owner, path, at).changes) > 0;
  }

  /** True when it was there. */
  remove(scope: FolderScope, owner: string, path: string): boolean {
    return Number(this.statements.remove.run(scope, owner, path).changes) > 0;
  }

  /** The session went to the Trash, or the project was removed. */
  forget(scope: FolderScope, owner: string): void {
    this.statements.forget.run(scope, owner);
  }
}
