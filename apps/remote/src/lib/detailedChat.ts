import { answeredQuestion, askedWith, isDutyResult, chatDays, mainStream, parseAgentMessage, parseCompanionReply, parsePeerMessage, parseSessionUpdate, readThreads, replyPreviews, replyWords, requestLines, stepsUnderWords, threadOfRequest, withoutContext, writeCompanionReply, type AskedHere, type ChatItem, type ChatThread, type ChatThreads, type RemoteCompanion, type RemoteCompanionAsk, type RemoteCompanionCard, type RemoteCompanionRelay, type RemoteMessage, type RemotePrompt, type ReplyPreview, type ThreadLink } from '@seshboard/protocol/remote-client';
import { chatItems, stepKey, threadJobs, threadKey, type Results } from './chatItems.ts';
import type { TranscriptItem } from './steps.ts';

/*
 * A companion's conversation in Detailed on the phone (boards 22 to 24): the chat, and the threads that hang off its
 * messages. The same shared model as on the computer (`readThreads`); this only says which rows show where. Pure, with
 * tests.
 */

/** A row of the conversation. */
export type PhoneRow =
  | { kind: 'item'; key: string; item: TranscriptItem }
  | { kind: 'ask'; key: string; ask: RemoteCompanionAsk }
  | { kind: 'relay'; key: string; relay: RemoteCompanionRelay }
  | { kind: 'card'; key: string; card: RemoteCompanionCard };

export const relayRowKey = (id: string): string => `relay:${id}`;
export const cardRowKey = (id: string): string => `companion-card:${id}`;

type TimeOf = (key: string) => number | null;

/** The time of an item, by its message's: its key is the message's uuid, with the block (`:1`) or the step (`#0`) after it. */
export function itemTimes(messages: readonly RemoteMessage[]): TimeOf {
  const times = new Map(messages.map((m) => [m.uuid, m.timestamp]));
  return (key) => times.get(key.split('#')[0]!.split(':')[0]!) ?? null;
}

const rowAt = (row: PhoneRow, timeOf: TimeOf): number | null => (row.kind === 'item' ? timeOf(row.key) : row.kind === 'ask' ? row.ask.at : row.kind === 'relay' ? row.relay.at : row.card.at);

/** Its conversation with your messages to its sessions and its cards put in by time. `complete`: nothing older is left to load. */
export function phoneRows(items: ReadonlyArray<Extract<PhoneRow, { kind: 'item' | 'ask' }>>, relays: readonly RemoteCompanionRelay[], cards: readonly RemoteCompanionCard[], timeOf: TimeOf, complete: boolean): PhoneRow[] {
  const from = complete ? -Infinity : (items.map((row) => rowAt(row, timeOf)).find((at) => at !== null) ?? Infinity);
  const timed: PhoneRow[] = [...relays.map((relay): PhoneRow => ({ kind: 'relay', key: relayRowKey(relay.id), relay })), ...cards.map((card): PhoneRow => ({ kind: 'card', key: cardRowKey(card.id), card }))]
    .filter((row) => rowAt(row, timeOf)! >= from)
    .sort((a, b) => rowAt(a, timeOf)! - rowAt(b, timeOf)!);
  const out: PhoneRow[] = [];
  for (const row of items) {
    const at = rowAt(row, timeOf);
    while (timed.length && at !== null && rowAt(timed[0]!, timeOf)! < at) out.push(timed.shift()!);
    out.push(row);
  }
  return [...out, ...timed];
}

/** The chat's own key in what you have seen; a thread goes by `threadSeenKey`. The computer uses the same ones. */
export const CHAT_SEEN = 'general';
export const threadSeenKey = (root: string): string => `thread:${root}`;
/** Every thread up to a time: what an existing chat's threads count as seen on the first look at them. */
export const THREADS_SEEN = 'thread:*';

export interface DetailedChat {
  asks: ChatThreads;
  /** Messages: what is in no thread, and the replies you also sent there. */
  main: PhoneRow[];
  /** A thread's rows after its root, in order. */
  inThread(root: string): readonly PhoneRow[];
  /** The row a thread hangs off, or would; null when this conversation no longer has it. */
  rootRow(root: string): PhoneRow | null;
  /** The thread a prompt of its own chat belongs to; null: the chat. */
  placePrompt(prompt: Pick<RemotePrompt, 'toolUseId' | 'subagent' | 'createdAt'>): string | null;
  /** The thread the last turn is in, where what it writes now goes; null: the chat. */
  live: string | null;
  /** Its questions, by the key of the row they show at the end of. `''`: none here holds it. */
  asked: ReadonlyMap<string, readonly AskedHere[]>;
  /** The runs of steps that show under a message of the companion's, as one with it, by its key. */
  under: ReadonlyMap<string, readonly PhoneRow[]>;
  /** The first message of each day in the chat, by its key, with its time. */
  days: ReadonlyMap<string, number>;
  /** The key of a row, for any key inside it (a step of a folded run). */
  rowOf: ReadonlyMap<string, string>;
  /** When the last thing in the chat, and in each thread, happened. */
  lastAt: ReadonlyMap<string, number>;
  /** How many replies each thread shows, by its root. */
  replies: ReadonlyMap<string, number>;
  /** The last thing said in each thread, by its root. */
  previews: ReadonlyMap<string, ReplyPreview>;
  /** The rows of the chat with a line over them: each request that started sessions, after the first. */
  lines: ReadonlySet<string>;
  timeOf(row: PhoneRow): number | null;
}

export function detailedChat(input: { rows: readonly PhoneRow[]; results: Results; companion: Pick<RemoteCompanion, 'started' | 'startedSessions' | 'questions' | 'handled'>; timeOf: TimeOf; now: number }): DetailedChat {
  const { rows, companion, timeOf, now } = input;
  const jobs = threadJobs(companion);
  const items = rows.flatMap((row): ChatItem[] => {
    if (row.kind === 'item') return chatItems([row.item], input.results, timeOf);
    const at = rowAt(row, timeOf);
    return [row.kind === 'relay' ? { key: row.key, at, as: 'relay', text: row.relay.text, job: row.relay.sessionId } : { key: row.key, at, as: row.kind === 'card' ? 'card' : 'other' }];
  });
  const asks = readThreads(items, jobs);
  const keyOf = (row: PhoneRow) => (row.kind === 'item' ? threadKey(row.item) : row.key);
  const rowOf = new Map<string, string>();
  for (const row of rows) {
    rowOf.set(row.key, row.key);
    if (row.kind === 'item' && row.item.kind === 'run') row.item.steps.forEach((_, i) => rowOf.set(stepKey(row.key, i), row.key));
  }

  const asked = new Map<string, AskedHere[]>();
  const questions = (companion.questions ?? []).map((q) => ({ ...q, later: q.later && (q.laterUntil == null || q.laterUntil > now) }));
  for (const [key, list] of askedWith(items, questions, companion.handled ?? [])) {
    const row = rowOf.get(key) ?? '';
    asked.set(row, [...(asked.get(row) ?? []), ...list]);
  }

  // Your answer to a question is on the question's own card already, unless a thread hangs off it; the call that asked
  // it is its card.
  const cards = new Set([...asked.values()].flatMap((list) => list.map((one) => one.id)));
  const onlyAsks = (row: PhoneRow) => row.kind === 'item' && row.item.kind === 'run' && !asked.has(row.key) && row.item.steps.some((step) => step.type === 'tool_use') && row.item.steps.every((step, i) => step.type !== 'tool_use' || cards.has(stepKey(row.key, i)));
  const hidden = new Set(rows.flatMap((row) => ((saysAnswer(row, asked) || onlyAsks(row)) && !asks.threads.has(keyOf(row)) ? [row.key] : [])));
  const keyed = rows.filter((row) => !hidden.has(row.key)).map((row) => ({ key: keyOf(row), row }));
  // A run a thread hangs off, or a question sits on, keeps its own row.
  const under = new Map<string, readonly PhoneRow[]>();
  const movable = (row: PhoneRow) => row.kind === 'item' && row.item.kind === 'run' && !asked.has(row.key) && !threadUnder({ asks }, row);
  const fold = (list: readonly PhoneRow[]): PhoneRow[] => {
    const folded = stepsUnderWords(list, (row) => (movable(row) ? 'steps' : row.kind === 'item' && row.item.kind === 'text' ? 'words' : null));
    for (const [words, steps] of folded.under) {
      under.set(words.key, steps);
      const moved = new Set(steps.map((step) => step.key));
      for (const [key, row] of rowOf) if (moved.has(row)) rowOf.set(key, words.key);
    }
    return folded.rows;
  };
  const main = fold(mainStream(keyed, asks).map((one) => one.row));

  const threads = new Map<string, PhoneRow[]>();
  for (const { key, row } of keyed) {
    const root = asks.threadOf.get(key);
    if (root !== undefined) threads.set(root, [...(threads.get(root) ?? []), row]);
  }
  for (const [root, list] of threads) threads.set(root, fold(list));
  const byKey = new Map(rows.map((row) => [row.key, row]));

  const lastAt = new Map<string, number>();
  const note = (key: string, at: number | null) => at !== null && at > (lastAt.get(key) ?? 0) && lastAt.set(key, at);
  for (const row of main) note(CHAT_SEEN, rowAt(row, timeOf));
  const replies = new Map<string, number>();
  for (const thread of asks.threads.values()) {
    for (const reply of thread.replies) note(thread.root, reply.at);
    replies.set(thread.root, thread.replies.filter((reply) => !hidden.has(rowOf.get(reply.key) ?? reply.key)).length);
  }

  return {
    asks,
    main,
    inThread: (root) => threads.get(root) ?? [],
    rootRow: (root) => byKey.get(rowOf.get(root) ?? '') ?? null,
    placePrompt: (prompt) => threadOfRequest(items, asks, prompt),
    live: asks.live,
    asked,
    under,
    days: chatDays(main, (row) => ({ key: row.key, at: rowAt(row, timeOf) })),
    rowOf,
    lastAt,
    replies,
    previews: replyPreviews(items, asks.threads.values(), (key) => !hidden.has(rowOf.get(key) ?? key)),
    lines: requestLines(main, (row) => threadUnder({ asks }, row)),
    timeOf: (row) => rowAt(row, timeOf),
  };
}

/** The root of the thread under a row: a run goes by its first step, or the step a thread hangs off. */
export function threadUnder(chat: Pick<DetailedChat, 'asks'>, row: PhoneRow): ChatThread | null {
  if (row.kind !== 'item' || row.item.kind !== 'run') return chat.asks.threads.get(row.key) ?? null;
  for (let i = 0; i < row.item.steps.length; i++) {
    const thread = chat.asks.threads.get(stepKey(row.key, i));
    if (thread) return thread;
  }
  return null;
}

/** Up to when you have seen a thread: read here, or on the first look at threads at all. */
export const threadSeen = (root: string, seen: Readonly<Record<string, number>>): number => Math.max(seen[THREADS_SEEN] ?? 0, seen[threadSeenKey(root)] ?? 0);

/** Where the new replies of a thread begin when you open it: the first one's row, and how many there are. */
export function newInThread(chat: Pick<DetailedChat, 'rowOf'>, thread: Pick<ChatThread, 'replies'>, seen: number): { key: string; count: number } | null {
  const fresh = thread.replies.filter((reply) => !reply.yours && (reply.at ?? 0) > seen);
  return fresh.length ? { key: chat.rowOf.get(fresh[0]!.key) ?? fresh[0]!.key, count: fresh.length } : null;
}

/** What the chat itself has since you last looked: the first new row, and how many. Yours are never new. */
export function newInChat(chat: Pick<DetailedChat, 'main' | 'timeOf'>, seen: number): { key: string; count: number } | null {
  const fresh = chat.main.filter((row) => ((row.kind === 'card' && row.card.state === 'open') || (row.kind === 'item' && row.item.kind === 'text')) && (chat.timeOf(row) ?? 0) > seen);
  return fresh.length ? { key: fresh[0]!.key, count: fresh.length } : null;
}

/** A thread as its page shows it: its rows, and where the rest of what is said about its sessions is, by time. */
export type ThreadEntry = { kind: 'row'; key: string; row: PhoneRow } | { kind: 'link'; key: string; link: ThreadLink };

export function threadEntries(chat: Pick<DetailedChat, 'inThread' | 'timeOf'>, thread: Pick<ChatThread, 'root' | 'elsewhere'>): ThreadEntry[] {
  const out: ThreadEntry[] = [];
  const links = [...thread.elsewhere];
  for (const row of chat.inThread(thread.root)) {
    const time = chat.timeOf(row);
    while (links.length && time !== null && (links[0]!.at ?? 0) <= time) out.push({ kind: 'link', key: `link:${links[0]!.key}`, link: links.shift()! });
    out.push({ kind: 'row', key: row.key, row });
  }
  return [...out, ...links.map((link) => ({ kind: 'link' as const, key: `link:${link.key}`, link }))];
}

/** What your message or one sent to it says, as it was sent. Null for any other row. */
export const messageText = (row: PhoneRow): string | null => (row.kind === 'item' && row.item.kind === 'message' ? row.item.message.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n') : null);

/** What Copy takes of a message: a reply as Markdown, and yours without its quote or what came with it. Empty for any other row. */
export function copyText(row: PhoneRow): string {
  if (row.kind === 'item' && row.item.kind === 'text') return row.item.text;
  const said = rowSide(row) === 'you' ? messageText(row) : null;
  return said === null ? '' : withoutContext(replyWords(said));
}

/** Whose message a row is, or null for one that is neither: a run, a card, a session's update. */
export function rowSide(row: PhoneRow): 'you' | 'companion' | null {
  if (row.kind === 'item' && row.item.kind === 'text') return 'companion';
  if (row.kind === 'card') return isDutyResult(row.card) ? 'companion' : null;
  const text = messageText(row);
  return text === null || parseSessionUpdate(text) || parseAgentMessage(text) || parsePeerMessage(text) ? null : 'you';
}

/** Who a message is drawn as: you, the companion, or a session (its update, what its agent sent). Null for what is no message. */
export type RowAuthor = 'you' | 'companion' | 'update';
export function rowAuthor(row: PhoneRow): RowAuthor | null {
  if (row.kind === 'relay') return 'you';
  if (row.kind === 'card') return 'companion';
  return rowSide(row) ?? (messageText(row) === null ? null : 'update');
}

/** An answer to one of its questions as its own line would say it twice: the card it folds to says it already. */
function saysAnswer(row: PhoneRow, asked: DetailedChat['asked']): boolean {
  const text = messageText(row);
  const said = text === null ? null : answeredQuestion(text);
  return said !== null && [...asked.values()].some((list) => list.some((one) => one.question === said.question && 'answer' in one));
}

/** The session a row reports on by itself: a session's update, or what you sent straight to it. */
export function reportsOn(row: PhoneRow): string | null {
  if (row.kind === 'relay') return row.relay.sessionId;
  const text = messageText(row);
  return text === null ? null : (parseSessionUpdate(text)?.sessionId ?? parseAgentMessage(text)?.sessionId ?? null);
}

/** The first line of what a row says, for a link to it ("Also in …") and for a reply's quote. */
export function firstLineOf(row: PhoneRow | null, max = 80): string {
  const said = row && messageText(row);
  const text = row?.kind === 'item' && row.item.kind === 'text' ? row.item.text : row?.kind === 'card' ? row.card.title : said ? (parseSessionUpdate(said)?.title ?? parseAgentMessage(said)?.text ?? replyWords(said)) : '';
  const line = (text.split('\n').map((l) => l.trim()).find(Boolean) ?? '').replace(/^(#+|[-*]|\d+\.)\s+/, '').replace(/\*\*/g, '');
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/**
 * What a thread's box sends to the companion: your words as a reply to the message the thread hangs off, so they land in
 * it. A thread with one session names it. `also`: the chat shows it too. A command goes as it is, to the chat.
 */
export function threadReply(chat: Pick<DetailedChat, 'rootRow'>, root: string, session: { sessionId: string; title: string } | null, text: string, also: boolean): string {
  if (text.trimStart().startsWith('/')) return text;
  const row = chat.rootRow(root);
  return writeCompanionReply({ to: { key: root, who: row && rowSide(row) === 'you' ? 'you' : 'companion', job: session, excerpt: firstLineOf(row, 200) }, text, ...(also ? { overview: true } : {}) });
}
