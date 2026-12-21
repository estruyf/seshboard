import type { DatabaseSync } from 'node:sqlite';
import { WorktreeCleanupRun, WorktreeCleanupSettings, type WorktreeCleanupChange, type WorktreeCleanupHow } from '@seshboard/protocol';

/** Runs kept in the history. */
export const CLEANUP_HISTORY = 30;
/** Skipped worktrees a run keeps: enough for every project, without a row of megabytes. */
const SKIPPED_KEPT = 500;

const SETTINGS = 'settings';
const CHECKED = 'checkedAt';
const SKIPPED = 'skippedAt';

/**
 * The clean-up's settings, the moment its runs were dealt with up to, and its history (`worktree_cleanup_settings` and
 * `worktree_cleanup_runs`). Your choices, and what nothing else has: kept through a cache rebuild.
 */
export class CleanupStore {
  private readonly statements;

  constructor(
    db: DatabaseSync,
    private readonly now: () => number = Date.now,
  ) {
    this.statements = {
      get: db.prepare('SELECT value FROM worktree_cleanup_settings WHERE key = ?'),
      set: db.prepare('INSERT INTO worktree_cleanup_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value'),
      unset: db.prepare('DELETE FROM worktree_cleanup_settings WHERE key = ?'),
      runs: db.prepare('SELECT id, run_json FROM worktree_cleanup_runs ORDER BY id DESC LIMIT ?'),
      addRun: db.prepare('INSERT INTO worktree_cleanup_runs (started_at, finished_at, run_json) VALUES (?, NULL, ?)'),
      setRun: db.prepare('UPDATE worktree_cleanup_runs SET finished_at = ?, run_json = ? WHERE id = ?'),
      open: db.prepare('SELECT id, run_json FROM worktree_cleanup_runs WHERE finished_at IS NULL ORDER BY id'),
      trim: db.prepare('DELETE FROM worktree_cleanup_runs WHERE id NOT IN (SELECT id FROM worktree_cleanup_runs ORDER BY id DESC LIMIT ?)'),
    };
  }

  /** The settings you saved; null when you never changed any. */
  saved(): WorktreeCleanupSettings | null {
    const raw = this.read(SETTINGS);
    return raw === null ? null : read(raw);
  }

  /** The settings; off until you turn it on. */
  settings(): WorktreeCleanupSettings {
    return this.saved() ?? WorktreeCleanupSettings.parse({});
  }

  /**
   * Changes the settings, from Settings, a settings file or the sync alike. Turned on, or at another time, its runs
   * count from now: nothing that came due before is a missed run.
   */
  save(change: WorktreeCleanupChange): WorktreeCleanupSettings {
    const before = this.settings();
    const next = WorktreeCleanupSettings.parse({ ...before, ...Object.fromEntries(Object.entries(change).filter(([, v]) => v !== undefined)) });
    this.write(SETTINGS, next);
    if (next.enabled !== before.enabled || next.repeat !== before.repeat || next.day !== before.day || next.time !== before.time) {
      this.setCheckedAt(this.now());
      this.setSkippedAt(null);
    }
    return next;
  }

  /** The moment up to which its runs were dealt with. */
  checkedAt(): number | null {
    return this.readNumber(CHECKED);
  }

  setCheckedAt(at: number): void {
    this.write(CHECKED, at);
  }

  /** The one run you skipped (Skip this run). */
  skippedAt(): number | null {
    return this.readNumber(SKIPPED);
  }

  setSkippedAt(at: number | null): void {
    if (at === null) this.statements.unset.run(SKIPPED);
    else this.write(SKIPPED, at);
  }

  /** The history, newest first. */
  runs(limit = CLEANUP_HISTORY): WorktreeCleanupRun[] {
    return (this.statements.runs.all(limit) as Array<{ id: number; run_json: string }>).flatMap(readRun);
  }

  start(how: WorktreeCleanupHow): WorktreeCleanupRun {
    const run = { startedAt: this.now(), finishedAt: null, how, interrupted: false, removed: 0, freedBytes: 0, items: [], projects: [] };
    const { lastInsertRowid } = this.statements.addRun.run(run.startedAt, JSON.stringify(run));
    this.statements.trim.run(CLEANUP_HISTORY);
    return { id: Number(lastInsertRowid), ...run };
  }

  /** Keeps a run as it is now: after every step, so one that is cut short still says what it did. */
  keep(run: WorktreeCleanupRun): void {
    const { id, ...rest } = run;
    let skipped = 0;
    this.statements.setRun.run(run.finishedAt, JSON.stringify({ ...rest, items: rest.items.filter((i) => i.result !== 'skipped' || ++skipped <= SKIPPED_KEPT) }), id);
  }

  /** Runs that never finished: Seshboard quit or crashed during them. */
  unfinished(): WorktreeCleanupRun[] {
    return (this.statements.open.all() as Array<{ id: number; run_json: string }>).flatMap(readRun);
  }

  private read(key: string): unknown {
    const row = this.statements.get.get(key) as { value: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.value) as unknown;
    } catch {
      return null;
    }
  }

  private readNumber(key: string): number | null {
    const value = this.read(key);
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }

  private write(key: string, value: unknown): void {
    this.statements.set.run(key, JSON.stringify(value));
  }
}

const read = (raw: unknown): WorktreeCleanupSettings => WorktreeCleanupSettings.parse(typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw : {});

const readRun = (row: { id: number; run_json: string }): WorktreeCleanupRun[] => {
  try {
    const parsed = WorktreeCleanupRun.safeParse({ ...(JSON.parse(row.run_json) as object), id: row.id });
    return parsed.success ? [parsed.data] : [];
  } catch {
    return [];
  }
};
