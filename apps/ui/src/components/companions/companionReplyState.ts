import { enteredGroup, parseAgentMessage, parseCompanionReply, parseSessionUpdate, writeCompanionReply, type GroupEntries, type CompanionRelay, type CompanionReply, type ReplyJob, type ReplyTarget } from '@seshboard/protocol/client';
import type { CompanionRelayItem, DisplayItem, RenderItem } from '../transcript/displayItems.ts';
import type { JobFilterItem, JobFilterState } from '@seshboard/protocol/client';
import type { RowStatus } from '../../state/sidebarRows.ts';
import type { FollowUp, JobReview } from '../../state/jobReview.ts';

/*
 * Replies in a companion's chat (#424, board 10): what a reply quotes, what it sends, which items a job's chip shows,
 * the jobs the filter lists, and where a quote jumps to. Pure, so tests import it.
 */

/** Where a reply goes: to the companion (with its quote), or straight to the session a session update is about. */
export type ReplyRoute = 'companion' | 'session';

/** A reply being written: what it quotes, and where it goes. */
export interface ReplyDraft {
  to: ReplyTarget;
  /** It quotes a session update, so it may go straight to that session. */
  update: boolean;
  route: ReplyRoute;
  /** A reply about a job from the overview (its card's Reply): the job's lane colour, for the chip's square. */
  lane?: number;
  /** Written in a job's thread (board 16): to the session as your prompt (`route: 'session'`), or to the companion about the job. */
  thread?: true;
}

/** A message from a job's thread (board 16): it quotes nothing, and goes where the thread's switch says. */
export function threadDraft(job: ReplyJob, route: ReplyRoute): ReplyDraft {
  return { to: { key: null, who: 'you', job, excerpt: '' }, update: false, route, thread: true };
}

/**
 * A reply about a job, written in the overview's message box (its card's Reply): it quotes nothing, goes to the
 * companion tagged with the job (as from its thread), and shows in the overview too.
 */
export function jobReplyDraft(job: ReplyJob, lane: number): ReplyDraft {
  return { to: { key: null, who: 'you', job, excerpt: '' }, update: false, route: 'companion', lane };
}

/** A draft about a whole job (from its card), not a reply to one message. */
export const isJobReply = (draft: ReplyDraft): boolean => draft.to.key === null && draft.to.job !== null;

/** A relay as the chat shows it (`withTimed` merges it in by time). */
export const relayItem = (relay: CompanionRelay): CompanionRelayItem => ({ kind: 'companion-relay', key: `companion-relay:${relay.id}`, at: relay.at, relay });

const UPDATE_WORDS = { finished: 'finished its turn', failed: 'failed', waiting: 'waits for you' } as const;

/**
 * What replying to an item quotes, or null for an item you can't reply to (a tool run, a note, a subagent's text).
 * `job` is the item's job (`jobTags`), with its title.
 */
export function replyTargetOf(item: RenderItem, job: ReplyJob | null): { to: ReplyTarget; update: boolean } | null {
  if (item.kind === 'text') return item.subagent ? null : { to: { key: item.key, who: 'companion', job, excerpt: item.text }, update: false };
  if (item.kind !== 'user' || item.subagent || item.peer) return null;
  const update = parseSessionUpdate(item.text);
  if (update) {
    const excerpt = `${update.title} ${UPDATE_WORDS[update.end]}. ${update.lines.join(' ')}`;
    return { to: { key: item.key, who: 'companion', job: job ?? { sessionId: update.sessionId, title: update.title }, excerpt }, update: true };
  }
  const message = parseAgentMessage(item.text);
  if (message) return { to: { key: item.key, who: 'companion', job, excerpt: message.text }, update: false };
  const reply = parseCompanionReply(item.text);
  return { to: { key: item.key, who: 'you', job, excerpt: reply ? reply.text : item.text }, update: false };
}

/** A reply as the strip says it: "Replying to Nova" or "Replying to you", and the message box's placeholder. */
export function replyStrip(draft: ReplyDraft, companionName: string): { who: string; placeholder: string | null } {
  if (isJobReply(draft)) return { who: 'Reply about', placeholder: `Reply about ${draft.to.job!.title}` };
  const who = draft.to.who === 'you' ? 'Replying to you' : `Replying to ${companionName}`;
  return { who, placeholder: draft.to.job ? `Reply about ${draft.to.job.title}` : null };
}

/** What sending a reply does: a prompt to the companion with its quote, or your words straight to the session. */
export type ReplySend = { kind: 'companion'; prompt: string } | { kind: 'session'; sessionId: string; text: string; quote: { key: string; excerpt: string } | null };

export function replySend(draft: ReplyDraft, text: string): ReplySend {
  // From a job's thread: to the session as your prompt (the companion hears of it as a relay, without a turn), or to the
  // companion tagged with the job. Neither posts in the overview.
  if (draft.thread && draft.to.job) return draft.route === 'session' ? { kind: 'session', sessionId: draft.to.job.sessionId, text: text.trim(), quote: null } : { kind: 'companion', prompt: threadMessage(text, draft.to.job) };
  // About a whole job, from the overview: job-tagged like a thread message, and posted in the overview too.
  if (isJobReply(draft)) return { kind: 'companion', prompt: threadMessage(text, draft.to.job!, true) };
  if (draft.route === 'session' && draft.update && draft.to.job && draft.to.key !== null) return { kind: 'session', sessionId: draft.to.job.sessionId, text: text.trim(), quote: { key: draft.to.key, excerpt: draft.to.excerpt } };
  return { kind: 'companion', prompt: writeCompanionReply({ to: draft.to, text }) };
}

/**
 * A message to the companion about one job (its thread's "Ask Nova instead", or its card's Reply): about that job,
 * quoting nothing, so the companion reads which job and the chat tags it. `overview`: written in the overview's own box
 * (a card's Reply). A slash command goes as it is.
 */
export function threadMessage(text: string, job: ReplyJob, overview = false): string {
  if (text.trimStart().startsWith('/')) return text;
  return writeCompanionReply({ to: { key: null, who: 'you', job, excerpt: '' }, text, ...(overview ? { overview: true } : {}) });
}

/** A message that starts a turn (yours, or one Seshboard or a session sent). */
const startsTurn = (item: DisplayItem) => (item.kind === 'user' && !item.subagent) || item.kind === 'command';

/**
 * The companion's answers to your replies: its first text in the turn after a reply quotes that reply. By the answer's
 * key, the reply's key and what it says.
 */
export function answerQuotes(items: readonly DisplayItem[]): Map<string, { replyKey: string; reply: CompanionReply }> {
  const out = new Map<string, { replyKey: string; reply: CompanionReply }>();
  let open: { replyKey: string; reply: CompanionReply } | null = null;
  for (const item of items) {
    if (startsTurn(item)) {
      const reply = item.kind === 'user' && !item.peer ? parseCompanionReply(item.text) : null;
      open = reply ? { replyKey: item.key, reply } : null;
      continue;
    }
    if (open && item.kind === 'text' && !item.subagent) {
      out.set(item.key, open);
      open = null;
    }
  }
  return out;
}

/** The items of one job: those tagged with it, and the message that started it, in order. */
export function filterByJob<T extends { key: string }>(items: readonly T[], tagOf: (item: T) => string | null, job: string, startKey: string | null): T[] {
  return items.filter((item) => item.key === startKey || tagOf(item) === job);
}

/** A render item holds this item key (itself, or one of its activity group's). */
export const holdsKey = (item: RenderItem, key: string): boolean => item.key === key || (item.kind === 'activity' && item.items.some((i) => i.key === key));

/**
 * Where a quote jumps: its index in what shows, or what to do first. `filtered`: the job filter hides it (show All,
 * then jump); `missing`: the chat hasn't got it (loading, or it is gone).
 */
export function jumpTarget(shown: readonly RenderItem[], all: readonly RenderItem[], key: string): { index: number } | { filtered: true } | { missing: true } {
  const index = shown.findIndex((item) => holdsKey(item, key));
  if (index !== -1) return { index };
  return all.some((item) => holdsKey(item, key)) ? { filtered: true } : { missing: true };
}

/** ⌥↑ and ⌥↓ through the messages you can reply to: up from none is the last; down past the last is none again. */
export function stepHighlight(keys: readonly string[], current: string | null, direction: 'up' | 'down'): string | null {
  if (!keys.length) return null;
  const at = current === null ? -1 : keys.indexOf(current);
  if (direction === 'up') return at === -1 ? keys.at(-1)! : keys[Math.max(0, at - 1)]!;
  if (at === -1) return null;
  return at + 1 < keys.length ? keys[at + 1]! : null;
}

/** A job in the filter over the chat: what the shared filter needs, plus its folder and row status for the chip. */
export interface ChatJob extends JobFilterItem {
  root: string;
  status: RowStatus | undefined;
  /** Its lane colour (`JOB_LANES`). */
  lane: number;
  /** What it still has pending once read (`followUpOf`): the card says it, with a button for it. */
  pending: FollowUp | null;
}

/**
 * Where a job stands for the filter: waiting for you (a question, an approval, an error), to review (finished and not
 * read yet; `review` keeps a read one there: open now, or a follow-up), working, or done.
 */
export const jobStateOf = (status: RowStatus | undefined, review: JobReview = null): JobFilterState =>
  status === 'needs-you' || status === 'error' ? 'needs-you' : status === 'running' || status === 'background' ? 'running' : status === 'unread' || review ? 'review' : 'done';

/**
 * Every job the companion started, for the filter. `at` is when something last happened in it; `nameOf` names its
 * project; `reviewOf` its To review state (`useJobReviews`); `entries` pins when each entered its state (shared with
 * the panel, `jobGroupEntries`).
 */
export function chatJobs(
  started: ReadonlyArray<{ sessionId: string; title: string; projectRoot: string; startedAt: number; lane?: number }>,
  statusOf: (sessionId: string) => RowStatus | undefined,
  atOf: (sessionId: string) => number | null,
  nameOf: (root: string) => string,
  reviewOf: (sessionId: string) => { review: JobReview; followUp: FollowUp | null } | undefined = () => undefined,
  entries?: GroupEntries,
): ChatJob[] {
  return started.map((s) => {
    const status = statusOf(s.sessionId);
    const review = reviewOf(s.sessionId);
    const state = jobStateOf(status, review?.review ?? null);
    const at = atOf(s.sessionId) ?? s.startedAt;
    // When it entered its state, pinned (`enteredGroup`): the chips keep the panel's order while the jobs change.
    const since = entries ? enteredGroup(entries, s.sessionId, state, at) : undefined;
    return { id: s.sessionId, title: s.title, project: nameOf(s.projectRoot), root: s.projectRoot, status, state, at, startedAt: s.startedAt, ...(since !== undefined ? { since } : {}), lane: s.lane ?? 0, followUp: review?.review === 'follow-up', pending: review?.followUp ?? null };
  });
}

/** A job chip's state dot, in the state colours (AGENTS.md › Status colours). */
export const CHIP_DOT: Record<NonNullable<RowStatus> | 'none', string> = {
  'needs-you': 'bg-warn',
  running: 'bg-accent-ink',
  background: 'bg-ok',
  unread: 'bg-unread',
  error: 'bg-error',
  idle: 'bg-faint',
  none: 'bg-faint',
};
