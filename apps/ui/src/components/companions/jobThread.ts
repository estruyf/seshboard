import { jobStatusWord, liveLine, liveStepOf, type ImageAttachment, parseAgentMessage, parseCompanionReply, parseSessionUpdate, type CatchUp, type CompanionRelay, type JobFilterState, type LiveStep } from '@seshboard/protocol/client';
import type { DisplayItem, RenderItem } from '../transcript/displayItems.ts';
import type { ReplySend } from './companionReplyState.ts';
import type { RowStatus } from '../../state/sidebarRows.ts';

/*
 * A job's thread is the session itself (#424, board 16): its own transcript in a compact form, the last turn or two
 * with "Show earlier", a live "now" row while it works, and the line that says where the job started. Pure, so tests
 * import it.
 */

/** How many turns the thread shows when it opens; "Show earlier" adds this many again. */
export const THREAD_TURNS = 2;

/** A message that starts one of the session's turns: yours, a command, or one another session sent. */
const startsTurn = (item: RenderItem) => (item.kind === 'user' && !item.subagent) || item.kind === 'command';

/**
 * The thread's items: the last `turns` turns of the session, in full, and how many earlier turns "Show earlier" holds.
 * The last turn always shows whole (its summary, its question): it is never folded behind "Show earlier".
 */
export function compactThread<T extends RenderItem>(items: readonly T[], turns: number): { items: T[]; earlier: number } {
  // A turn starts at each of its messages; what comes before the first one belongs to it.
  const starts = items.flatMap((item, index) => (index > 0 && startsTurn(item) ? [index] : []));
  const count = starts.length + 1;
  const keep = Math.max(1, Math.floor(turns));
  if (count <= keep) return { items: [...items], earlier: 0 };
  return { items: items.slice(starts[starts.length - keep]!), earlier: count - keep };
}

/** The step a session is on now, as the thread's "now" row says it, or null when it isn't working. */
export interface LiveRow {
  /** "Editing sso/redirect.ts…", "Thinking…", "Working…". */
  text: string;
  /** When the turn started (your last message), for "for 2m 10s"; null when unknown. */
  since: number | null;
}

/**
 * The live "now" row: what the session does while it works (`liveLine`, the same words as its card), from the call its
 * host says it is in (`step`), else the call its transcript left open. Null unless it runs: waiting for you shows its
 * card instead.
 */
export function liveRow(input: { status: RowStatus | undefined; items: readonly DisplayItem[]; step: LiveStep | null | undefined }): LiveRow | null {
  if (input.status !== 'running') return null;
  let since: number | null = null;
  let open: Extract<DisplayItem, { kind: 'tool' }> | null = null;
  for (let i = input.items.length - 1; i >= 0; i--) {
    const item = input.items[i]!;
    if (!open && item.kind === 'tool' && !item.subagent && item.result === null) open = item;
    if (startsTurn(item)) {
      since = item.at;
      break;
    }
  }
  const text = `${liveLine({ step: input.step ?? (open ? liveStepOf(open.name, open.input) : null) })}…`;
  return { text, since };
}

/**
 * A prompt of the session's that you sent from its thread (a relay with no quote): it gets "You, from this thread".
 * Matched by its words, written after the relay went (it may have waited in Up next).
 */
export function fromThread(item: RenderItem, relays: readonly CompanionRelay[], sessionId: string): boolean {
  if (item.kind !== 'user' || item.subagent || item.peer) return false;
  const text = item.text.trim();
  return relays.some((r) => r.sessionId === sessionId && r.quoteKey === '' && r.text.trim() === text && (item.at === null || item.at >= r.at - 5_000));
}

/** The message a job started from, as the thread's pinned line says it. */
export interface StartedFrom {
  /** Its key in the companion's chat: See scrolls the overview to it. */
  key: string;
  /** Yours ("from your message"), or another one's (a session's report, the companion's own look). */
  yours: boolean;
  /** Its first line, cut short. */
  excerpt: string;
}

const excerptOf = (text: string, max = 80): string => {
  const line = text.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

/**
 * Where a job started (`jobStarts`): the message that began the turn in which the companion started it, with its first
 * line. Null when the chat doesn't hold it (yet).
 */
export function startedFrom(items: readonly RenderItem[], starts: ReadonlyMap<string, string>, job: string): StartedFrom | null {
  const key = starts.get(job);
  if (!key) return null;
  const item = items.find((i) => i.key === key);
  if (!item) return null;
  if (item.kind === 'command') return { key, yours: true, excerpt: excerptOf(`${item.name} ${item.args}`) };
  if (item.kind !== 'user') return null;
  if (item.peer) return { key, yours: false, excerpt: excerptOf(item.text) };
  const reply = parseCompanionReply(item.text);
  const yours = !parseSessionUpdate(item.text) && !parseAgentMessage(item.text);
  return { key, yours, excerpt: excerptOf(reply ? reply.text : item.text) };
}

/** "Started by Nova from your message", or "Started by Nova" when it began from something else. */
export const startedLine = (companion: string, from: StartedFrom | null): string => (from?.yours ? `Started by ${companion} from your message:` : `Started by ${companion}`);

/** Where a job's thread sends: the session by default, or the companion for the companions listed (`companionThreadAskCompanion`). */
export const threadTargetOf = (askCompanion: readonly string[], companionId: string | null): 'session' | 'companion' => (companionId && askCompanion.includes(companionId) ? 'companion' : 'session');

/** The list with this companion's choice remembered. */
export function withThreadTarget(askCompanion: readonly string[], companionId: string, target: 'session' | 'companion'): string[] {
  return target === 'companion' ? [...new Set([...askCompanion, companionId])] : askCompanion.filter((c) => c !== companionId);
}

/** A job's state in words on its card, its thread's header, its echo and its chip: a finished job you haven't read is In review. */
export function jobCardWord(job: { state: JobFilterState; followUp?: boolean; status?: string | null }): string {
  if (job.state === 'review' && !(job.followUp && job.status !== 'unread')) return 'In review';
  // Board 16: a job at work says Running, as its panel group does (In background says more, so it stays).
  if (job.state === 'running' && job.status !== 'background') return 'Running';
  return jobStatusWord({ state: job.state, followUp: job.followUp ?? false, status: job.status ?? null });
}

/** The tests of the turn, as the card adds them: "2 tests failing", "Tests pass", or nothing. */
function testsLine(card: Pick<CatchUp, 'signals'> | null): string | null {
  const tests = card?.signals.tests;
  if (tests?.state === 'failed') return tests.failed ? `${tests.failed} ${tests.failed === 1 ? 'test' : 'tests'} failing` : 'Tests failing';
  if (tests?.state === 'passed') return 'Tests pass';
  return null;
}

/**
 * A job card's line (board 16), from the session itself and never from the companion's write-up: while it runs, its
 * live line (`liveLine`); once its turn ends, the first line of its own end-of-turn summary (`CatchUp.did`), or what it needs when it
 * waits for you, with its tests. `fallback` (its note, or what it was asked) when it has no summary yet.
 */
export function jobCardLine(input: { state: JobFilterState; status: RowStatus | undefined; live: string | null; card: Pick<CatchUp, 'state' | 'did' | 'need' | 'signals'> | null; fallback: string | null }): string {
  const { card } = input;
  if (input.state === 'running') return input.live ?? 'Working';
  const did = card?.did.map((l) => l.trim()).find(Boolean) ?? null;
  if (input.status === 'error' || card?.state === 'error') return did ? `Failed · ${did}` : 'It stopped with an error';
  if (input.state === 'needs-you' || card?.state === 'waiting') {
    const need = card?.need.title.trim() || card?.need.text.trim();
    if (need) return need;
  }
  const line = did ?? input.fallback ?? 'Started';
  const tests = testsLine(card);
  return tests ? `${line} · ${tests}` : line;
}

/**
 * What the thread hands the session view's read rule (`useMarkRead`): the session's summary once it has loaded and you
 * are at its end (its last turn always shows), else nothing, so it stays unread. Seeing its card is never reading it.
 */
export function threadReadSummary<S extends { unread: boolean; updatedAt: number }>(view: { loaded: boolean; atEnd: boolean; summary: S | null }): { unread: boolean; updatedAt: number } | null {
  return view.loaded && view.atEnd && view.summary ? { unread: view.summary.unread, updatedAt: view.summary.updatedAt } : null;
}

/**
 * What sending from a job's thread calls (board 16): `companions.relay` with your words and pictures to the session (your
 * prompt there, kept for the companion), or the companion's own chat with the prompt about the job and the pictures.
 */
export function threadCall(companionId: string, out: ReplySend, attachments: readonly ImageAttachment[]): { kind: 'relay'; params: { id: string; sessionId: string; text: string; attachments: ImageAttachment[] } } | { kind: 'companion'; prompt: string; attachments: ImageAttachment[] } {
  if (out.kind === 'session') return { kind: 'relay', params: { id: companionId, sessionId: out.sessionId, text: out.text, attachments: [...attachments] } };
  return { kind: 'companion', prompt: out.prompt, attachments: [...attachments] };
}

/** The longest quote Reply puts in the thread's box, before "…". */
export const REPLY_QUOTE_MAX = 200;

/**
 * Reply on the session's final message in its thread (board 16): the box sends to the session, with that message's
 * first line quoted at its end (the composer's Quote in reply). This is how you answer a summary now.
 */
export function sessionReply(message: string): { target: 'session'; quote: string } {
  const line = message.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  return { target: 'session', quote: line.length > REPLY_QUOTE_MAX ? `${line.slice(0, REPLY_QUOTE_MAX - 1).trimEnd()}…` : line };
}

/** The key of the session's final message in the thread (the last of its agent's own text), or null. */
export function finalMessageKey(items: readonly RenderItem[]): string | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (item.kind === 'text' && !item.subagent) return item.key;
    if (startsTurn(item)) return null;
  }
  return null;
}

/**
 * The queued messages of a job's session that you sent from its thread: each relay (`quoteKey` empty: written in the
 * thread) claims the first unclaimed message with its words, queued from a little before it on. The rest came from the
 * session view, the phone or elsewhere, and show without the label.
 */
export function queuedFromThread(queue: readonly { id: string; text: string; createdAt: number }[], relays: readonly CompanionRelay[], sessionId: string): Set<string> {
  const out = new Set<string>();
  for (const relay of relays) {
    if (relay.sessionId !== sessionId || relay.quoteKey !== '') continue;
    const text = relay.text.trim();
    const match = queue.find((m) => !out.has(m.id) && m.text.trim() === text && m.createdAt >= relay.at - 5_000);
    if (match) out.add(match.id);
  }
  return out;
}
