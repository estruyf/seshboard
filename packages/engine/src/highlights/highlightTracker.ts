import type { DatabaseSync } from 'node:sqlite';
import { highlightFor, openDecision, replyHighlights, resolveHighlights, type HighlightBlock, type HighlightSettings, type ReplyHighlight } from '@seshboard/protocol';

/** What a session's replies left for its row (`SessionSummary.highlights`). */
export interface SessionHighlights {
  /** Its last reply ends with an open Decision: the Decide badge. */
  decide: boolean;
  /** How many Deleted blocks its replies had. */
  deleted: number;
  /** The name of a block in its last reply that marks it as Needs you; null for none. */
  needs: string | null;
}

/** A block Seshboard collected (its block has Collects them in a list). */
export interface CollectedHighlight {
  id: number;
  sessionId: string;
  token: string;
  body: string;
  cwd: string | null;
  at: number;
}

/** A turn that ended: its last message's uuid (each turn is read once), every text it wrote, and its last reply. */
export interface EndedTurn {
  replyId: string;
  texts: readonly string[];
  cwd: string | null;
}

export interface HighlightTrackerDeps {
  db: DatabaseSync;
  settings(): HighlightSettings;
  /** Whether the session's profile gets highlights (the main switch and the profiles it is on for). */
  isOn(sessionId: string): boolean;
  /** A block with Notifies me: main shows it as it shows "Claude finished", by your notification settings. */
  notify(notice: { sessionId: string; title: string; body: string }): void;
  /** The session's row changed (`SessionIndex.republish`). */
  changed(sessionId: string): void;
  /** The collected list changed. */
  collectedChanged(): void;
  now?(): number;
}

const NONE: SessionHighlights = { decide: false, deleted: 0, needs: null };

/** A block's first line, as a notification's body. */
const firstLine = (body: string) => body.split('\n').map((line) => line.trim()).find(Boolean)?.slice(0, 200) ?? '';

/** Whether a block does this, by its definition; a block nobody knows does nothing. */
const does = (blocks: readonly HighlightBlock[], highlight: ReplyHighlight, action: HighlightBlock['actions'][number]) => highlightFor(blocks, highlight.token)?.actions.includes(action) ?? false;

/**
 * Highlights in replies, as Seshboard acts on them (#535): at the end of each turn it reads the turn's blocks, for the
 * session's row (Decide, the count of Deleted ones, Needs you), notifications and the collected list. Only while the
 * session's profile has highlights on; a new turn closes what the last one left open.
 */
export class HighlightTracker {
  private readonly cache = new Map<string, SessionHighlights>();
  private readonly statements;

  constructor(private readonly deps: HighlightTrackerDeps) {
    const db = deps.db;
    this.statements = {
      all: db.prepare('SELECT session_id, reply_id, decide, deleted, needs FROM session_highlights'),
      replyOf: db.prepare('SELECT reply_id FROM session_highlights WHERE session_id = ?'),
      upsert: db.prepare(`
        INSERT INTO session_highlights (session_id, reply_id, decide, deleted, needs, updated_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET reply_id = excluded.reply_id, decide = excluded.decide, deleted = excluded.deleted, needs = excluded.needs, updated_at = excluded.updated_at`),
      collect: db.prepare('INSERT OR IGNORE INTO highlight_collected (session_id, reply_id, position, token, body, cwd, at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
      collected: db.prepare('SELECT id, session_id, token, body, cwd, at FROM highlight_collected WHERE at >= ? ORDER BY at DESC, id ASC LIMIT 500'),
      forget: db.prepare('DELETE FROM highlight_collected WHERE id = ?'),
    };
    for (const row of this.statements.all.all() as Array<{ session_id: string; decide: number; deleted: number; needs: string | null }>) {
      this.cache.set(row.session_id, { decide: row.decide === 1, deleted: row.deleted, needs: row.needs });
    }
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  /** What the session's replies left for its row; null when nothing (most sessions). */
  of(sessionId: string): SessionHighlights | null {
    const state = this.cache.get(sessionId);
    return state && (state.decide || state.deleted > 0 || state.needs) ? state : null;
  }

  private save(sessionId: string, replyId: string | null, state: SessionHighlights): void {
    const before = this.cache.get(sessionId) ?? NONE;
    this.cache.set(sessionId, state);
    this.statements.upsert.run(sessionId, replyId, state.decide ? 1 : 0, state.deleted, state.needs, this.now());
    if (before.decide !== state.decide || before.deleted !== state.deleted || before.needs !== state.needs) this.deps.changed(sessionId);
  }

  /** A turn ended: reads its blocks once, and acts on them. */
  turnEnded(sessionId: string, turn: EndedTurn): void {
    const before = this.cache.get(sessionId) ?? NONE;
    const stored = (this.statements.replyOf.get(sessionId) as { reply_id: string | null } | undefined)?.reply_id ?? null;
    if (stored === turn.replyId) return;
    if (!this.deps.isOn(sessionId)) {
      // Off: nothing is read, and nothing the last turn left stays open.
      if (before.decide || before.needs) this.save(sessionId, turn.replyId, { ...before, decide: false, needs: null });
      return;
    }
    const blocks = resolveHighlights(this.deps.settings());
    const reply = turn.texts.at(-1) ?? '';
    const all = turn.texts.flatMap((text) => replyHighlights(text));
    const last = replyHighlights(reply);
    const decide = openDecision(reply) !== null;
    const needs = last.map((h) => (does(blocks, h, 'needsYou') ? highlightFor(blocks, h.token)!.name : null)).find(Boolean) ?? null;
    const deleted = before.deleted + all.filter((h) => h.token === 'DELETED').length;
    const at = this.now();
    let collected = false;
    all.forEach((h, position) => {
      if (!does(blocks, h, 'collect') || !h.body) return;
      const result = this.statements.collect.run(sessionId, turn.replyId, position, h.token, h.body.slice(0, 4000), turn.cwd, at);
      if (Number(result.changes) > 0) collected = true;
    });
    // One notification per block of the last reply that asks for it, under its own name.
    const told = new Set<string>();
    for (const h of last) {
      if (told.has(h.token) || !does(blocks, h, 'notify')) continue;
      told.add(h.token);
      this.deps.notify({ sessionId, title: highlightFor(blocks, h.token)!.name, body: firstLine(h.body) });
    }
    this.save(sessionId, turn.replyId, { decide, deleted, needs });
    if (collected) this.deps.collectedChanged();
  }

  /** A new turn started (you answered, or the agent goes on): what the last reply left open is closed. */
  turnStarted(sessionId: string): void {
    const before = this.cache.get(sessionId);
    if (!before || (!before.decide && !before.needs)) return;
    this.save(sessionId, (this.statements.replyOf.get(sessionId) as { reply_id: string | null } | undefined)?.reply_id ?? null, { ...before, decide: false, needs: null });
  }

  /** The blocks collected since `since`, newest first. */
  collected(since: number): CollectedHighlight[] {
    return (this.statements.collected.all(since) as Array<{ id: number; session_id: string; token: string; body: string; cwd: string | null; at: number }>).map((row) => ({ id: row.id, sessionId: row.session_id, token: row.token, body: row.body, cwd: row.cwd, at: row.at }));
  }

  /** Takes one off the collected list. */
  forget(id: number): void {
    if (Number(this.statements.forget.run(id).changes) > 0) this.deps.collectedChanged();
  }
}
