import { isQueuedJob, type ChatItem, type ChatThread, type ThreadReply } from './companionAsks.ts';
import type { JobFilterState } from './companionJobFilter.ts';
import { plainText, simplePrompt } from './simpleChat.ts';

/*
 * What Messages says of a request in Detailed (board 25), without opening its thread: where it stands, and the last thing
 * said in it. Pure and without zod: the computer, a paired computer's view and the phone share it.
 */

/** Where a request stands: the most urgent state of the sessions it started. `queued`: a start that still waits its turn. */
export type ThreadState = JobFilterState | 'queued';

/** From the most urgent down. */
const URGENCY: readonly ThreadState[] = ['needs-you', 'running', 'review', 'follow-up', 'done', 'queued'];

/** The state in words, for the line with who wrote the request. */
export const THREAD_STATE_WORD: Record<ThreadState, string> = { 'needs-you': 'Needs you', running: 'Working', review: 'In review', 'follow-up': 'To follow up', done: 'Done', queued: 'Queued' };

/** The state of a request with these sessions; null when it started none that are still known. */
export function threadState(jobs: readonly string[], stateOf: (job: string) => JobFilterState | undefined): ThreadState | null {
  const states = new Set(jobs.map((job) => stateOf(job) ?? (isQueuedJob(job) ? 'queued' : undefined)));
  return URGENCY.find((state) => states.has(state)) ?? null;
}

/** The last thing said in a thread, in one line. */
export interface ReplyPreview {
  text: string;
  at: number | null;
  yours: boolean;
}

/** The first line of a text that says something, without markdown's marks: not a rule, a code fence, a comment or a table's line. */
export const firstPlainLine = (text: string): string =>
  text
    .split('\n')
    .filter((line) => !/^\s*(```|~~~|<!--|[-*_|:\s]+$)/.test(line))
    .map((line) => plainText(line.replace(/^\s*(>\s*)+/, '').replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')).replace(/(?<![\w*])([*_])(\S(?:[^*_]*\S)?)\1(?![\w*])/g, '$2'))
    .find(Boolean) ?? '';

/** The newest of these replies that says something. At the same moment, the companion's goes before yours. */
export function replyPreview(replies: readonly ThreadReply[], wordsOf: (key: string) => string): ReplyPreview | null {
  const newest = replies.map((reply, i) => ({ reply, i })).sort((a, b) => (b.reply.at ?? 0) - (a.reply.at ?? 0) || Number(a.reply.yours) - Number(b.reply.yours) || b.i - a.i);
  for (const { reply } of newest) {
    const text = firstPlainLine(wordsOf(reply.key));
    if (text) return { text, at: reply.at, yours: reply.yours };
  }
  return null;
}

/** The last thing said in each thread, by its root. `shown`: whether the thread shows a reply (your answer to a question is on the question's card). */
export function replyPreviews(items: readonly ChatItem[], threads: Iterable<Pick<ChatThread, 'root' | 'replies'>>, shown: (key: string) => boolean): ReadonlyMap<string, ReplyPreview> {
  const byKey = new Map(items.map((item) => [item.key, item]));
  const words = (key: string) => {
    const item = byKey.get(key);
    // Yours without the message it quotes.
    return (item?.as === 'message' ? simplePrompt(item.text ?? '') : item?.text) ?? '';
  };
  const previews = new Map<string, ReplyPreview>();
  for (const thread of threads) {
    const preview = replyPreview(thread.replies.filter((reply) => shown(reply.key)), words);
    if (preview) previews.set(thread.root, preview);
  }
  return previews;
}

/** What the replies line says after the count: what a session does now while one works, else the last reply. */
export type ThreadLine = { live: true; text: string } | { live: false; text: string; at: number | null } | null;

export function threadLine(said: ReplyPreview | null, live: string | null): ThreadLine {
  if (live) return { live: true, text: live };
  return said && { live: false, text: said.yours ? `You: ${said.text}` : said.text, at: said.at };
}

/** What the replies button is called: its count, what is new, what was said last and when. */
export const threadLineName = (replies: string, fresh: number, line: ThreadLine, when: string | null): string => [replies, fresh > 0 && `${fresh} new`, line?.text, when].filter(Boolean).join(', ');

/** The requests with a request before them in the chat: a line goes over each, so it shows where one ends and the next begins. */
export function requestLines<T extends { key: string }>(rows: readonly T[], threadOf: (row: T) => Pick<ChatThread, 'jobs'> | null | undefined): ReadonlySet<string> {
  const requests = rows.filter((row) => (threadOf(row)?.jobs.length ?? 0) > 0);
  return new Set(requests.slice(1).map((row) => row.key));
}
