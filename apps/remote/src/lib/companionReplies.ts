import { parseAgentMessage, parseCompanionReply, parseSessionUpdate, writeCompanionReply, type CompanionReply, type RemoteMessage, type ReplyTarget } from '@seshboard/protocol/remote-client';
import type { TranscriptItem } from './steps.ts';

/*
 * Replies in a companion's chat on the phone (#424, board 10), as on the computer: which job each item is about, what
 * a reply quotes and sends, the companion's answer to a reply, the job chips and their filter, and the swipe that
 * starts a reply. Pure, with tests.
 */

const textOf = (message: RemoteMessage) => message.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n');

/** The tool's own name, without the MCP server's prefix. */
const toolName = (name: string) => {
  const at = name.lastIndexOf('__');
  return at < 0 ? name : name.slice(at + 2);
};
const SESSION_TOOLS = new Set(['message_session', 'read_session', 'wait_for_session']);

/** The job a message that starts a turn is about: a session update's, a reply's, or a started session's message. */
function startJob(message: RemoteMessage, started: readonly string[]): string | null {
  const text = textOf(message);
  const update = parseSessionUpdate(text);
  if (update) return update.sessionId;
  const reply = parseCompanionReply(text);
  if (reply) return reply.to.job?.sessionId ?? null;
  const from = parseAgentMessage(text);
  return from && !from.computer && started.includes(from.sessionId) ? from.sessionId : null;
}

/**
 * Each item's job by its key, by the computer's rules (`companionJobs.ts`): a session update, a reply about a job and a
 * started session's message have theirs; a start_session call the session it started; the companion's text in a turn
 * that one of those began, unless the turn touches another job; a turn your plain message began has none.
 */
export function phoneJobTags(items: readonly TranscriptItem[], started: readonly string[], results: ReadonlyMap<string, { text: string; isError: boolean }>): Map<string, string> {
  const tags = new Map<string, string>();
  let i = 0;
  while (i < items.length) {
    let end = i + 1;
    while (end < items.length && items[end]!.kind !== 'message') end++;
    const head = items[i]!;
    const first = head.kind === 'message' ? startJob(head.message, started) : null;
    if (first) tags.set(head.key, first);
    const touched = new Set<string>(first ? [first] : []);
    for (let j = i; j < end; j++) {
      const item = items[j]!;
      if (item.kind !== 'run') continue;
      for (const step of item.steps) {
        if (step.type !== 'tool_use') continue;
        const name = toolName(step.name);
        const result = results.get(step.id);
        if (name === 'start_session' && result && !result.isError) {
          const begun = started.find((id) => result.text.includes(id)) ?? /\bas session ([^\s,]+?)[.,]?(?:\s|$)/.exec(result.text)?.[1] ?? null;
          if (begun) {
            touched.add(begun);
            if (!tags.has(item.key)) tags.set(item.key, begun);
          }
        } else if (SESSION_TOOLS.has(name)) {
          const input = JSON.stringify(step.input ?? '');
          const other = started.find((id) => input.includes(id));
          if (other) touched.add(other);
        }
      }
    }
    if (first && touched.size === 1) for (let j = i + 1; j < end; j++) if (items[j]!.kind === 'text') tags.set(items[j]!.key, first);
    i = end;
  }
  return tags;
}

/** Each job's starting message: the one that began the turn where the companion started it. */
export function phoneJobStarts(items: readonly TranscriptItem[], tags: ReadonlyMap<string, string>): Map<string, string> {
  const starts = new Map<string, string>();
  let turn: string | null = null;
  for (const item of items) {
    if (item.kind === 'message') turn = item.key;
    const tag = tags.get(item.key);
    if (item.kind === 'run' && tag && turn && !starts.has(tag)) starts.set(tag, turn);
  }
  return starts;
}

const UPDATE_WORDS = { finished: 'finished its turn', failed: 'failed', waiting: 'waits for you' } as const;

/** What replying to an item quotes, or null for one you can't reply to (a run of steps, a note, thinking). */
export function phoneReplyTarget(item: TranscriptItem, job: { sessionId: string; title: string } | null): { to: ReplyTarget; update: boolean } | null {
  if (item.kind === 'text') return { to: { key: item.key, who: 'companion', job, excerpt: item.text }, update: false };
  if (item.kind !== 'message') return null;
  const text = textOf(item.message);
  const update = parseSessionUpdate(text);
  if (update) return { to: { key: item.key, who: 'companion', job: job ?? { sessionId: update.sessionId, title: update.title }, excerpt: `${update.title} ${UPDATE_WORDS[update.end]}. ${update.lines.join(' ')}` }, update: true };
  const from = parseAgentMessage(text);
  if (from) return { to: { key: item.key, who: 'companion', job, excerpt: from.text }, update: false };
  const reply = parseCompanionReply(text);
  return { to: { key: item.key, who: 'you', job, excerpt: reply ? reply.text : text }, update: false };
}

/** A reply being written on the phone. */
export interface PhoneReplyDraft {
  to: ReplyTarget;
  update: boolean;
  route: 'companion' | 'session';
}

/** What sending it does: a prompt to the companion with its quote, or your words straight to the session. */
export function phoneReplySend(draft: PhoneReplyDraft, text: string): { kind: 'companion'; prompt: string } | { kind: 'session'; sessionId: string; text: string; quote: { key: string; excerpt: string } } {
  if (draft.route === 'session' && draft.update && draft.to.job) return { kind: 'session', sessionId: draft.to.job.sessionId, text: text.trim(), quote: { key: draft.to.key, excerpt: draft.to.excerpt } };
  return { kind: 'companion', prompt: writeCompanionReply({ to: draft.to, text }) };
}

/** The companion's first text after each of your replies quotes it: by the answer's key, the reply's key and words. */
export function phoneAnswerQuotes(items: readonly TranscriptItem[]): Map<string, { replyKey: string; reply: CompanionReply }> {
  const out = new Map<string, { replyKey: string; reply: CompanionReply }>();
  let open: { replyKey: string; reply: CompanionReply } | null = null;
  for (const item of items) {
    if (item.kind === 'message') {
      const reply = parseCompanionReply(textOf(item.message));
      open = reply ? { replyKey: item.key, reply } : null;
    } else if (open && item.kind === 'text') {
      out.set(item.key, open);
      open = null;
    }
  }
  return out;
}

/** A job's chip on the phone. */
export interface PhoneJobChip {
  sessionId: string;
  title: string;
  projectName: string;
  status: string;
}

const groupOf = (status: string) => (status === 'needs-you' || status === 'unread' || status === 'error' ? 0 : status === 'working' || status === 'background' ? 1 : 2);

/**
 * The chips: what needs you, then what works, then what finished today, newest first in each; older ones only while
 * the chat has items about them. Only the sessions the phone's list has (it names them).
 */
export function phoneJobChips(started: readonly string[], sessions: ReadonlyArray<{ id: string; title: string; projectName: string; status: string; updatedAt: number }>, inView: ReadonlySet<string>, startOfToday: number): PhoneJobChip[] {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  return started
    .flatMap((id) => {
      const s = byId.get(id);
      return s ? [s] : [];
    })
    .filter((s) => groupOf(s.status) < 2 || s.updatedAt >= startOfToday || inView.has(s.id))
    .sort((a, b) => groupOf(a.status) - groupOf(b.status) || b.updatedAt - a.updatedAt)
    .map((s) => ({ sessionId: s.id, title: s.title, projectName: s.projectName, status: s.status }));
}

/** A chip's state dot, in the state colours. */
export const PHONE_CHIP_DOT: Record<string, string> = { 'needs-you': 'bg-warn', working: 'bg-accent-ink', background: 'bg-ok', unread: 'bg-unread', error: 'bg-error' };

/** How far right a finger goes before letting go starts a reply (and the most a message follows it). */
export const REPLY_SWIPE = 64;

/** A drag to the right, mostly sideways, far enough: letting go replies. */
export const swipeReplies = (dx: number, dy: number): boolean => dx >= REPLY_SWIPE && Math.abs(dy) < dx / 2;
