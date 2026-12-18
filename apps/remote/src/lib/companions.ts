import { companionPanel, faceSvg, facePaint, isCompanionBody, isCompanionColor, sessionPanelStatus } from '@seshboard/protocol/remote-client';
import type { AvatarState, PanelSession, PanelStatus, RemoteCompanion, RemoteCompanionAsk, RemoteSessions, StartedLike } from '@seshboard/protocol/remote-client';

/*
 * Companions (#424) on the phone: the strip on Home, the group at the top of the drawer, "Started by Nova" and the
 * name on a Needs you card. Pure, with tests. Keys are the list's (`listKey`): a computer's id, then its own id.
 */

/** A companion with its computer, and its own session's key and those of the sessions it started. */
export type ListedCompanion = RemoteCompanion & {
  computer: string;
  /** Its key in the list (the computer's id and its own). */
  key: string;
  /** Its own session's key; null until it has one. */
  sessionKey: string | null;
  startedKeys: string[];
  /** Its chat has something you haven't read: a reply, or a card it put there on its own (its brief, an event). */
  unread: boolean;
};

const keyOf = (computer: string, id: string) => `${computer}:${id}`;

/** Every computer's companions, in the order the computers were paired, each in its computer's order. */
export function listCompanions(computers: ReadonlyArray<{ id: string; sessions: Pick<RemoteSessions, 'companions'> & Partial<Pick<RemoteSessions, 'sessions'>> }>): ListedCompanion[] {
  return computers.flatMap(({ id: computer, sessions }) =>
    (sessions.companions ?? []).map((c) => ({ ...c, computer, key: keyOf(computer, c.id), sessionKey: c.sessionId ? keyOf(computer, c.sessionId) : null, startedKeys: c.started.map((s) => keyOf(computer, s)), unread: !!c.sessionId && !!sessions.sessions?.some((s) => s.id === c.sessionId && s.unread) })),
  );
}

/** The keys of the companions' own sessions: the strip shows them, the session list leaves them out. */
export const companionSessionKeys = (companions: readonly ListedCompanion[]): Set<string> => new Set(companions.flatMap((c) => (c.sessionKey ? [c.sessionKey] : [])));

const RANK: Record<RemoteCompanion['state'], number> = { 'needs-you': 0, working: 1, idle: 2 };

/** The strip's order: what needs you first, then what works, then the rest; a paused one last. Otherwise as listed. */
export function stripOrder<C extends Pick<RemoteCompanion, 'state' | 'paused'>>(companions: readonly C[]): C[] {
  return companions
    .map((c, i) => ({ c, i }))
    .sort((a, b) => Number(a.c.paused) - Number(b.c.paused) || RANK[a.c.state] - RANK[b.c.state] || a.i - b.i)
    .map(({ c }) => c);
}

/**
 * The badge on a companion's chip: the questions waiting on you in its own session and in the sessions it started, and
 * its new suggestions.
 */
export function companionBadge(companion: Pick<ListedCompanion, 'sessionKey' | 'startedKeys' | 'suggestions'>, prompts: ReadonlyArray<{ sessionId: string }>): number {
  const mine = new Set([...(companion.sessionKey ? [companion.sessionKey] : []), ...companion.startedKeys]);
  return prompts.filter((p) => mine.has(p.sessionId)).length + (companion.suggestions?.length ?? 0);
}

/** The line under its name: "Paused", "Needs you · 2 working", "New reply", "2 working · 1 needs you", "Working" or "Idle". */
export function companionLine(companion: Pick<RemoteCompanion, 'state' | 'paused' | 'working' | 'needsYou' | 'sessionId' | 'asks'> & { unread?: boolean }): string {
  const parts = [companion.asks ? 'Needs you' : companion.unread ? 'New reply' : null, companion.working ? `${companion.working} working` : null, companion.needsYou ? `${companion.needsYou} need${companion.needsYou === 1 ? 's' : ''} you` : null].filter(Boolean);
  const state = parts.length ? parts.join(' · ') : !companion.sessionId ? 'Not started' : companion.state === 'working' ? 'Working' : companion.state === 'needs-you' ? 'Needs you' : 'Idle';
  return companion.paused ? `Paused · ${state}` : state;
}

/** The companion whose own session this is, by its key. */
export const companionOwning = <C extends Pick<ListedCompanion, 'sessionKey'>>(companions: readonly C[], key: string): C | null => companions.find((c) => c.sessionKey === key) ?? null;

/** The companion that started a session, by its key: "Started by Nova". */
export const companionStarting = <C extends Pick<ListedCompanion, 'startedKeys'>>(companions: readonly C[], key: string): C | null => companions.find((c) => c.startedKeys.includes(key)) ?? null;

/** The companion a Needs you card names: the one whose session asks, or the one that started it. */
export const companionOfPrompt = <C extends Pick<ListedCompanion, 'sessionKey' | 'startedKeys'>>(companions: readonly C[], sessionKey: string): C | null => companionOwning(companions, sessionKey) ?? companionStarting(companions, sessionKey);

/** How a session a companion started is doing, in its panel: the app's sections and words. */
export type ActivityState = 'waiting' | 'review' | 'follow-up' | 'failed' | 'working' | 'done';
export const ACTIVITY_WORD: Record<ActivityState, string> = { waiting: 'Needs you', review: 'To review', 'follow-up': 'Follow up', failed: 'Failed', working: 'Working', done: 'Done' };

/** A session in a companion's panel on the phone. */
export interface PanelRow {
  key: string;
  title: string;
  projectName: string;
  state: ActivityState;
  /** The paired computer it runs on, as the companion's computer names it, for one started there ("on mystic"). */
  computer: { name: string; offline: boolean } | null;
  /** Its key in this computer's list, to open it; null for one on another computer, which this list doesn't hold. */
  openKey: string | null;
  /** What it still has pending, under To follow up ("Uncommitted changes"); null elsewhere. */
  followUp: string | null;
}

/** A companion's panel on the phone (#424, board 8): Needs you, To review, To follow up, Running and Done today, as on the computer. */
export interface CompanionPanelView {
  /** Its own chat, when a question or an approval waits there. */
  ownAsks: boolean;
  needs: PanelRow[];
  /** Finished and not read yet. */
  toReview: PanelRow[];
  /** Read, with work still pending (its computer's `followUp`). */
  toFollowUp: PanelRow[];
  running: PanelRow[];
  doneToday: PanelRow[];
  /** The bar's line: "1 working · 2 waiting for you". */
  line: string;
}

const stateOf = (status: PanelStatus | undefined): ActivityState =>
  status === 'needs-you' ? 'waiting' : status === 'unread' ? 'review' : status === 'error' ? 'failed' : status === 'running' || status === 'background' ? 'working' : 'done';

/**
 * A companion's panel on the phone, sorted by the app's own rules (`companionPanel`), from its computer's list. Keys are
 * the list's (`<computer>:<id>`). With `startedSessions` (`REMOTE_FEATURE_COMPANION_PANEL`) it lists every session it
 * started, those on other paired computers too, with their last state there; from an older computer only those the
 * list holds.
 */
export function companionPanelView(
  companion: Pick<ListedCompanion, 'computer' | 'sessionKey' | 'startedKeys' | 'startedSessions'>,
  sessions: ReadonlyArray<{ id: string; title: string; projectName: string; status: string; unread?: boolean; updatedAt: number }>,
  prompts: ReadonlyArray<{ sessionId: string }>,
  now: number,
): CompanionPanelView {
  const byKey = new Map(sessions.map((s) => [s.id, s]));
  const elsewhere = new Map<string, NonNullable<NonNullable<ListedCompanion['startedSessions']>[number]['computer']>>();
  const started: StartedLike[] = [];
  // What each job here still has pending, as its computer says (`followUp`), and when one was marked Done (`doneAt`).
  const pending = new Map<string, string>();
  const doneAt = new Map<string, number>();
  if (companion.startedSessions) {
    for (const s of companion.startedSessions) {
      const key = keyOf(companion.computer, s.id);
      if (s.computer) elsewhere.set(key, s.computer);
      if (s.followUp) pending.set(key, s.followUp.label);
      if (typeof s.doneAt === 'number') doneAt.set(key, s.doneAt);
      started.push({ sessionId: key, title: s.title, projectRoot: s.computer?.projectName ?? byKey.get(key)?.projectName ?? '', startedAt: s.startedAt });
    }
  } else {
    // An older computer: only ids, so only what its list holds, dated by its last change.
    for (const key of companion.startedKeys) {
      const s = byKey.get(key);
      if (s) started.push({ sessionId: key, title: s.title, projectRoot: s.projectName, startedAt: s.updatedAt });
    }
  }
  const statusOf = (key: string): PanelStatus | undefined => {
    const there = elsewhere.get(key);
    if (there) return there.status === null ? (there.asking ? 'needs-you' : undefined) : sessionPanelStatus({ status: there.status, unread: there.unread }, there.asking);
    const s = byKey.get(key);
    return s ? sessionPanelStatus(s, false) : undefined;
  };
  // Marked Done: then, so Done today lists a job closed today.
  const updatedAtOf = (key: string) => {
    const at = elsewhere.has(key) ? (elsewhere.get(key)!.updatedAt ?? null) : (byKey.get(key)?.updatedAt ?? null);
    const done = doneAt.get(key);
    return done === undefined ? at : Math.max(at ?? 0, done);
  };
  const requests = prompts.map((p, i) => ({ requestId: String(i), sessionId: p.sessionId, toolName: '', input: null, createdAt: 0 }));
  const sections = companionPanel({ sessionId: companion.sessionKey, started }, statusOf, updatedAtOf, requests, now, (key) => (doneAt.has(key) ? 'done' : pending.has(key) ? 'follow-up' : null));
  const row = (s: PanelSession, followUp = false): PanelRow => {
    const there = elsewhere.get(s.sessionId);
    const listed = byKey.get(s.sessionId);
    return {
      key: s.sessionId,
      title: listed?.title ?? s.title,
      projectName: s.projectRoot,
      state: followUp ? 'follow-up' : stateOf(s.status),
      computer: there ? { name: there.name, offline: there.offline } : null,
      openKey: !there && listed ? s.sessionId : null,
      followUp: followUp ? (pending.get(s.sessionId) ?? null) : null,
    };
  };
  const needs = sections.needs.map((s) => row(s));
  const toReview = sections.toReview.map((s) => row(s));
  const toFollowUp = sections.toFollowUp.map((s) => row(s, true));
  const running = sections.running.map((s) => row(s));
  // Marked Done while unread: Done, not To review.
  const doneToday = sections.doneToday.map((s) => ({ ...row(s), ...(doneAt.has(s.sessionId) ? { state: 'done' as const } : {}) }));
  const ownAsks = sections.own.length > 0;
  const waiting = needs.filter((r) => r.state === 'waiting').length + (ownAsks ? 1 : 0);
  const review = toReview.length;
  const failed = needs.filter((r) => r.state === 'failed').length;
  const parts = [running.length ? `${running.length} working` : null, waiting ? `${waiting} waiting for you` : null, review ? `${review} to review` : null, toFollowUp.length ? `${toFollowUp.length} to follow up` : null, failed ? `${failed} failed` : null].filter(Boolean);
  return { ownAsks, needs, toReview, toFollowUp, running, doneToday, line: parts.length ? parts.join(' · ') : started.length ? 'Nothing running' : 'No sessions yet' };
}

/** "on mystic", or "on mystic, offline": where a session it started on another computer runs. */
export const computerLabel = (computer: { name: string; offline: boolean }): string => `on ${computer.name}${computer.offline ? ', offline' : ''}`;

/** The face a companion shows on the phone: its state there (`needs-you`, `working`, `idle`), or done with news you haven't read, as the desktop's priority has it. */
export function phoneFace(c: Pick<RemoteCompanion, 'state'> & { unread?: boolean }): 'question' | 'working' | 'done' | 'idle' {
  return c.state === 'needs-you' ? 'question' : c.state === 'working' ? 'working' : c.unread ? 'done' : 'idle';
}

/**
 * A companion's 32px face as an image's address: drawn by the protocol's builder (the desktop's drawing), from its body
 * and palette colour only, so it is never markup on the page. Null for one with the plain initial, or from a computer
 * before faces.
 */
export function faceImage(c: Pick<RemoteCompanion, 'appearance' | 'body' | 'color' | 'state'> & { unread?: boolean }, dark: boolean): string | null {
  if (c.appearance !== 'face' || !isCompanionBody(c.body) || !isCompanionColor(c.color)) return null;
  return `data:image/svg+xml;utf8,${encodeURIComponent(faceSvg(c.body, phoneFace(c), 32, facePaint(c.color, dark)))}`;
}

/*
 * `@Nova …` in a session (#424): your question and the companion's box, apart from the transcript, where you asked.
 */

/** The face its box shows: done eyes for an answer, error eyes when it failed, working while it works. */
export const ASK_FACE: Record<RemoteCompanionAsk['state'], AvatarState> = { waiting: 'working', working: 'working', answered: 'done', failed: 'error', stopped: 'idle' };

/** What the box says while there is no answer to show (null: the answer is the content). As on the computer. */
export function askLine(ask: Pick<RemoteCompanionAsk, 'state' | 'answer' | 'error'>, name: string): string | null {
  switch (ask.state) {
    case 'waiting':
      return `${name} will get to it after its current turn`;
    case 'working':
      return `${name} is on it…`;
    case 'failed':
      return `${name} couldn't answer: ${ask.error ?? 'something went wrong.'}`;
    case 'stopped':
      return `${name} stopped before answering.`;
    case 'answered':
      return ask.answer?.trim() ? null : `${name} finished without an answer.`;
  }
}

/** A row of the conversation: one of the transcript's items, or a question you asked a companion. */
export type ConversationRow<I> = { kind: 'item'; key: string; item: I } | { kind: 'ask'; key: string; ask: RemoteCompanionAsk };

/**
 * The transcript's items with the asks put in by time: each before the first item that came after it (an item's time is
 * its message's, by the key's uuid), the rest at the end. Items without a time stay where they are.
 */
export function withCompanionAsks<I extends { key: string }>(items: readonly I[], asks: readonly RemoteCompanionAsk[], timeOf: ReadonlyMap<string, number | null>): ConversationRow<I>[] {
  const rows: ConversationRow<I>[] = items.map((item) => ({ kind: 'item', key: item.key, item }));
  if (!asks.length) return rows;
  const out: ConversationRow<I>[] = [];
  const left = [...asks].sort((a, b) => a.at - b.at);
  for (const row of rows) {
    const at = timeOf.get(row.key.split(':')[0]!) ?? null;
    while (at !== null && left.length && left[0]!.at < at) {
      const ask = left.shift()!;
      out.push({ kind: 'ask', key: `companion-ask:${ask.id}`, ask });
    }
    out.push(row);
  }
  for (const ask of left) out.push({ kind: 'ask', key: `companion-ask:${ask.id}`, ask });
  return out;
}

/** A companion's 24px face in a state, as an image's address; null for one without a face (the initial is drawn). */
export function boxFaceImage(c: Pick<RemoteCompanion, 'appearance' | 'body' | 'color'>, state: AvatarState, dark: boolean): string | null {
  if (c.appearance !== 'face' || !isCompanionBody(c.body) || !isCompanionColor(c.color)) return null;
  return `data:image/svg+xml;utf8,${encodeURIComponent(faceSvg(c.body, state, 24, facePaint(c.color, dark)))}`;
}
