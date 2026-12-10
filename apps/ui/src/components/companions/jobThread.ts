import { jobStatusWord, parseAgentMessage, parseCompanionReply, parseSessionUpdate, toolStepLabel, type CatchUp, type CompanionRelay, type JobFilterState } from '@seshboard/protocol/client';
import type { DisplayItem, RenderItem } from '../transcript/displayItems.ts';
import type { StreamingBlock } from '../../state/streamingStore.ts';
import type { RowStatus } from '../../state/sidebarRows.ts';
import { usingLabel } from '../transcript/workingLabel.ts';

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
 * The live "now" row: what the session does while it works, from the same source as the session's own working line
 * (the call it is in, else what it streams). Null unless it runs: waiting for you shows its card instead.
 */
export function liveRow(input: { status: RowStatus | undefined; items: readonly DisplayItem[]; block: StreamingBlock | undefined; cwd: string | null }): LiveRow | null {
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
  const text = open ? `${toolStepLabel(open.name, open.input, input.cwd).present}…` : liveLine(input.block);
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
  return jobStatusWord({ state: job.state, followUp: job.followUp ?? false, status: job.status ?? null });
}

/** What a session's working line says now, from what it streams (the session view's own working line, `workingLabel`). */
export function liveLine(block: StreamingBlock | undefined): string {
  if (block?.kind === 'tool') return `${usingLabel(block.text)}…`;
  if (block?.kind === 'thinking') return 'Thinking…';
  return 'Working…';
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
 * live line; once its turn ends, the first line of its own end-of-turn summary (`CatchUp.did`), or what it needs when it
 * waits for you, with its tests. `fallback` (its note, or what it was asked) when it has no summary yet.
 */
export function jobCardLine(input: { state: JobFilterState; status: RowStatus | undefined; live: string | null; card: Pick<CatchUp, 'state' | 'did' | 'need' | 'signals'> | null; fallback: string | null }): string {
  const { card } = input;
  if (input.state === 'running') return input.live ?? 'Working…';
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
