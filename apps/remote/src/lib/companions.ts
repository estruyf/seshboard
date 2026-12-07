import { faceSvg, facePaint, isCompanionBody, isCompanionColor } from '@seshboard/protocol/remote-client';
import type { AvatarState, RemoteCompanion, RemoteCompanionAsk, RemoteSessions } from '@seshboard/protocol/remote-client';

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

/** How a session a companion started is doing, in its Activity. */
export type ActivityState = 'working' | 'waiting' | 'done' | 'failed';
export const ACTIVITY_WORD: Record<ActivityState, string> = { working: 'Working', waiting: 'Waiting for you', done: 'Done', failed: 'Failed' };

/**
 * A companion's Activity on the phone (#424, section 7), from its computer's list: what it started (those the list has),
 * how each is doing, newest first, and the questions waiting in its chat or those sessions. `line` is the bar's.
 */
export function companionActivity(
  companion: Pick<ListedCompanion, 'sessionKey' | 'startedKeys'>,
  sessions: ReadonlyArray<{ id: string; title: string; projectName: string; status: string; updatedAt: number }>,
  prompts: ReadonlyArray<{ sessionId: string }>,
): { rows: Array<{ key: string; title: string; projectName: string; state: ActivityState }>; questions: string[]; line: string } {
  const byKey = new Map(sessions.map((s) => [s.id, s]));
  const rows = [...companion.startedKeys]
    .reverse()
    .flatMap((key) => {
      const s = byKey.get(key);
      if (!s) return [];
      const state: ActivityState = s.status === 'working' || s.status === 'background' ? 'working' : s.status === 'needs-you' ? 'waiting' : s.status === 'error' ? 'failed' : 'done';
      return [{ key, title: s.title, projectName: s.projectName, state }];
    });
  const mine = new Set([...(companion.sessionKey ? [companion.sessionKey] : []), ...companion.startedKeys]);
  const questions = [...new Set(prompts.filter((p) => mine.has(p.sessionId)).map((p) => p.sessionId))];
  const working = rows.filter((r) => r.state === 'working').length;
  const failed = rows.filter((r) => r.state === 'failed').length;
  const parts = [working ? `${working} working` : null, questions.length ? `${questions.length} waiting for you` : null, failed ? `${failed} failed` : null].filter(Boolean);
  return { rows, questions, line: parts.length ? parts.join(' · ') : rows.length ? 'Nothing running' : 'No sessions yet' };
}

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
