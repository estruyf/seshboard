import { freshReplies, type AskedHere, type ChatThreads } from './companionAsks.ts';
import type { WaitingItem, WaitingList } from './companionWaiting.ts';

/*
 * What Messages has for you in Detailed, by where it is in the chat: threads with replies you haven't seen, and messages
 * and threads that need your answer. The pill over the conversation, the key to the next one and a row's Go to thread
 * read it, on the same counts as a thread's own "3 new" and the Waiting on you tab. Pure, plain TypeScript, no zod: the
 * computer, a paired computer's view and the phone share it.
 */

/** A message of the chat with something for you, in its thread or on itself. */
export interface ChatNews {
  /** The thread's root, or the message's row; `waiting:<item>` while its message isn't loaded yet. */
  key: string;
  /** Its row in the chat, or null while it isn't loaded: it is further up. */
  row: string | null;
  /** The root of its thread; null for a question or a card in the chat itself. */
  thread: string | null;
  /** How many things in it need your answer. */
  needs: number;
  /** How many replies in its thread you haven't seen. */
  fresh: number;
  /** When the newest of it came. */
  at: number;
  /** What waits longest in it, to open at; null when it only has new replies. */
  waits: WaitingItem | null;
}

export interface ChatNewsInput {
  asks: Pick<ChatThreads, 'threads' | 'threadOf' | 'rootOf'>;
  /** The rows of the chat itself, in order. */
  main: readonly { key: string }[];
  /** The row of any key inside it. */
  rowOf: ReadonlyMap<string, string>;
  /** Its questions, by the row they show on. */
  asked: ReadonlyMap<string, readonly Pick<AskedHere, 'open'>[]>;
  waiting: Pick<WaitingList, 'call'>;
  /** The thread each request of its own chat belongs to, by its id (`threadOfRequest`); one without is in the chat only. */
  requests?: ReadonlyMap<string, string>;
  /** Up to when you have seen a thread you follow; Infinity for one that never counts as new. */
  seenAt(root: string): number;
  /** The whole conversation is loaded. Until then, what has no message here is in the part above it. */
  complete: boolean;
}

/** The row of the chat a card is on. */
const cardRow = (id: string) => `companion-card:${id}`;

/** Where an item of Waiting on you is: its message, the thread it is in, and its row in the chat. Null when it has no message here. */
export function placeOfWaiting(model: Pick<ChatNewsInput, 'asks' | 'main' | 'rowOf' | 'asked' | 'requests'>, item: Pick<WaitingItem, 'kind' | 'id' | 'job'>): { key: string; thread: string | null } | null {
  const { asks, rowOf } = model;
  // A run of steps is one row: the thread is by one of its steps.
  const inside = (row: string) => [row, ...[...rowOf].flatMap(([key, of]) => (of === row && key !== row ? [key] : []))];
  if (item.kind === 'question') {
    for (const [row, list] of model.asked) {
      if (!row || !list.some((one) => one.open?.id === item.id)) continue;
      const keys = inside(row);
      const thread = keys.map((key) => asks.threadOf.get(key)).find((root) => root !== undefined) ?? keys.find((key) => asks.threads.has(key)) ?? null;
      return { key: row, thread };
    }
    return null;
  }
  if (item.kind === 'card') {
    const row = cardRow(item.id);
    return model.main.some((one) => one.key === row) ? { key: row, thread: asks.threads.has(row) ? row : null } : null;
  }
  if (item.kind === 'own') {
    const thread = model.requests?.get(item.id);
    return thread === undefined ? null : { key: thread, thread };
  }
  const root = item.job === null ? undefined : asks.rootOf.get(item.job);
  return root === undefined ? null : { key: root, thread: root };
}

/** Its questions that wait in a thread, with the thread and the row they were asked on: each shows there and in Messages. */
export function askedInThreads<A extends Pick<AskedHere, 'open'>>(model: Pick<ChatNewsInput, 'asks' | 'main' | 'rowOf'> & { asked: ReadonlyMap<string, readonly A[]> }): Array<{ asked: A; root: string; key: string }> {
  return [...model.asked].flatMap(([key, list]) =>
    list.flatMap((asked) => {
      const thread = asked.open && !asked.open.later ? placeOfWaiting(model, { kind: 'question', id: asked.open.id, job: null })?.thread : null;
      return thread ? [{ asked, root: thread, key }] : [];
    }),
  );
}

/** The row of the chat a thread shows under. A thread can hang off a message that is in another thread itself. */
export function chatRowOf(model: Pick<ChatNewsInput, 'asks' | 'rowOf'>, shown: ReadonlyMap<string, number>, key: string): string | null {
  const been = new Set<string>();
  for (let at: string | undefined = key; at !== undefined && !been.has(at); at = model.asks.threadOf.get(at)) {
    been.add(at);
    const row = model.rowOf.get(at) ?? at;
    if (shown.has(row)) return row;
  }
  return null;
}

/**
 * Everything Messages has for you, in the order the pill and the key go through it: what needs your answer first, then
 * new replies; in both, from the newest message up. One entry for each thread, whatever is in it.
 */
export function chatNews(input: ChatNewsInput): ChatNews[] {
  const shown = new Map(input.main.map((row, i) => [row.key, i]));
  const news = new Map<string, ChatNews>();
  const put = (key: string, thread: string | null, add: Partial<Pick<ChatNews, 'needs' | 'fresh' | 'waits'>> & { at: number }) => {
    const now = news.get(key) ?? { key, row: chatRowOf(input, shown, thread ?? key), thread, needs: 0, fresh: 0, at: 0, waits: null };
    news.set(key, { ...now, needs: now.needs + (add.needs ?? 0), fresh: now.fresh + (add.fresh ?? 0), at: Math.max(now.at, add.at), waits: now.waits ?? add.waits ?? null });
  };
  for (const item of input.waiting.call) {
    const place = placeOfWaiting(input, item);
    // A request of the chat itself has its card at the end of it, by the message box.
    if (item.kind === 'own' && !place) continue;
    if (place) put(place.thread ?? place.key, place.thread, { needs: 1, at: item.at, waits: item });
    else if (!input.complete) news.set(`waiting:${item.key}`, { key: `waiting:${item.key}`, row: null, thread: null, needs: 1, fresh: 0, at: item.at, waits: item });
  }
  for (const thread of input.asks.threads.values()) {
    const seen = input.seenAt(thread.root);
    const fresh = freshReplies(thread, seen);
    if (fresh) put(thread.root, thread.root, { fresh, at: Math.max(...thread.replies.flatMap((reply) => (reply.yours ? [] : [reply.at ?? 0]))) });
  }
  const place = (one: ChatNews) => (one.row === null ? -1 : shown.get(one.row)!);
  return [...news.values()].filter((one) => one.row !== null || !input.complete).sort((a, b) => Number(b.needs > 0) - Number(a.needs > 0) || place(b) - place(a));
}

/** Where a row is in the view that scrolls, from the view's top: its top and its end. */
export interface RowPlace {
  top: number;
  end: number;
}

/** How much of the end of a row says what is new: a thread's line, or a question's card. */
const THREAD_LINE = 40;
const CARD = 120;
/** How much of that must show for it to be in sight. */
const IN_SIGHT = 16;

/**
 * Where a message's news is from what you see: out of sight above, below, or in sight (null). Only its end counts, where
 * its thread's line is: the text of a long message can fill the view with its line still under it.
 */
export function newsSide(one: Pick<ChatNews, 'row' | 'thread'>, place: RowPlace | null, height: number): 'above' | 'below' | null {
  if (one.row === null || !place) return one.row === null ? 'above' : null;
  const from = Math.max(place.top, place.end - (one.thread === null ? CARD : THREAD_LINE));
  if (place.end < IN_SIGHT) return 'above';
  return from > height - IN_SIGHT ? 'below' : null;
}

/** What is out of sight, on each side of the view. `placeOf`: where a row is in it, or null while it isn't drawn. */
export function newsOutside(news: readonly ChatNews[], placeOf: (one: ChatNews & { row: string }) => RowPlace | null, height: number): { above: ChatNews[]; below: ChatNews[] } {
  const sides = news.map((one) => newsSide(one, one.row === null ? null : placeOf({ ...one, row: one.row }), height));
  return { above: news.filter((_, i) => sides[i] === 'above'), below: news.filter((_, i) => sides[i] === 'below') };
}

/**
 * Where the pills go, from the top and from the end of the view: at `rest`, or past the line that says where the new
 * messages begin when that is there. `height` is the pill's.
 */
export function pillPlaces(line: { top: number; bottom: number } | null, view: number, rest: { top: number; bottom: number }, height: number): { top: number; bottom: number } {
  return {
    top: line && line.bottom > rest.top - 4 && line.top < rest.top + height ? Math.round(line.bottom) + 6 : rest.top,
    bottom: line && view - line.top > rest.bottom - 4 && view - line.bottom < rest.bottom + height ? Math.round(view - line.top) + 6 : rest.bottom,
  };
}

/** What you hid, or went to, by its key: up to when it had something, and whether it needed you. */
export type NewsMarks = Readonly<Record<string, { at: number; needs: number }>>;

export const newsMarks = (news: readonly ChatNews[]): NewsMarks => Object.fromEntries(news.map((one) => [one.key, { at: one.at, needs: one.needs }]));

/** Whether something came in it since it was marked. */
export const newsSince = (one: ChatNews, marks: NewsMarks): boolean => {
  const mark = marks[one.key];
  return !mark || one.at > mark.at || one.needs > mark.needs;
};

/**
 * The one to go to next, and where you have been then: the first you haven't been to since something came in it, and
 * from the start again once you have been to all of them. Null when there is none.
 */
export function nextNews(news: readonly ChatNews[], been: NewsMarks): { next: ChatNews; been: NewsMarks } | null {
  const fresh = news.find((one) => newsSince(one, been));
  const next = fresh ?? news[0];
  return next ? { next, been: { ...(fresh ? been : {}), ...newsMarks([next]) } } : null;
}

/** "1 needs you", "3 need you": how many things wait for your answer. */
export const needsYouLabel = (count: number): string => (count === 1 ? '1 needs you' : `${count} need you`);

/** What the pill says, in its two parts: what needs you, and the threads that only have new replies. */
export function newsLabel(news: readonly ChatNews[]): { needs: string | null; fresh: string | null } {
  const needs = news.reduce((sum, one) => sum + one.needs, 0);
  const fresh = news.filter((one) => !one.needs).length;
  return { needs: needs ? needsYouLabel(needs) : null, fresh: fresh ? `${fresh} ${fresh === 1 ? 'thread' : 'threads'} with new replies` : null };
}

/** The pill as a screen reader says it: "1 needs you, 2 threads with new replies, above". */
export const newsWords = (news: readonly ChatNews[], side: 'above' | 'below'): string => {
  const { needs, fresh } = newsLabel(news);
  return [needs, fresh, side].filter(Boolean).join(', ');
};
