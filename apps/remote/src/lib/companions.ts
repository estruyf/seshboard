import { companionPanel, faceSvg, facePaint, isCompanionBody, isCompanionColor, parseAgentMessage, parseCompanionReply, parseSessionUpdate, sessionPanelStatus } from '@seshboard/protocol/remote-client';
import type { AvatarState, ChatSide, JobItem, PanelSession, PanelStatus, RemoteCompanion, RemoteCompanionAsk, RemoteMessage, RemoteSessions, StartedLike } from '@seshboard/protocol/remote-client';
import type { TranscriptItem } from './steps.ts';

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
};

const keyOf = (computer: string, id: string) => `${computer}:${id}`;

/** Every computer's companions, in the order the computers were paired, each in its computer's order. */
export function listCompanions(computers: ReadonlyArray<{ id: string; sessions: Pick<RemoteSessions, 'companions'> }>): ListedCompanion[] {
  return computers.flatMap(({ id: computer, sessions }) =>
    (sessions.companions ?? []).map((c) => ({ ...c, computer, key: keyOf(computer, c.id), sessionKey: c.sessionId ? keyOf(computer, c.sessionId) : null, startedKeys: c.started.map((s) => keyOf(computer, s)) })),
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

/** The line under its name: "Paused", "2 working · 1 needs you", "Working" or "Idle". */
export function companionLine(companion: Pick<RemoteCompanion, 'state' | 'paused' | 'working' | 'needsYou' | 'sessionId'>): string {
  const parts = [companion.working ? `${companion.working} working` : null, companion.needsYou ? `${companion.needsYou} need${companion.needsYou === 1 ? 's' : ''} you` : null].filter(Boolean);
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
export type ActivityState = 'waiting' | 'review' | 'failed' | 'working' | 'done';
export const ACTIVITY_WORD: Record<ActivityState, string> = { waiting: 'Needs you', review: 'To review', failed: 'Failed', working: 'Working', done: 'Done' };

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
}

/** A companion's panel on the phone (#424, board 8): Needs you, Running and Done today, as on the computer. */
export interface CompanionPanelView {
  /** Its own chat, when a question or an approval waits there. */
  ownAsks: boolean;
  needs: PanelRow[];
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
type ListedSession = { id: string; title: string; projectName: string; status: string; unread?: boolean; updatedAt: number };

/** What a companion started, and how each is doing, from its computer's list (`companionPanelView`, `phoneJobItems`). */
function startedWorld(companion: Pick<ListedCompanion, 'computer' | 'startedKeys' | 'startedSessions'>, sessions: readonly ListedSession[]) {
  const byKey = new Map(sessions.map((s) => [s.id, s]));
  const elsewhere = new Map<string, NonNullable<NonNullable<ListedCompanion['startedSessions']>[number]['computer']>>();
  const started: StartedLike[] = [];
  if (companion.startedSessions) {
    for (const s of companion.startedSessions) {
      const key = keyOf(companion.computer, s.id);
      if (s.computer) elsewhere.set(key, s.computer);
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
  const updatedAtOf = (key: string) => (elsewhere.has(key) ? (elsewhere.get(key)!.updatedAt ?? null) : (byKey.get(key)?.updatedAt ?? null));
  return { byKey, elsewhere, started, statusOf, updatedAtOf };
}

export function companionPanelView(
  companion: Pick<ListedCompanion, 'computer' | 'sessionKey' | 'startedKeys' | 'startedSessions'>,
  sessions: readonly ListedSession[],
  prompts: ReadonlyArray<{ sessionId: string }>,
  now: number,
): CompanionPanelView {
  const { byKey, elsewhere, started, statusOf, updatedAtOf } = startedWorld(companion, sessions);
  const requests = prompts.map((p, i) => ({ requestId: String(i), sessionId: p.sessionId, toolName: '', input: null, createdAt: 0 }));
  const sections = companionPanel({ sessionId: companion.sessionKey, started }, statusOf, updatedAtOf, requests, now);
  const row = (s: PanelSession): PanelRow => {
    const there = elsewhere.get(s.sessionId);
    const listed = byKey.get(s.sessionId);
    return {
      key: s.sessionId,
      title: listed?.title ?? s.title,
      projectName: s.projectRoot,
      state: stateOf(s.status),
      computer: there ? { name: there.name, offline: there.offline } : null,
      openKey: !there && listed ? s.sessionId : null,
    };
  };
  const needs = sections.needs.map(row);
  const running = sections.running.map(row);
  const doneToday = sections.doneToday.map(row);
  const ownAsks = sections.own.length > 0;
  const waiting = needs.filter((r) => r.state === 'waiting').length + (ownAsks ? 1 : 0);
  const review = needs.filter((r) => r.state === 'review').length;
  const failed = needs.filter((r) => r.state === 'failed').length;
  const parts = [running.length ? `${running.length} working` : null, waiting ? `${waiting} waiting for you` : null, review ? `${review} to review` : null, failed ? `${failed} failed` : null].filter(Boolean);
  return { ownAsks, needs, running, doneToday, line: parts.length ? parts.join(' · ') : started.length ? 'Nothing running' : 'No sessions yet' };
}

/** "on mystic", or "on mystic, offline": where a session it started on another computer runs. */
export const computerLabel = (computer: { name: string; offline: boolean }): string => `on ${computer.name}${computer.offline ? ', offline' : ''}`;

/** The face a companion shows on the phone: its state there (`needs-you`, `working`, `idle`) as the desktop's priority has it. */
export function phoneFace(c: Pick<RemoteCompanion, 'state'>): 'question' | 'working' | 'idle' {
  return c.state === 'needs-you' ? 'question' : c.state === 'working' ? 'working' : 'idle';
}

/**
 * A companion's 32px face as an image's address: drawn by the protocol's builder (the desktop's drawing), from its body
 * and palette colour only, so it is never markup on the page. Null for one with the plain initial, or from a computer
 * before faces.
 */
export function faceImage(c: Pick<RemoteCompanion, 'appearance' | 'body' | 'color' | 'state'>, dark: boolean): string | null {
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

// --- Its chat as a chat, and its jobs (#424, boards 11 and 12) ---------------------------------------------------------

/** The message box's words in a companion's chat: "Message Nova", or "Message Nova about this job" in a thread. */
export const phoneChatPlaceholder = (name: string, thread: boolean): string => `Message ${name}${thread ? ' about this job' : ''}`;

const messageText = (message: RemoteMessage) => message.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n');

/**
 * Where a row of a companion's chat sits: yours on the right (your messages and replies, a question you asked, a reply
 * sent straight to a session), a session update or a session's message as a card under its column, a notice across the
 * middle, and the rest (its text, its tool calls) in its column.
 */
export function phoneChatSide(row: { kind: 'item'; item: TranscriptItem } | { kind: 'ask' } | { kind: 'relay' }): ChatSide {
  if (row.kind !== 'item') return 'you';
  const item = row.item;
  if (item.kind === 'notice') return 'center';
  if (item.kind !== 'message') return 'companion';
  const text = messageText(item.message);
  const sent = parseCompanionReply(text)?.text ?? text;
  return parseSessionUpdate(sent) || parseAgentMessage(sent) ? 'update' : 'you';
}

/** The tool names in a run of calls, for its folded line (`toolSummary`). */
export const phoneToolNames = (item: TranscriptItem): string[] => (item.kind === 'run' ? item.steps.flatMap((s) => (s.type === 'tool_use' ? [s.name] : [])) : []);

/**
 * Every job a companion started, for the job row and Jobs ▾ on the phone (board 13), with the computer's rules: what
 * waits on a prompt is Needs you whatever its list says. Ids as the chat's job tags have them (no computer's key).
 */
export function phoneJobItems(companion: Pick<ListedCompanion, 'computer' | 'startedKeys' | 'startedSessions'>, sessions: readonly ListedSession[], prompts: ReadonlyArray<{ sessionId: string }>): JobItem[] {
  const { byKey, started, statusOf, updatedAtOf } = startedWorld(companion, sessions);
  const asking = new Set(prompts.map((p) => p.sessionId));
  const prefix = `${companion.computer}:`;
  return started.map((s) => ({
    id: s.sessionId.startsWith(prefix) ? s.sessionId.slice(prefix.length) : s.sessionId,
    title: byKey.get(s.sessionId)?.title ?? s.title,
    project: s.projectRoot,
    status: asking.has(s.sessionId) ? 'needs-you' : statusOf(s.sessionId),
    at: updatedAtOf(s.sessionId) ?? s.startedAt,
  }));
}
