import type { CompanionViewHold } from '@seshboard/protocol/bridge';
import type { AttentionEvent } from './attention.ts';

/*
 * A companion's view holds notifications from outside its world (#424, board 10): `companionViewHold` says what, and
 * one summary says what came in when you leave. Pure, with tests.
 */

/** The companion's view on in the window: its name and the sessions of its world (its chat and what it started). */
export interface CompanionViewOn {
  name: string;
  sessions: readonly string[];
}

/**
 * Whether the view holds an event: never its own world's (the companion's questions and its sessions'), never with
 * Hold nothing; with Hold everything but questions, a question or an approval from elsewhere still comes through.
 */
export function heldByCompanionView(event: Pick<AttentionEvent, 'kind' | 'sessionId'>, view: CompanionViewOn | null, hold: CompanionViewHold): boolean {
  if (!view || hold === 'none') return false;
  if (event.sessionId && view.sessions.includes(event.sessionId)) return false;
  if (hold === 'all') return true;
  return event.kind !== 'needs-you';
}

/**
 * While you are in a companion's view (the window focused), a job of its world that finished, or runs again, makes no
 * sound and no notification: its card, the job tray and its panel row say so. A job that needs you, or failed, still comes
 * through, by the attention settings (#424, board 15).
 */
export function quietInCompanionView(event: Pick<AttentionEvent, 'kind' | 'sessionId'>, view: CompanionViewOn | null, focused: boolean): boolean {
  if (!view || !focused || !event.sessionId || !view.sessions.includes(event.sessionId)) return false;
  return event.kind === 'finished' || event.kind === 'resumed';
}

/** The one notification on leaving: "3 things came in while you were with Nova"; null when nothing came in. */
export function companionHeldSummary(name: string, count: number): string | null {
  if (count <= 0) return null;
  return `${count} ${count === 1 ? 'thing' : 'things'} came in while you were with ${name}`;
}

/** What main takes from the window's report: a name and session ids, or null (anything else is null). */
export function parseCompanionView(raw: unknown): CompanionViewOn | null {
  if (!raw || typeof raw !== 'object') return null;
  const { name, sessions } = raw as { name?: unknown; sessions?: unknown };
  if (typeof name !== 'string' || !name || name.length > 200 || !Array.isArray(sessions)) return null;
  return { name, sessions: sessions.filter((s): s is string => typeof s === 'string').slice(0, 5_000) };
}
