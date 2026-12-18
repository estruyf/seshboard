import { avatarState, BODY_LABELS, inJobOrder, companionMention, computerSlug, isSameOrInside, type CompanionAppearance, type CompanionBody, type CompanionColor, type CompanionVoice, parseCompanionAddress, type AvatarState, type NamedCompanion, type ProjectInfo } from '@seshboard/protocol/client';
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
   * Its own chat has a reply you haven't read (a summary after a Session update, say), or a card it put there on its
   * own (its brief, an event, a duty's result: `SessionSummary.companionNews`). The sessions it started are
   * in To review on their own rows once they finish; this is the companion's own news.
   */
  unread: boolean;
  /** The sessions it started that wait on you (a permission or a question), oldest start first: the row links each. */
  needs: Array<{ sessionId: string; title: string }>;
}

/** `asks`: it waits for your answer itself, on a question's card or a card that asks you to decide (`companionAsks`). */
export function companionRowState(own: RowStatus | undefined, hasSession: boolean, started: ReadonlyArray<{ sessionId: string; title: string; status: RowStatus | undefined }>, asks = false): CompanionRowState {
  const working = started.filter((s) => s.status === 'running' || s.status === 'background').length;
  const needs = started.filter((s) => s.status === 'needs-you').map((s) => ({ sessionId: s.sessionId, title: s.title }));
  const unread = hasSession && own === 'unread';
  const status: RowStatus = own === 'needs-you' || asks || needs.length ? 'needs-you' : own === 'running' ? 'running' : (own ?? null);
  if (!hasSession) return { status: null, line: 'Not started', unread: false, needs };
  // What waits on you is named on lines of its own under the row, so the line says the rest.
  const ownWord = own === 'needs-you' || asks ? 'Needs you' : own === 'running' ? 'Working' : unread ? 'New reply' : null;
  const parts = [ownWord, working ? `${working} working` : null].filter(Boolean);
  return { status, line: parts.length ? parts.join(' · ') : 'Idle', unread, needs };
}

/** A companion the `@` list offers: one here, or one on another paired computer (#424). */
export interface CompanionPick {
  /** Unique across computers: `here:<id>`, or the remote entry's `computerId:companionId`. */
  key: string;
  /** Its id on its own computer. */
  id: string;
  name: string;
  /** What goes in the box: `@Nova` here, `@Nova@involv-elio` on another computer (`companionMention`). */
  mention: string;
  /** Its computer when it is on another one. */
  computer: { id: string; name: string } | null;
  /** How its face looks; null for one here without the fields (tests). */
  look: { name: string; appearance: CompanionAppearance; body: CompanionBody; color: CompanionColor } | null;
  /** Its computer is not connected: shown dimmed, and it can't be picked. */
  offline: boolean;
  /** Why it can't be picked now (offline, no chat yet); null when it can. */
  unavailable: string | null;
  /** Another companion in the list has the same name: its row names where it is ("on this computer"). */
  twin: boolean;
}

/** What the `@` list needs of a companion on another computer (`RemoteCompanionEntry`). */
export type RemotePickSource = { key: string; id: string; name: string; computerId: string; computerName: string; offline: boolean; rowId: string | null; look: { name: string; appearance: CompanionAppearance; body: CompanionBody; color: CompanionColor } };
type LocalPickSource = Pick<NamedCompanion, 'id' | 'name' | 'sessionId'> & Partial<Pick<NamedCompanion, 'appearance' | 'body' | 'color'>>;

function localPick(c: LocalPickSource): CompanionPick {
  const look = c.appearance && c.body && c.color ? { name: c.name, appearance: c.appearance, body: c.body, color: c.color } : null;
  return { key: `here:${c.id}`, id: c.id, name: c.name, mention: companionMention(c.name), computer: null, look, offline: false, unavailable: null, twin: false };
}

function remotePick(e: RemotePickSource): CompanionPick {
  const unavailable = e.offline ? `${e.computerName} is offline. Send it when it’s back.` : e.rowId === null ? `No chat yet. Open it on ${e.computerName} first.` : null;
  return { key: e.key, id: e.id, name: e.name, mention: companionMention(e.name, e.computerName), computer: { id: e.computerId, name: e.computerName }, look: e.look, offline: e.offline, unavailable, twin: false };
}

/** Marks the picks that share a name with another, so their rows say where each is. */
function markTwins(picks: CompanionPick[]): CompanionPick[] {
  const count = new Map<string, number>();
  for (const p of picks) count.set(p.name.toLowerCase(), (count.get(p.name.toLowerCase()) ?? 0) + 1);
  return picks.map((p) => ((count.get(p.name.toLowerCase()) ?? 0) > 1 ? { ...p, twin: true } : p));
}

/**
 * The companions the `@` list offers at the start of a session's message box: this computer's whose name starts with
 * what was typed (any case), never the one whose own session this is, then other computers' (by name, or by their
 * computer's name). Twins (a Nova here and one on involv-elio) are marked, and each inserts its own mention.
 */
export function companionOptions(companions: readonly LocalPickSource[], query: string, selfSessionId: string, remote: readonly RemotePickSource[] = []): CompanionPick[] {
  const q = query.toLowerCase();
  const local = companions.filter((c) => c.sessionId !== selfSessionId && c.name.toLowerCase().startsWith(q)).map(localPick);
  const there = remote.filter((e) => e.name.toLowerCase().startsWith(q) || computerSlug(e.computerName).toLowerCase().startsWith(q)).map(remotePick);
  // Twins are told apart against every companion, not only the ones that match what was typed so far.
  const all = markTwins([...companions.filter((c) => c.sessionId !== selfSessionId).map(localPick), ...remote.map(remotePick)]);
  const twins = new Set(all.filter((p) => p.twin).map((p) => p.key));
  return [...local, ...there].map((p) => (twins.has(p.key) ? { ...p, twin: true } : p));
}

/**
 * A message from a session's box that goes to a companion (`@Nova …` here, `@Nova@involv-elio …` on another computer):
 * which, and the words; null for any other. Never the companion whose own session this is.
 */
export function companionAddressIn(text: string, companions: readonly LocalPickSource[], selfSessionId: string, remote: readonly RemotePickSource[] = []): { companion: CompanionPick; text: string } | null {
  // Its own companion stays among the names, so `@Nova` in Nova's chat is no address, as before, rather than another Nova's.
  const own = new Set(companions.filter((c) => c.sessionId === selfSessionId).map((c) => `here:${c.id}`));
  const picks = [...companions.map(localPick), ...remote.map(remotePick)];
  const found = parseCompanionAddress(
    text,
    picks.map((pick) => ({ name: pick.name, computer: pick.computer?.name ?? null, pick })),
  );
  return found && !own.has(found.companion.pick.key) ? { companion: found.companion.pick, text: found.text } : null;
}

/**
 * How a session a companion started is doing, as its Activity says it: finished and not read yet is to review, read with
 * work still pending (`followUpOf`) to follow up.
 */
export type ActivityState = 'working' | 'waiting' | 'review' | 'follow-up' | 'done' | 'failed';
export const ACTIVITY_WORD: Record<ActivityState, string> = { working: 'Working', waiting: 'Waiting for you', review: 'To review', 'follow-up': 'Follow up', done: 'Done', failed: 'Failed' };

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
 * questions waiting for you in its own chat or in those sessions (by session, oldest first). `reviewOf` says which
 * finished ones are to review or to follow up (`useJobReviews`); without it, an unread one is to review.
 */
export function companionActivity(
  companion: Pick<NamedCompanion, 'sessionId' | 'started'>,
  statusOf: (sessionId: string) => RowStatus | undefined,
  waiting: ReadonlyArray<{ sessionId: string; createdAt: number }>,
  reviewOf: (sessionId: string) => 'to-review' | 'follow-up' | 'done' | null | undefined = () => undefined,
): { rows: ActivityRow[]; questions: Array<{ sessionId: string; own: boolean }>; line: string } {
  // The jobs' order (`compareJobStart`), as the panel and the job tray: a row stays put while its session works.
  const rows = inJobOrder(companion.started, (s) => ({ id: s.sessionId, startedAt: s.startedAt }))
    .map((s): ActivityRow => {
      const status = statusOf(s.sessionId);
      const review = reviewOf(s.sessionId);
      const state: ActivityState =
        status === 'running' || status === 'background' ? 'working' : status === 'needs-you' ? 'waiting' : status === 'error' ? 'failed' : review === 'done' ? 'done' : status === 'unread' || review === 'to-review' ? 'review' : review === 'follow-up' ? 'follow-up' : 'done';
      return { sessionId: s.sessionId, title: s.title, projectRoot: s.projectRoot, kind: s.kind, state, startedAt: s.startedAt };
    });
  const mine = new Set([...(companion.sessionId ? [companion.sessionId] : []), ...companion.started.map((s) => s.sessionId)]);
  const seen = new Set<string>();
  const questions = [...waiting]
    .sort((a, b) => a.createdAt - b.createdAt)
    .filter((w) => mine.has(w.sessionId) && !seen.has(w.sessionId) && seen.add(w.sessionId))
    .map((w) => ({ sessionId: w.sessionId, own: w.sessionId === companion.sessionId }));
  const count = (state: ActivityState) => rows.filter((r) => r.state === state).length;
  const parts = [
    count('working') ? `${count('working')} working` : null,
    questions.length ? `${questions.length} waiting for you` : null,
    count('review') ? `${count('review')} to review` : null,
    count('follow-up') ? `${count('follow-up')} to follow up` : null,
    count('failed') ? `${count('failed')} failed` : null,
  ].filter(Boolean);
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
    parts.push(row.state === 'working' ? `Started ${row.title}` : row.state === 'waiting' ? `${row.title} waits for you` : row.state === 'failed' ? `${row.title} failed` : row.state === 'follow-up' ? `${row.title} to follow up` : `finished ${row.title}`);
  }
  if (!parts.length) return activity.line;
  const text = parts.join(' · ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Which of its sessions the Activity lists: the ones that need attention (Active), or all of them. */
export type ActivityFilter = 'active' | 'all';

/**
 * The rows the Activity's Started list shows under a filter. Active keeps the sessions working, waiting for you, to
 * review or to follow up; done and failed ones are hidden (failed still shows in the card's line), and `hidden` counts
 * them for the heading.
 */
export function filterActivityRows(rows: readonly ActivityRow[], filter: ActivityFilter): { shown: ActivityRow[]; hidden: number } {
  if (filter === 'all') return { shown: [...rows], hidden: 0 };
  const shown = rows.filter((r) => r.state === 'working' || r.state === 'waiting' || r.state === 'review' || r.state === 'follow-up');
  return { shown, hidden: rows.length - shown.length };
}

/**
 * A companion's face now (#424), from what is known already: its own session's row (needs you, running, failed,
 * finished and unread), the sessions it started, whether its session is starting, and its background look (running, or
 * its last one failed). One state by `avatarState`'s priority. Done clears as its session's unread does, when you open it.
 */
export function companionAvatarState(companion: Pick<NamedCompanion, 'sessionId' | 'started' | 'looking' | 'looks'>, statusOf: (sessionId: string) => RowStatus | undefined, starting = false, asks = false): AvatarState {
  const own = companion.sessionId ? statusOf(companion.sessionId) : undefined;
  const started = companion.started.map((s) => statusOf(s.sessionId));
  return avatarState({
    question: asks || own === 'needs-you' || started.includes('needs-you'),
    error: own === 'error' || !!companion.looks[0]?.error,
    working: starting || own === 'running' || started.some((s) => s === 'running' || s === 'background'),
    looking: companion.looking,
    done: own === 'unread',
  });
}

/** The face an Activity entry shows: the state that entry stands for, not the companion's now. */
export const ACTIVITY_AVATAR: Record<ActivityState, AvatarState> = { working: 'working', waiting: 'question', review: 'done', 'follow-up': 'done', done: 'done', failed: 'error' };

/** The body picker shows for a playful face only: the plain initial has no body. */
export const showsBody = (appearance: CompanionAppearance): boolean => appearance === 'face';

/** "Atlas is a screen too": another companion with the body picked, or null. */
export function sameBodyHint(body: CompanionBody, others: ReadonlyArray<{ name: string; body: CompanionBody }>): string | null {
  const twin = others.find((o) => o.body === body);
  const label = BODY_LABELS[body].toLowerCase();
  return twin ? `${twin.name} is ${/^[aeiou]/.test(label) ? 'an' : 'a'} ${label} too` : null;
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

/** One companion as the folded Companions header reads it: its own session's state and those of the sessions it started. */
export interface CompanionFoldInput {
  own: RowStatus | undefined;
  hasSession: boolean;
  started: ReadonlyArray<RowStatus | undefined>;
  /** It waits for your answer itself (`companionAsks`). */
  asks?: boolean;
  /** On a computer that is offline: counted, but its last state says nothing now. */
  offline?: boolean;
}

/** What the folded Companions header says: how many there are, and how many need you, work or have a new reply. */
export interface CompanionsFoldSummary {
  count: number;
  /** It, or a session it started, waits on you. */
  needsYou: number;
  /** It or a session it started is working, and nothing of it waits on you. */
  working: number;
  /** Its own chat has a reply you haven't read. */
  unread: number;
}

export function companionsFoldSummary(items: readonly CompanionFoldInput[]): CompanionsFoldSummary {
  const summary: CompanionsFoldSummary = { count: items.length, needsYou: 0, working: 0, unread: 0 };
  for (const item of items) {
    if (item.offline) continue;
    const state = companionRowState(item.own, item.hasSession, item.started.map((status, i) => ({ sessionId: String(i), title: '', status })), item.asks);
    if (state.status === 'needs-you') summary.needsYou++;
    else if (item.hasSession && (item.own === 'running' || item.started.some((s) => s === 'running' || s === 'background'))) summary.working++;
    if (state.unread) summary.unread++;
  }
  return summary;
}
