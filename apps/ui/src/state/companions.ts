import { isSameOrInside, parseCompanionAddress, type NamedCompanion } from '@seshboard/protocol/client';
import type { RowStatus } from './sidebarRows.ts';

/*
 * Companions (#424): the rules the sidebar section, the session header and the palette share. Pure, so tests import it.
 */

/** A session in a companion's folder (its own, or an older one of it): the Companions section shows it, not the list. */
export function isCompanionSession(cwd: string, companions: readonly Pick<NamedCompanion, 'folder'>[]): boolean {
  return companions.some((c) => isSameOrInside(cwd, c.folder));
}

/** How a companion's row says it is: its own session's state, and what the sessions it started need of you. */
export interface CompanionRowState {
  /** The icon's state: its own session's, or Needs you when one of its sessions waits on you. */
  status: RowStatus;
  /** "2 working · 1 needs you", or "Idle"; "Not started" without a session. */
  line: string;
}

export function companionRowState(own: RowStatus | undefined, hasSession: boolean, started: ReadonlyArray<RowStatus | undefined>): CompanionRowState {
  const working = started.filter((s) => s === 'running').length;
  const needsYou = started.filter((s) => s === 'needs-you').length;
  const parts = [working ? `${working} working` : null, needsYou ? `${needsYou} need${needsYou === 1 ? 's' : ''} you` : null].filter(Boolean);
  const status: RowStatus = own === 'needs-you' || needsYou ? 'needs-you' : own === 'running' ? 'running' : (own ?? null);
  if (!hasSession) return { status: null, line: 'Not started' };
  if (parts.length) return { status, line: parts.join(' · ') };
  return { status, line: own === 'running' ? 'Working' : own === 'needs-you' ? 'Needs you' : 'Idle' };
}

/**
 * The companions the `@` list offers at the start of a session's message box: those whose name starts with what was
 * typed (any case), never the one whose own session this is.
 */
export function companionOptions<C extends Pick<NamedCompanion, 'id' | 'name' | 'sessionId'>>(companions: readonly C[], query: string, selfSessionId: string): Array<{ id: string; name: string }> {
  const q = query.toLowerCase();
  return companions.filter((c) => c.sessionId !== selfSessionId && c.name.toLowerCase().startsWith(q)).map((c) => ({ id: c.id, name: c.name }));
}

/** A message from a session's box that goes to a companion (`@Nova …`): which, and the words; null for any other. */
export function companionAddressIn<C extends Pick<NamedCompanion, 'id' | 'name' | 'sessionId'>>(text: string, companions: readonly C[], selfSessionId: string): { companion: C; text: string } | null {
  const found = parseCompanionAddress(text, companions);
  return found && found.companion.sessionId !== selfSessionId ? found : null;
}

/** How a session a companion started is doing, as its Activity says it. */
export type ActivityState = 'working' | 'waiting' | 'done' | 'failed';
export const ACTIVITY_WORD: Record<ActivityState, string> = { working: 'Working', waiting: 'Waiting for you', done: 'Done', failed: 'Failed' };

/** A row of the Activity feed: a session it started, newest first. */
export interface ActivityRow {
  sessionId: string;
  title: string;
  projectRoot: string;
  kind: 'worker' | 'orchestrator';
  state: ActivityState;
  startedAt: number;
}

/**
 * A companion's Activity (#424, section 7): the sessions it started with how each is doing, newest first, and the
 * questions waiting for you in its own chat or in those sessions (by session, oldest first).
 */
export function companionActivity(
  companion: Pick<NamedCompanion, 'sessionId' | 'started'>,
  statusOf: (sessionId: string) => RowStatus | undefined,
  waiting: ReadonlyArray<{ sessionId: string; createdAt: number }>,
): { rows: ActivityRow[]; questions: Array<{ sessionId: string; own: boolean }>; line: string } {
  const rows = [...companion.started]
    .sort((a, b) => b.startedAt - a.startedAt)
    .map((s): ActivityRow => {
      const status = statusOf(s.sessionId);
      const state: ActivityState = status === 'running' || status === 'background' ? 'working' : status === 'needs-you' ? 'waiting' : status === 'error' ? 'failed' : 'done';
      return { sessionId: s.sessionId, title: s.title, projectRoot: s.projectRoot, kind: s.kind, state, startedAt: s.startedAt };
    });
  const mine = new Set([...(companion.sessionId ? [companion.sessionId] : []), ...companion.started.map((s) => s.sessionId)]);
  const seen = new Set<string>();
  const questions = [...waiting]
    .sort((a, b) => a.createdAt - b.createdAt)
    .filter((w) => mine.has(w.sessionId) && !seen.has(w.sessionId) && seen.add(w.sessionId))
    .map((w) => ({ sessionId: w.sessionId, own: w.sessionId === companion.sessionId }));
  const count = (state: ActivityState) => rows.filter((r) => r.state === state).length;
  const parts = [count('working') ? `${count('working')} working` : null, questions.length ? `${questions.length} waiting for you` : null, count('failed') ? `${count('failed')} failed` : null].filter(Boolean);
  return { rows, questions, line: parts.length ? parts.join(' · ') : rows.length ? 'Nothing running' : 'No sessions yet' };
}
