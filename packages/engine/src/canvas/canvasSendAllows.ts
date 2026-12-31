import type { DatabaseSync } from 'node:sqlite';

/** What one Always allow covers: this canvas, with this exact code, and this target by its real id. */
export interface CanvasSendScope {
  /** What the canvas is trusted under: its project's folder, or `~mine`. */
  trustRoot: string;
  canvasId: string;
  kind: 'companion' | 'session';
  targetId: string;
  /** Its scripts' hash (`canvasCodeHash`). */
  code: string;
}

/** An allow as the canvas's settings list it. */
export interface CanvasSendAllowed {
  kind: 'companion' | 'session';
  targetId: string;
  /** Its name when you allowed it. */
  name: string;
  code: string;
  allowedAt: number;
}

/**
 * Always allow on a canvas's question to message a companion or session (`canvas_send_allows`), and the companions you
 * picked for a project's canvas (`canvas_companions`). Yours to give on the question and in the canvas's settings, on
 * this computer only: never from a file in the project, a tool or device sync. One allow for each canvas and target: it
 * is for the code you allowed, so a canvas whose code changes asks again, as trust does.
 */
export class CanvasSendAllows {
  private readonly statements;

  constructor(db: DatabaseSync, private readonly now: () => number = Date.now) {
    this.statements = {
      has: db.prepare('SELECT 1 FROM canvas_send_allows WHERE trust_root = ? AND canvas_id = ? AND target_kind = ? AND target_id = ? AND code_hash = ?'),
      add: db.prepare('INSERT OR REPLACE INTO canvas_send_allows (trust_root, canvas_id, target_kind, target_id, target_name, code_hash, device_id, allowed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
      list: db.prepare('SELECT target_kind, target_id, target_name, code_hash, allowed_at FROM canvas_send_allows WHERE trust_root = ? AND canvas_id = ? ORDER BY allowed_at, target_id'),
      remove: db.prepare('DELETE FROM canvas_send_allows WHERE trust_root = ? AND canvas_id = ? AND target_kind = ? AND target_id = ?'),
      forgetTarget: db.prepare('DELETE FROM canvas_send_allows WHERE target_kind = ? AND target_id = ?'),
      forgetDevice: db.prepare('DELETE FROM canvas_send_allows WHERE device_id = ?'),
      forgetRoot: db.prepare('DELETE FROM canvas_send_allows WHERE trust_root = ?'),
      picked: db.prepare('SELECT companions_json FROM canvas_companions WHERE project_root = ? AND canvas_id = ?'),
      pick: db.prepare('INSERT OR REPLACE INTO canvas_companions (project_root, canvas_id, companions_json) VALUES (?, ?, ?)'),
      unpick: db.prepare('DELETE FROM canvas_companions WHERE project_root = ? AND canvas_id = ?'),
      forgetPicks: db.prepare('DELETE FROM canvas_companions WHERE project_root = ?'),
    };
  }

  has(scope: CanvasSendScope): boolean {
    return this.statements.has.get(scope.trustRoot, scope.canvasId, scope.kind, scope.targetId, scope.code) !== undefined;
  }

  add(scope: CanvasSendScope, given: { name: string; deviceId: string | null }): void {
    this.statements.add.run(scope.trustRoot, scope.canvasId, scope.kind, scope.targetId, given.name, scope.code, given.deviceId, this.now());
  }

  list(trustRoot: string, canvasId: string): CanvasSendAllowed[] {
    const rows = this.statements.list.all(trustRoot, canvasId) as Array<{ target_kind: 'companion' | 'session'; target_id: string; target_name: string; code_hash: string; allowed_at: number }>;
    return rows.map((r) => ({ kind: r.target_kind, targetId: r.target_id, name: r.target_name, code: r.code_hash, allowedAt: r.allowed_at }));
  }

  /** Taken back: the next message asks again. */
  remove(trustRoot: string, canvasId: string, kind: 'companion' | 'session', targetId: string): void {
    this.statements.remove.run(trustRoot, canvasId, kind, targetId);
  }

  /** The companion or session was deleted. */
  forgetTarget(kind: 'companion' | 'session', targetId: string): void {
    this.statements.forgetTarget.run(kind, targetId);
  }

  /** A phone was revoked: what was allowed on it goes too. */
  forgetDevice(deviceId: string): void {
    this.statements.forgetDevice.run(deviceId);
  }

  /** The project was removed: adding the folder again asks again. */
  forgetProject(root: string): void {
    this.statements.forgetRoot.run(root);
    this.statements.forgetPicks.run(root);
  }

  /** The companions you picked for a project's canvas, by id; null when you didn't, and it has the ones that work in its project. */
  picked(projectRoot: string, canvasId: string): string[] | null {
    const row = this.statements.picked.get(projectRoot, canvasId) as { companions_json: string } | undefined;
    if (!row) return null;
    try {
      const ids = JSON.parse(row.companions_json) as unknown;
      return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
    } catch {
      return [];
    }
  }

  pick(projectRoot: string, canvasId: string, companions: readonly string[] | null): void {
    if (companions === null) this.statements.unpick.run(projectRoot, canvasId);
    else this.statements.pick.run(projectRoot, canvasId, JSON.stringify(companions));
  }
}
