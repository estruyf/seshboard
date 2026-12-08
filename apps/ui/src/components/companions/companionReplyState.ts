import { parseAgentMessage, parseCompanionReply, parseSessionUpdate, writeCompanionReply, type CompanionRelay, type CompanionReply, type ReplyJob, type ReplyTarget } from '@seshboard/protocol/client';
import type { CompanionRelayItem, DisplayItem, RenderItem } from '../transcript/displayItems.ts';
import type { RowStatus } from '../../state/sidebarRows.ts';

/*
 * Replies in a companion's chat (#424, board 10): what a reply quotes, what it sends, which items a job's chip shows,
 * the chips' order, and where a quote jumps to. Pure, so tests import it.
 */

/** Where a reply goes: to the companion (with its quote), or straight to the session a session update is about. */
export type ReplyRoute = 'companion' | 'session';

/** A reply being written: what it quotes, and where it goes. */
export interface ReplyDraft {
  to: ReplyTarget;
  /** It quotes a session update, so it may go straight to that session. */
  update: boolean;
  route: ReplyRoute;
}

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
  const who = draft.to.who === 'you' ? 'Replying to you' : `Replying to ${companionName}`;
  return { who, placeholder: draft.to.job ? `Reply about ${draft.to.job.title}` : null };
}

/** What sending a reply does: a prompt to the companion with its quote, or your words straight to the session. */
export type ReplySend = { kind: 'companion'; prompt: string } | { kind: 'session'; sessionId: string; text: string; quote: { key: string; excerpt: string } };

export function replySend(draft: ReplyDraft, text: string): ReplySend {
  if (draft.route === 'session' && draft.update && draft.to.job) return { kind: 'session', sessionId: draft.to.job.sessionId, text: text.trim(), quote: { key: draft.to.key, excerpt: draft.to.excerpt } };
  return { kind: 'companion', prompt: writeCompanionReply({ to: draft.to, text }) };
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

/** A job's chip above the chat. */
export interface JobChip {
  sessionId: string;
  title: string;
  projectRoot: string;
  status: RowStatus | undefined;
}

type ChipGroup = 'needs-you' | 'running' | 'done';
const groupOf = (status: RowStatus | undefined): ChipGroup => (status === 'needs-you' || status === 'unread' || status === 'error' ? 'needs-you' : status === 'running' || status === 'background' ? 'running' : 'done');
const ORDER: Record<ChipGroup, number> = { 'needs-you': 0, running: 1, done: 2 };

/**
 * The chips: what needs you, then what runs, then what finished today, newest first in each. A job older than today
 * shows only while the chat has items about it. `at` is when something last happened in it.
 */
export function jobChips(
  started: ReadonlyArray<{ sessionId: string; title: string; projectRoot: string; startedAt: number }>,
  statusOf: (sessionId: string) => RowStatus | undefined,
  atOf: (sessionId: string) => number | null,
  inView: ReadonlySet<string>,
  startOfToday: number,
): JobChip[] {
  return started
    .map((s) => ({ chip: { sessionId: s.sessionId, title: s.title, projectRoot: s.projectRoot, status: statusOf(s.sessionId) }, at: atOf(s.sessionId) ?? s.startedAt }))
    .filter(({ chip, at }) => groupOf(chip.status) !== 'done' || at >= startOfToday || inView.has(chip.sessionId))
    .sort((a, b) => ORDER[groupOf(a.chip.status)] - ORDER[groupOf(b.chip.status)] || b.at - a.at)
    .map(({ chip }) => chip);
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
