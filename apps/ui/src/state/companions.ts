import { avatarState, BODY_LABELS, isSameOrInside, type CompanionAppearance, type CompanionBody, type CompanionColor, type CompanionVoice, parseCompanionAddress, type AvatarState, type NamedCompanion, type ProjectInfo } from '@seshboard/protocol/client';
import type { RowStatus } from './sidebarRows.ts';

/*
 * Companions (#424): the rules the sidebar section, the session header and the palette share. Pure, so tests import it.
 */

/**
 * Whose folder `path` is: the companion a session there belongs to (its own chat, or an older one of it), or null. The
 * one test every view goes through, by way of the projects map (`companionEntries`) and `ProjectIcon`.
 */
export function companionOfFolder<C extends Pick<NamedCompanion, 'folder'>>(path: string | null | undefined, companions: readonly C[]): C | null {
  if (!path) return null;
  return companions.find((c) => isSameOrInside(path, c.folder)) ?? null;
}

/** A session in a companion's folder (its own, or an older one of it): the Companions section shows it, not the list. */
export function isCompanionSession(cwd: string, companions: readonly Pick<NamedCompanion, 'folder'>[]): boolean {
  return companionOfFolder(cwd, companions) !== null;
}

/**
 * Each companion's folder as an entry in the projects map, named after the companion: every place that names a
 * session's project (the header, pop-outs, panes, Go to, Home, tabs) then says "Nova", never its folder's id. Like the
 * quick questions folder's, it is never `added` and counts no sessions, so no list of projects shows it.
 */
export function companionEntries(companions: readonly Pick<NamedCompanion, 'folder' | 'name'>[]): ProjectInfo[] {
  return companions.map((c) => ({
    root: c.folder,
    name: c.name,
    nameSource: 'custom',
    icon: null,
    iconSource: null,
    added: false,
    exists: true,
    order: null,
    defaults: { model: null, effort: null, permissionMode: null, workspace: null, baseRef: null, branch: null, defaultBranch: null },
    profileId: null,
    sessionCount: 0,
    lastActivity: null,
  }));
}

/** How a companion's row says it is: its own session's state, and what the sessions it started need of you. */
export interface CompanionRowState {
  /** The icon's state: its own session's, or Needs you when one of its sessions waits on you. */
  status: RowStatus;
  /** "New reply · 2 working", or "Idle"; "Not started" without a session. */
  line: string;
  /**
   * Its own chat has a reply you haven't read (a summary after a Session update, say). The sessions it started are
   * never unread themselves (the companion owns their attention), so this is where something new shows.
   */
  unread: boolean;
  /** The sessions it started that wait on you (a permission or a question), oldest start first: the row links each. */
  needs: Array<{ sessionId: string; title: string }>;
}

export function companionRowState(own: RowStatus | undefined, hasSession: boolean, started: ReadonlyArray<{ sessionId: string; title: string; status: RowStatus | undefined }>): CompanionRowState {
  const working = started.filter((s) => s.status === 'running' || s.status === 'background').length;
  const needs = started.filter((s) => s.status === 'needs-you').map((s) => ({ sessionId: s.sessionId, title: s.title }));
  const unread = hasSession && own === 'unread';
  const status: RowStatus = own === 'needs-you' || needs.length ? 'needs-you' : own === 'running' ? 'running' : (own ?? null);
  if (!hasSession) return { status: null, line: 'Not started', unread: false, needs };
  // What waits on you is named on lines of its own under the row, so the line says the rest.
  const ownWord = own === 'needs-you' ? 'Needs you' : own === 'running' ? 'Working' : unread ? 'New reply' : null;
  const parts = [ownWord, working ? `${working} working` : null].filter(Boolean);
  return { status, line: parts.length ? parts.join(' · ') : 'Idle', unread, needs };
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

/**
 * The Activity folded to one line in a companion's view (#424, board 8): what it did last, newest first ("Started Docs:
 * new pages · asked you something · finished Date library check"), at most `max` parts; its line when it did nothing yet.
 */
export function activityStrip(activity: { rows: readonly ActivityRow[]; questions: ReadonlyArray<{ own: boolean }>; line: string }, max = 3): string {
  const parts: string[] = [];
  if (activity.questions.some((q) => q.own)) parts.push('asked you something');
  for (const row of activity.rows) {
    if (parts.length >= max) break;
    parts.push(row.state === 'working' ? `Started ${row.title}` : row.state === 'waiting' ? `${row.title} waits for you` : row.state === 'failed' ? `${row.title} failed` : `finished ${row.title}`);
  }
  if (!parts.length) return activity.line;
  const text = parts.join(' · ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Which of its sessions the Activity lists: the ones that need attention (Active), or all of them. */
export type ActivityFilter = 'active' | 'all';

/**
 * The rows the Activity's Started list shows under a filter. Active keeps the sessions working or waiting for you; done
 * and failed ones are hidden (failed still shows in the card's line), and `hidden` counts them for the heading.
 */
export function filterActivityRows(rows: readonly ActivityRow[], filter: ActivityFilter): { shown: ActivityRow[]; hidden: number } {
  if (filter === 'all') return { shown: [...rows], hidden: 0 };
  const shown = rows.filter((r) => r.state === 'working' || r.state === 'waiting');
  return { shown, hidden: rows.length - shown.length };
}

/**
 * A companion's face now (#424), from what is known already: its own session's row (needs you, running, failed,
 * finished and unread), the sessions it started, whether its session is starting, and its background look (running, or
 * its last one failed). One state by `avatarState`'s priority. Done clears as its session's unread does, when you open it.
 */
export function companionAvatarState(companion: Pick<NamedCompanion, 'sessionId' | 'started' | 'looking' | 'looks'>, statusOf: (sessionId: string) => RowStatus | undefined, starting = false): AvatarState {
  const own = companion.sessionId ? statusOf(companion.sessionId) : undefined;
  const started = companion.started.map((s) => statusOf(s.sessionId));
  return avatarState({
    question: own === 'needs-you' || started.includes('needs-you'),
    error: own === 'error' || !!companion.looks[0]?.error,
    working: starting || own === 'running' || started.some((s) => s === 'running' || s === 'background'),
    looking: companion.looking,
    done: own === 'unread',
  });
}

/** The face an Activity entry shows: the state that entry stands for, not the companion's now. */
export const ACTIVITY_AVATAR: Record<ActivityState, AvatarState> = { working: 'working', waiting: 'question', done: 'done', failed: 'error' };

/** The body select shows for a playful face only: the plain initial has no body. */
export const showsBody = (appearance: CompanionAppearance): boolean => appearance === 'face';

/** "Atlas is a screen too": another companion with the body picked, or null. */
export function sameBodyHint(body: CompanionBody, others: ReadonlyArray<{ name: string; body: CompanionBody }>): string | null {
  const twin = others.find((o) => o.body === body);
  return twin ? `${twin.name} is a ${BODY_LABELS[body].toLowerCase()} too` : null;
}

/** How a companion looks and writes, as New companion and Settings save it with its other fields. */
export function lookDraft(look: { appearance: CompanionAppearance; body: CompanionBody; color: CompanionColor }, voice: CompanionVoice): { appearance: CompanionAppearance; body: CompanionBody; color: CompanionColor; voice: CompanionVoice } {
  return { appearance: look.appearance, body: look.body, color: look.color, voice };
}

/** A question a companion waits on you with: in its own chat or a session it started. */
export interface PeekQuestion {
  companionId: string;
  /** The session the question is in, opened by the peek. */
  sessionId: string;
  requestId: string;
  /** Its first line. */
  text: string;
  at: number;
}

/** The questions companions wait on you with, oldest first, from the permission cards open now. */
export function companionQuestions(companions: ReadonlyArray<Pick<NamedCompanion, 'id' | 'sessionId' | 'started'>>, requests: Iterable<{ requestId: string; sessionId: string; toolName: string; title?: string | null; input: unknown; createdAt: number }>): PeekQuestion[] {
  const owner = new Map<string, string>();
  for (const c of companions) {
    if (c.sessionId) owner.set(c.sessionId, c.id);
    for (const s of c.started) owner.set(s.sessionId, c.id);
  }
  const found: PeekQuestion[] = [];
  for (const r of requests) {
    const companionId = owner.get(r.sessionId);
    if (!companionId) continue;
    const asked = (r.input as { questions?: Array<{ question?: unknown }> } | null)?.questions?.[0]?.question;
    const text = (typeof asked === 'string' && asked.trim() ? asked : (r.title ?? `It asks to use ${r.toolName}`)).split('\n')[0]!.trim();
    found.push({ companionId, sessionId: r.sessionId, requestId: r.requestId, text, at: r.createdAt });
  }
  return found.sort((a, b) => a.at - b.at);
}

/**
 * The corner peek's rules (#424): one at a time, the oldest question of a companion whose page isn't open, with how many
 * more wait. None when the window isn't focused, when it should be quiet (Do not disturb, or questions set to no banner),
 * or once you dismissed that question (until the next one).
 */
export function peekOf(questions: readonly PeekQuestion[], options: { openSessionId: string | null; companions: ReadonlyArray<Pick<NamedCompanion, 'id' | 'sessionId'>>; quiet: boolean; focused: boolean; dismissed: ReadonlySet<string> }): { question: PeekQuestion; more: number } | null {
  if (options.quiet || !options.focused) return null;
  const open = options.companions.find((c) => c.sessionId !== null && c.sessionId === options.openSessionId)?.id ?? null;
  const shown = questions.filter((q) => q.companionId !== open && !options.dismissed.has(q.requestId));
  return shown.length ? { question: shown[0]!, more: shown.length - 1 } : null;
}
