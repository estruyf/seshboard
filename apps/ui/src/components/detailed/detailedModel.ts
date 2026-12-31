import { answeredQuestion, askedWith, chatDays, mainStream, parseAgentMessage, parseCompanionReply, parseSessionUpdate, readThreads, replyPreviews, requestLines, stepsUnderWords, threadOfRequest, writeCompanionReply, type AskedHere, type AskedQuestionState, type ChatThread, type ChatThreads, type CompanionQuestion, type HandledQuestion, type ChatRequest, type ReplyPreview, type ThreadJob, type ThreadLink } from '@seshboard/protocol/client';
import { chatItems, threadKey } from '../companions/chatItems.ts';
import { chatSide } from '../companions/companionChatLayout.ts';
import type { RenderItem } from '../transcript/displayItems.ts';

/*
 * A companion's conversation as Detailed draws it (boards 22 to 24): the chat, and the threads that hang off its
 * messages. Built on the shared model (`readThreads`), here and on a paired computer; it only adds which rows show
 * where. Pure, so tests import it.
 */

export interface DetailedModel {
  asks: ChatThreads;
  /** Messages: what is in no thread, and the replies you also sent there. */
  main: RenderItem[];
  /** A thread's rows after its root, in order. */
  inThread(root: string): readonly RenderItem[];
  /** The row a thread hangs off, or would; null when this conversation no longer has it. */
  rootRow(root: string): RenderItem | null;
  /** The thread a request of its own chat belongs to; null: the chat. */
  placeRequest(request: ChatRequest): string | null;
  /** The thread the last turn is in, where what it writes now goes; null: the chat. */
  live: string | null;
  /** Its questions, by the key of the row they show at the end of. `''`: none here holds it. */
  asked: ReadonlyMap<string, readonly AskedHere[]>;
  /** The runs of steps that show under a message of the companion's, as one with it, by its key. */
  under: ReadonlyMap<string, readonly RenderItem[]>;
  /** The first message of each day in the chat, by its key, with its time. */
  days: ReadonlyMap<string, number>;
  /** The work of the turn a row is in (its folded runs of steps, in the same place), by the row's key. */
  work: ReadonlyMap<string, readonly string[]>;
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
}

/** The chat's own key in what you have seen; a thread goes by `threadSeenKey`. */
export const CHAT_SEEN = 'general';
export const threadSeenKey = (root: string): string => `thread:${root}`;
/** Every thread up to a time: what an existing chat's threads count as seen on the first look at them. */
export const THREADS_SEEN = 'thread:*';

const at = (row: RenderItem): number | null => (row.kind === 'activity' ? (row.items.find((i) => i.at !== null)?.at ?? null) : 'at' in row && typeof row.at === 'number' ? row.at : null);

/** A row that begins a turn. */
const begins = (row: RenderItem) => (row.kind === 'user' && !row.subagent) || row.kind === 'command';

/** Its questions as `askedWith` takes them. */
export const askedState = (questions: readonly CompanionQuestion[], now: number): AskedQuestionState[] =>
  questions.filter((q) => q.state !== 'answered').map((q) => ({ id: q.id, question: q.question, context: q.context, choices: q.choices, details: q.details, recommended: q.recommended, job: q.job, askedAt: q.askedAt, later: q.state === 'later' && (q.laterUntil == null || q.laterUntil > now) }));

export function detailedModel(input: {
  /** What the chat shows, a run of steps folded in one row. */
  rows: readonly RenderItem[];
  /** The same items one by one. */
  flow: readonly RenderItem[];
  jobs: readonly ThreadJob[];
  questions: readonly CompanionQuestion[];
  handled: readonly Pick<HandledQuestion, 'id' | 'question' | 'answer'>[];
  now: number;
}): DetailedModel {
  const { rows, jobs } = input;
  const items = chatItems(input.flow);
  const asks = readThreads(items, jobs);
  const rowOf = new Map<string, string>();
  for (const row of rows) {
    rowOf.set(row.key, row.key);
    if (row.kind === 'activity') for (const step of row.items) rowOf.set(step.key, row.key);
  }

  const known = new Map(jobs.map((job) => [job.sessionId ?? job.id, job.id]));
  const asked = new Map<string, AskedHere[]>();
  for (const [key, list] of askedWith(items, askedState(input.questions, input.now), input.handled, (id) => known.get(id) ?? id)) {
    const row = rowOf.get(key) ?? '';
    asked.set(row, [...(asked.get(row) ?? []), ...list]);
  }

  const placeRequest = (request: ChatRequest) => threadOfRequest(items, asks, request);
  const place = (row: RenderItem) => asks.threadOf.get(threadKey(row)) ?? null;
  // Your answer to a question is on the question's own line already, unless a thread hangs off it; the call that asked
  // it is its card.
  const cards = new Set([...asked.values()].flatMap((list) => list.map((one) => one.id)));
  const onlyAsks = (row: RenderItem) => (row.kind === 'tool' ? cards.has(row.key) : row.kind === 'activity' && row.items.every((step) => cards.has(step.key))) && !asked.has(row.key);
  const hidden = new Set(rows.flatMap((row) => ((saysAnswer(row, asked) || onlyAsks(row)) && !asks.threads.has(row.key) ? [row.key] : [])));
  const keyed = rows.filter((row) => !hidden.has(row.key)).map((row) => ({ key: threadKey(row), row }));
  // A run a thread hangs off, or a question sits on, keeps its own row; so does one with messages folded in it.
  const under = new Map<string, readonly RenderItem[]>();
  const movable = (row: RenderItem) => row.kind === 'activity' && !asked.has(row.key) && row.items.every((step) => step.kind !== 'text' && !asks.threads.has(step.key));
  const fold = (list: readonly RenderItem[]): RenderItem[] => {
    const folded = stepsUnderWords(list, (row) => (movable(row) ? 'steps' : row.kind === 'text' && !row.subagent ? 'words' : null));
    for (const [words, steps] of folded.under) {
      under.set(words.key, steps);
      for (const step of steps) for (const key of [step.key, ...(step.kind === 'activity' ? step.items.map((one) => one.key) : [])]) rowOf.set(key, words.key);
    }
    return folded.rows;
  };
  const main = fold(mainStream(keyed, asks).map((one) => one.row));

  const threads = new Map<string, RenderItem[]>();
  const roots = new Map<string, RenderItem>();
  for (const { key, row } of keyed) {
    // What you answered for a thread is a line there too, as in the chat.
    const root = row.kind === 'companion-question' ? (row.answered?.call ? placeRequest(row.answered.call) : null) : place(row);
    if (root !== null) threads.set(root, [...(threads.get(root) ?? []), row]);
    if (asks.threads.has(key)) roots.set(key, row);
  }
  for (const [root, list] of threads) threads.set(root, fold(list));
  // A thread can hang off a step of a folded run (a start with no words around it).
  for (const root of asks.threads.keys()) {
    const row = rowOf.get(root);
    if (row !== undefined && !roots.has(root)) roots.set(root, rows.find((one) => one.key === row)!);
  }

  const work = new Map<string, string[]>();
  let turn: Array<{ row: RenderItem; root: string | null }> = [];
  const close = () => {
    for (const root of new Set(turn.map((one) => one.root))) {
      const here = turn.filter((one) => one.root === root);
      const keys = here.flatMap(({ row }) => (row.kind === 'activity' ? [row.key] : []));
      if (keys.length) for (const { row } of here) work.set(row.key, keys);
    }
    turn = [];
  };
  for (const row of rows) {
    if (begins(row)) close();
    turn.push({ row, root: place(row) });
  }
  close();

  const lastAt = new Map<string, number>();
  const note = (key: string, time: number | null) => time !== null && time > (lastAt.get(key) ?? 0) && lastAt.set(key, time);
  for (const row of main) note(CHAT_SEEN, at(row));
  const replies = new Map<string, number>();
  for (const thread of asks.threads.values()) {
    for (const reply of thread.replies) note(thread.root, reply.at);
    replies.set(thread.root, thread.replies.filter((reply) => !hidden.has(reply.key)).length);
  }

  const previews = replyPreviews(items, asks.threads.values(), (key) => !hidden.has(key));
  const lines = requestLines(main, (row) => threadUnder(asks.threads, row));

  return { asks, main, inThread: (root) => threads.get(root) ?? [], rootRow: (root) => roots.get(root) ?? rows.find((row) => row.key === rowOf.get(root)) ?? null, live: asks.live, placeRequest, asked, under, days: chatDays(main, (row) => ({ key: row.key, at: at(row) })), work, rowOf, lastAt, replies, previews, lines };
}

/** The thread under a row. It can hang off a step of a folded run: a start with no words around it. */
export function threadUnder<T extends Pick<ChatThread, 'root'>>(threads: ReadonlyMap<string, T>, row: RenderItem): T | undefined {
  const own = threads.get(row.key);
  if (own || row.kind !== 'activity') return own;
  for (const step of row.items) {
    const thread = threads.get(step.key);
    if (thread) return thread;
  }
  return undefined;
}

/** Up to when you have seen a thread: read here, or on the first look at threads at all. */
export function threadSeen(thread: Pick<ChatThread, 'root'>, seen: Readonly<Record<string, number>>): number {
  return Math.max(seen[THREADS_SEEN] ?? 0, seen[threadSeenKey(thread.root)] ?? 0);
}

/** Where the new replies begin when you open it: the first one's row, and how many there are. */
export function newFrom(model: Pick<DetailedModel, 'rowOf'>, thread: Pick<ChatThread, 'replies'>, seen: number): { key: string; count: number } | null {
  const fresh = thread.replies.filter((reply) => !reply.yours && (reply.at ?? 0) > seen);
  return fresh.length ? { key: model.rowOf.get(fresh[0]!.key) ?? fresh[0]!.key, count: fresh.length } : null;
}

/** What the chat itself has since you last looked: the first new row, and how many. Yours are never new, nor is a card you answered. */
export function newInChat(model: Pick<DetailedModel, 'main'>, seen: number): { key: string; count: number } | null {
  const fresh = model.main.filter((row) => (row.kind === 'text' || (row.kind === 'companion-card' && row.card.state === 'open')) && (at(row) ?? 0) > seen);
  return fresh.length ? { key: fresh[0]!.key, count: fresh.length } : null;
}

/** A thread as its pane shows it: its rows, and where the rest of what is said about its sessions is, by time. */
export type ThreadEntry = { kind: 'row'; key: string; row: RenderItem } | { kind: 'link'; key: string; link: ThreadLink };

export function threadEntries(model: Pick<DetailedModel, 'inThread'>, thread: Pick<ChatThread, 'root' | 'elsewhere'>): ThreadEntry[] {
  const out: ThreadEntry[] = [];
  const links = [...thread.elsewhere];
  for (const row of model.inThread(thread.root)) {
    const time = at(row);
    while (links.length && time !== null && (links[0]!.at ?? 0) <= time) out.push({ kind: 'link', key: `link:${links[0]!.key}`, link: links.shift()! });
    out.push({ kind: 'row', key: row.key, row });
  }
  return [...out, ...links.map((link) => ({ kind: 'link' as const, key: `link:${link.key}`, link }))];
}

/** The last thing a thread says about a session: what opening it for that session scrolls to. Its root when it says nothing yet. */
export function latestAbout(model: Pick<DetailedModel, 'asks' | 'rowOf' | 'inThread'>, root: string, job: string, about: (row: RenderItem) => string | null = () => null): string {
  const row = [...model.inThread(root)].reverse().find((one) => {
    const keys = one.kind === 'activity' ? one.items.map((i) => i.key) : [one.key];
    return keys.some((key) => model.asks.names.get(key)?.includes(job)) || about(one) === job;
  });
  return row?.key ?? root;
}

/** The session a row reports on by itself: a session's update, or what you sent straight to it. */
export function reportsOn(row: RenderItem, jobId: (sessionId: string) => string | null): string | null {
  if (row.kind === 'companion-relay') return row.relay.sessionId;
  if (row.kind !== 'user' || row.subagent) return null;
  const said = parseSessionUpdate(row.text)?.sessionId ?? parseAgentMessage(row.text)?.sessionId;
  return said ? jobId(said) : null;
}

/** The session a row is about, for Open session in its menu: what it reports on, or the first it names. */
export const aboutJob = (model: Pick<DetailedModel, 'asks'>, row: RenderItem, jobId: (sessionId: string) => string | null): string | null => reportsOn(row, jobId) ?? model.asks.names.get(row.key)?.[0] ?? null;

/** An answer to one of its questions as its own line would say it twice: the card it folds to says it already. */
export function saysAnswer(row: RenderItem, asked: DetailedModel['asked']): boolean {
  if (row.kind !== 'user' || row.subagent) return false;
  const said = answeredQuestion(row.text);
  return said !== null && [...asked.values()].some((list) => list.some((one) => one.question === said.question && 'answer' in one));
}

/** The first line of what a row says, for a link to it ("Also in …") and Overview. */
export function firstLineOf(row: RenderItem | null, max = 80): string {
  const text = row?.kind === 'user' ? (parseSessionUpdate(row.text)?.title ?? parseAgentMessage(row.text)?.text ?? parseCompanionReply(row.text)?.text ?? row.text) : row?.kind === 'text' ? row.text : row?.kind === 'command' ? `${row.name} ${row.args}` : row?.kind === 'companion-card' ? row.card.title : '';
  const line = (text.split('\n').map((l) => l.trim()).find(Boolean) ?? '').replace(/^(#+|[-*]|\d+\.)\s+/, '').replace(/\*\*/g, '');
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/** What a message says, for its Copy; `own`: yours, which has a toolbar of its own. Undefined for what you can't act on. */
export function saidOf(row: RenderItem): { text: string; own: boolean } | undefined {
  if (row.kind === 'text') return row.subagent ? undefined : { text: row.text, own: false };
  if (row.kind === 'companion-card') return { text: '', own: false };
  if (row.kind !== 'user' || row.subagent) return undefined;
  const update = parseSessionUpdate(row.text);
  if (update) return { text: update.lines.join('\n'), own: false };
  const message = parseAgentMessage(row.text)?.text ?? (row.peer ? row.text : null);
  return message === null ? { text: '', own: true } : { text: message, own: false };
}

/**
 * What a thread's box sends to the companion: your words as a reply to the message the thread hangs off, so they land in
 * it. A thread with one session names it. `also`: the chat shows it too. A command goes as it is, to the chat.
 */
export function threadReply(model: Pick<DetailedModel, 'rootRow'>, root: string, session: { sessionId: string; title: string } | null, text: string, also: boolean): string {
  if (text.trimStart().startsWith('/')) return text;
  const row = model.rootRow(root);
  return writeCompanionReply({ to: { key: root, who: row && chatSide(row) === 'you' ? 'you' : 'companion', job: session, excerpt: firstLineOf(row, 200) }, text, ...(also ? { overview: true } : {}) });
}
