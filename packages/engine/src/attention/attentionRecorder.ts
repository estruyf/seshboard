import type { DatabaseSync } from 'node:sqlite';
import { ATTENTION_KEEP_DAYS, ATTENTION_STATES, isCheckIn, type AttentionState, type AttentionWait, type SessionAttention } from '@seshboard/protocol';

const DAY = 24 * 60 * 60_000;

/**
 * Records how long agents waited for you (Settings › Attention, Activity › Waiting): a wait per session and state, from
 * when it got that state to when it lost it (answered, opened, read, or the session ended), and your check-ins (you
 * answered a question or an OK, or opened a waiting session, at most once in five minutes). Kept 90 days, in
 * `attention_waits` and `attention_check_ins`: what nothing else has, so they survive a cache rebuild.
 */
export class AttentionRecorder {
  private readonly statements;
  /** The waits going on now, by session: their row and state. */
  private readonly open = new Map<string, { id: number; state: AttentionState }>();
  private last: number | null;

  constructor(
    db: DatabaseSync,
    private readonly now: () => number = Date.now,
  ) {
    this.statements = {
      prune: db.prepare('DELETE FROM attention_waits WHERE COALESCE(ended_at, started_at) < ?'),
      pruneCheckIns: db.prepare('DELETE FROM attention_check_ins WHERE at < ?'),
      openWaits: db.prepare('SELECT id, session_id AS sessionId, state FROM attention_waits WHERE ended_at IS NULL'),
      start: db.prepare('INSERT INTO attention_waits (session_id, state, started_at, ended_at, computer_id) VALUES (?, ?, ?, NULL, NULL)'),
      end: db.prepare('UPDATE attention_waits SET ended_at = ? WHERE id = ?'),
      insert: db.prepare('INSERT INTO attention_waits (session_id, state, started_at, ended_at, computer_id) VALUES (?, ?, ?, ?, ?)'),
      remove: db.prepare('DELETE FROM attention_waits WHERE id = ?'),
      inRange: db.prepare('SELECT id, session_id AS sessionId, state, started_at AS startedAt, ended_at AS endedAt FROM attention_waits WHERE started_at < ? AND (ended_at IS NULL OR ended_at > ?) ORDER BY started_at'),
      checkIn: db.prepare('INSERT INTO attention_check_ins (at) VALUES (?)'),
      removeCheckIn: db.prepare('DELETE FROM attention_check_ins WHERE at = ?'),
      checkIns: db.prepare('SELECT at FROM attention_check_ins WHERE at >= ? AND at < ? ORDER BY at'),
      lastCheckIn: db.prepare('SELECT MAX(at) AS at FROM attention_check_ins'),
    };
    // Older than 90 days: gone, on every start.
    const cutoff = this.now() - ATTENTION_KEEP_DAYS * DAY;
    this.statements.prune.run(cutoff);
    this.statements.pruneCheckIns.run(cutoff);
    // Waits still open from the last run go on if the session still waits the same way (`update` ends the others).
    for (const row of this.statements.openWaits.all() as Array<{ id: number; sessionId: string; state: string }>) {
      if ((ATTENTION_STATES as readonly string[]).includes(row.state)) this.open.set(row.sessionId, { id: row.id, state: row.state as AttentionState });
      else this.statements.end.run(this.now(), row.id);
    }
    this.last = (this.statements.lastCheckIn.get() as { at: number | null } | undefined)?.at ?? null;
  }

  /**
   * The sessions that wait now (`sessionAttentions`): a wait that ended (the session no longer waits, or waits another
   * way) gets its end, a new one starts at its `since`. Returns whether anything changed.
   */
  update(waiting: ReadonlyMap<string, SessionAttention>): boolean {
    const now = this.now();
    let changed = false;
    for (const [sessionId, wait] of this.open) {
      if (waiting.get(sessionId)?.state === wait.state) continue;
      this.statements.end.run(now, wait.id);
      this.open.delete(sessionId);
      changed = true;
    }
    for (const [sessionId, wait] of waiting) {
      if (this.open.has(sessionId)) continue;
      const result = this.statements.start.run(sessionId, wait.state, Math.min(wait.since, now));
      this.open.set(sessionId, { id: Number(result.lastInsertRowid), state: wait.state });
      changed = true;
    }
    return changed;
  }

  /** Whether a session waits now (recorded), and how. */
  waitingState(sessionId: string): AttentionState | null {
    return this.open.get(sessionId)?.state ?? null;
  }

  /** You answered a question or an OK, or opened a waiting session: a check-in, unless one was less than five minutes ago. */
  checkIn(): number | null {
    const now = this.now();
    if (!isCheckIn(this.last, now)) return null;
    this.statements.checkIn.run(now);
    this.last = now;
    return now;
  }

  lastCheckIn(): number | null {
    return this.last;
  }

  /** The waits that overlap `from`–`to` (still open ones too), with the titles `titleOf` gives, and the check-ins in it. */
  range(from: number, to: number, titleOf: (sessionId: string) => string | null): { waits: AttentionWait[]; checkIns: number[] } {
    const rows = this.statements.inRange.all(to, from) as Array<Omit<AttentionWait, 'title' | 'state'> & { state: string }>;
    const waits = rows.filter((row) => (ATTENTION_STATES as readonly string[]).includes(row.state)).map((row) => ({ ...row, state: row.state as AttentionState, title: titleOf(row.sessionId) }));
    const checkIns = (this.statements.checkIns.all(from, to) as Array<{ at: number }>).map((row) => row.at);
    return { waits, checkIns };
  }

  /** The smoke test: made-up waits and check-ins, and taking exactly those away again. */
  smokeSeed(waits: ReadonlyArray<{ sessionId: string; state: AttentionState; startedAt: number; endedAt: number }>, checkIns: readonly number[]): () => void {
    const ids = waits.map((w) => Number(this.statements.insert.run(w.sessionId, w.state, w.startedAt, w.endedAt, 'smoke').lastInsertRowid));
    for (const at of checkIns) this.statements.checkIn.run(at);
    return () => {
      for (const id of ids) this.statements.remove.run(id);
      for (const at of checkIns) this.statements.removeCheckIn.run(at);
    };
  }
}
