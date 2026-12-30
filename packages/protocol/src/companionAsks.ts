import { parseAgentMessage } from './agentMessage.ts';
import { COMPANION_GREETING } from './companions.ts';
import { matchQueuedStarts, queuedStartTitle } from './companionQueuedStart.ts';
import { normalizeQuestion, readAskUser } from './companionQuestion.ts';
import { parseCompanionReply } from './companionReply.ts';
import { parseSessionUpdate } from './orchestrator.ts';
import type { PlainTool } from './simpleChat.ts';

/*
 * A companion's conversation as threads: every session hangs off the message that started it, and what is said about
 * it later is in that message's thread. Simple chat and Detailed both read this, here, on a paired computer and on the
 * phone, so switching style only changes how one conversation is drawn. Pure, plain TypeScript, no zod.
 *
 * - The root of a thread is your message when the companion's answer to it started sessions, or the companion's own
 *   message when it started them by itself. A reply in a thread on any other message makes that message a root too.
 * - When you ask for something in the chat and the companion starts sessions for it, all it says, does and asks in that
 *   turn is in your message's thread, its first answer included. The chat keeps only your message.
 * - When it starts nothing for it, you get your answer in the chat, also when that names a session: the thread then links
 *   to it. Every other word about a session (its reports, your replies in the thread and their answers) is in its thread.
 */

/** One item of the conversation, as the model reads it. */
export interface ChatItem {
  key: string;
  at: number | null;
  /**
   * `message`: one that begins a turn, yours or one Seshboard or a session sent (`text` as it was sent); `companion`:
   * the companion's words; `work`: a tool call (`tool`) or its thinking; `card`: a card it put in the chat by itself;
   * `relay`: your words straight to one of its sessions (`job`); `other`: anything else, part of its turn.
   */
  as: 'message' | 'companion' | 'work' | 'card' | 'relay' | 'other';
  text?: string;
  /** A message another agent sent: never yours. */
  peer?: boolean;
  tool?: PlainTool;
  /** When its tool call gave its result: `at` is when the call began. */
  doneAt?: number | null;
  job?: string;
}

/** A session the companion started. `sessionId`: how the conversation names it, when the view's own id differs (one on a paired computer). */
export interface ThreadJob {
  id: string;
  sessionId?: string;
  title: string;
  startedAt: number;
}

/** A word about a thread's sessions that is said elsewhere: in another thread (`root`), or in the chat (null). */
export interface ThreadLink {
  key: string;
  at: number | null;
  root: string | null;
}

/** One reply of a thread, as its count and its New badge read it. */
export interface ThreadReply {
  key: string;
  at: number | null;
  yours: boolean;
}

export interface ChatThread {
  /** The key of the message it hangs off. */
  root: string;
  /** You wrote the message it hangs off. */
  yours: boolean;
  /** The sessions its turns started, in order. */
  jobs: string[];
  /** Everything in it after its root, in order: messages, relays, and the work behind them. */
  items: string[];
  /** What counts as a reply: the companion's words, yours and what you sent to a session. */
  replies: ThreadReply[];
  elsewhere: ThreadLink[];
}

/** A start that waits in the queue has no session yet: it goes by its call until it starts, and is never stored. */
export const QUEUED_JOB = 'queued:';
export const isQueuedJob = (job: string): boolean => job.startsWith(QUEUED_JOB);

export interface ChatThreads {
  /** By the root's key. */
  threads: ReadonlyMap<string, ChatThread>;
  /** The thread each item is in, by its key; an item in the chat has none. */
  threadOf: ReadonlyMap<string, string>;
  /** Replies in a thread you also sent to the chat. */
  inChat: ReadonlySet<string>;
  /** The root of the thread each session is in. */
  rootOf: ReadonlyMap<string, string>;
  /** The session each start_session call started, by the call's key (a queued one by its `queued:` id). */
  starts: ReadonlyMap<string, string>;
  /**
   * The sessions no call in this conversation started, oldest first, with the root they hang off (null: none here).
   * `after`: the companion's message it came after, where Simple chat's one stream has its line; missing: its root.
   */
  loose: ReadonlyArray<{ id: string; at: number; root: string | null; after?: string }>;
  /** The starts that still wait in the queue, by their `queued:` id. */
  queued: ReadonlyMap<string, { title: string; at: number }>;
  /** The sessions each of the companion's messages names, in the order it names them. */
  names: ReadonlyMap<string, readonly string[]>;
  /** The thread the last turn is in, so what the companion writes now goes there; null: the chat. */
  live: string | null;
  /** Where each turn belongs, by the key of its first item: a thread's root, or null for the chat. */
  homes: ReadonlyMap<string, string | null>;
}

/** The tool's own name, without its MCP server's (`mcp__seshboard__start_session`). */
export const toolOf = (name: string): string => (name.includes('__') ? name.slice(name.lastIndexOf('__') + 2) : name);

/** A title short enough to be a common word ("Fix") is no sign of its session in a text. */
const MIN_TITLE = 4;
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A session named in a text: `[from, to)`. */
export interface NamedJob {
  id: string;
  from: number;
  to: number;
}

const namers = new WeakMap<readonly ThreadJob[], (text: string) => NamedJob[]>();

/** One pattern for every title and id, so a long chat with many sessions reads each message once per list of sessions. */
function namerOf(jobs: readonly ThreadJob[]): (text: string) => NamedJob[] {
  const known = namers.get(jobs);
  if (known) return known;
  const ids = new Map<string, string>();
  // Two sessions with one title: the newest has the name.
  for (const job of jobs) for (const word of [job.title.trim(), job.sessionId ?? job.id]) if (word.length >= MIN_TITLE) ids.set(word.toLowerCase(), job.id);
  const words = [...ids.keys()].sort((a, b) => b.length - a.length);
  const pattern = words.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.map(escapeRegex).join('|')})(?![\\p{L}\\p{N}])`, 'giu') : null;
  const seen = new Map<string, NamedJob[]>();
  const namer = (text: string): NamedJob[] => {
    let found = seen.get(text);
    if (!found) {
      found = pattern ? [...text.matchAll(pattern)].flatMap((match) => ((id) => (id ? [{ id, from: match.index, to: match.index + match[0].length }] : []))(ids.get(match[0].toLowerCase()))) : [];
      seen.set(text, found);
    }
    return found;
  };
  namers.set(jobs, namer);
  return namer;
}

/** Where a text names each session, by its title or its id, in the order of the text. A title inside a longer one is the longer one's. */
export const namedJobs = (text: string, jobs: readonly ThreadJob[]): readonly NamedJob[] => namerOf(jobs)(text);

/** Your answer to one of its questions (a changed one too): the question and the answer, null when you dismissed it. Null for any other message. */
export function answeredQuestion(text: string): { question: string; answer: string | null } | null {
  const said = parseCompanionReply(text)?.text ?? text;
  const match = /^(?:Answer|New answer) to “([^\n]*?)”: ([\s\S]+)$/.exec(said);
  if (match) return { question: match[1]!, answer: match[2]!.replace(/\n\n\(I first said: [\s\S]*\)$/, '') };
  const dismissed = /^Dismissed “([^\n]*?)”: /.exec(said);
  return dismissed ? { question: dismissed[1]!, answer: null } : null;
}

const args = (tool: PlainTool): Record<string, unknown> => (tool.input && typeof tool.input === 'object' ? (tool.input as Record<string, unknown>) : {});
const ok = (tool: PlainTool) => !!tool.result && !tool.result.isError;

/** The session each start_session call started, and the starts that still wait in the queue. */
function startsOf(items: readonly ChatItem[], jobs: readonly ThreadJob[]): { starts: Map<string, string>; queued: Map<string, { title: string; at: number }> } {
  const starts = new Map<string, string>();
  const queued = new Map<string, { title: string; at: number }>();
  const waits: Array<{ key: string; title: string; at: number | null }> = [];
  for (const item of items) {
    if (!item.tool || toolOf(item.tool.name) !== 'start_session' || !ok(item.tool)) continue;
    const text = item.tool.result!.text;
    const known = jobs.find((job) => text.includes(job.sessionId ?? job.id));
    if (known) starts.set(item.key, known.id);
    else {
      const title = queuedStartTitle(text);
      if (title !== null) waits.push({ key: item.key, title, at: item.at });
    }
  }
  // A queued start names no session: it is the one Seshboard recorded under its title once a slot freed.
  const matched = matchQueuedStarts(waits, jobs.map((job) => ({ sessionId: job.id, title: job.title, startedAt: job.startedAt })), new Set(starts.values()));
  waits.forEach((call, i) => {
    const id = matched[i];
    if (id) return void starts.set(call.key, id);
    starts.set(call.key, QUEUED_JOB + call.key);
    queued.set(QUEUED_JOB + call.key, { title: call.title, at: call.at ?? 0 });
  });
  return { starts, queued };
}

/** What a turn's first message says about where the turn belongs. */
type Opening =
  /** Yours, in the chat. */
  | { by: 'you' }
  /** Yours, in a thread: the root's own key or a message in it, or the session it is about. `chat`: sent there too. */
  | { by: 'reply'; key: string | null; job: string | null; chat: boolean }
  /** Your answer to one of its questions, asked by the call `asked`. */
  | { by: 'answer'; asked: string }
  /** About one of its sessions: a report, or that session's own message. */
  | { by: 'job'; job: string }
  /** The companion's own: a turn Seshboard or another agent began. */
  | { by: 'itself' };

function openingOf(item: ChatItem, jobId: (sessionId: string) => string | null, askedAt: ReadonlyMap<string, string>): Opening {
  if (item.as !== 'message') return { by: 'itself' };
  const text = item.text ?? '';
  const update = parseSessionUpdate(text);
  if (update) {
    const job = jobId(update.sessionId);
    return job ? { by: 'job', job } : { by: 'itself' };
  }
  const sent = parseAgentMessage(text);
  if (sent || item.peer) {
    const job = sent && !sent.computer ? jobId(sent.sessionId) : null;
    return job ? { by: 'job', job } : { by: 'itself' };
  }
  if (text.trim() === COMPANION_GREETING) return { by: 'itself' };
  const reply = parseCompanionReply(text);
  // An answer goes where its question was asked.
  const answered = answeredQuestion(text);
  const asked = answered ? (askedAt.get(normalizeQuestion(answered.question)) ?? null) : null;
  if (asked) return { by: 'answer', asked };
  if (!reply) return { by: 'you' };
  return { by: 'reply', key: reply.to.key, job: reply.to.job ? jobId(reply.to.job.sessionId) : null, chat: reply.overview === true };
}

/** A message Seshboard or another agent sent: a session's report, or its own words. */
const isAgents = (item: ChatItem) => item.as === 'message' && (item.peer === true || parseSessionUpdate(item.text ?? '') !== null || parseAgentMessage(item.text ?? '') !== null);

/** A message later than this after a turn's last step was not steered into it: the turn had stopped mid-step (the app quit). As the window's `turns.ts` has it. */
export const STEER_GAP_MS = 5 * 60_000;

/** Whether the message at `index` is an agent's that the companion read before or between the steps of your turn: that turn goes on. */
const steeredIn = (items: readonly ChatItem[], index: number): boolean => isAgents(items[index]!) && goesOn(items, index);

/** Whether the companion read the message at `index`, from anyone, before or between the steps of the turn before it. */
function goesOn(items: readonly ChatItem[], index: number): boolean {
  let before = index - 1;
  while (before >= 0 && (items[before]!.as === 'relay' || items[before]!.as === 'card')) before--;
  const last = items[before];
  // A message: yours, which the companion has not begun on yet, or another one steered in.
  if (last?.as !== 'work' && last?.as !== 'message') return false;
  const at = items[index]!.at;
  // It asked you something and said nothing more: that ended the turn, so a report after it is about its own thread.
  if (last.tool && toolOf(last.tool.name) === 'ask_user') return false;
  // Of calls made together, the last one listed isn't always the last one done.
  let from = last.doneAt ?? last.at;
  for (let i = before; from !== null && items[i]?.as === 'work'; i--) from = Math.max(from, items[i]!.doneAt ?? 0);
  return from === null || at === null || at - from <= STEER_GAP_MS;
}

/** Reads a companion's conversation as its chat and its threads. `jobs`: every session it started, whatever started it. */
export function readThreads(items: readonly ChatItem[], jobs: readonly ThreadJob[]): ChatThreads {
  const ids = new Map(jobs.map((job) => [job.sessionId ?? job.id, job.id]));
  const jobId = (sessionId: string) => ids.get(sessionId) ?? null;
  const { starts, queued } = startsOf(items, jobs);
  const called = new Set(starts.values());
  const loose = jobs.filter((job) => !called.has(job.id)).sort((a, b) => a.startedAt - b.startedAt);
  const keys = new Map(items.map((item) => [item.key, item]));

  const threads = new Map<string, ChatThread>();
  const threadOf = new Map<string, string>();
  const inChat = new Set<string>();
  const rootOf = new Map<string, string>();
  const names = new Map<string, readonly string[]>();
  /** Where each question was asked last, by its words. */
  const askedAt = new Map<string, string>();

  const threadAt = (root: string): ChatThread => {
    let thread = threads.get(root);
    if (!thread) {
      const item = keys.get(root);
      thread = { root, yours: item?.as === 'message' && openingOf(item, jobId, askedAt).by !== 'itself', jobs: [], items: [], replies: [], elsewhere: [] };
      threads.set(root, thread);
    }
    return thread;
  };
  const hang = (job: string, root: string) => {
    if (rootOf.has(job)) return;
    rootOf.set(job, root);
    threadAt(root).jobs.push(job);
  };
  const put = (item: ChatItem, root: string | null) => {
    if (root === null || root === item.key) return;
    const thread = threadAt(root);
    threadOf.set(item.key, root);
    thread.items.push(item.key);
    const yours = item.as === 'relay' || (item.as === 'message' && !item.peer && !parseSessionUpdate(item.text ?? '') && !parseAgentMessage(item.text ?? ''));
    if (yours || item.as === 'companion') thread.replies.push({ key: item.key, at: item.at, yours });
  };

  // The last thing the companion said in the chat itself, or in answer to a request there: what a session no call here
  // started hangs off (an answer that is in the request's thread: that thread).
  let lastSaid: string | null = null;
  const after = new Map<string, string>();
  // Sessions older than what is here have no root, until a report on one comes.
  const begins = items.find((item) => item.at !== null)?.at ?? Infinity;
  let live: string | null = null;
  const homes = new Map<string, string | null>();
  let nextLoose = loose.findIndex((job) => job.startedAt >= begins);
  const hangLoose = (at: number | null) => {
    // One from before its first words here waits for them.
    while (lastSaid && at !== null && nextLoose >= 0 && nextLoose < loose.length && loose[nextLoose]!.startedAt <= at) {
      const { id } = loose[nextLoose++]!;
      if (!rootOf.has(id) && threadOf.has(lastSaid)) after.set(id, lastSaid);
      hang(id, threadOf.get(lastSaid) ?? lastSaid);
    }
  };

  for (let from = 0; from < items.length; ) {
    let end = from + 1;
    // Only a turn of yours: its answer is for you, whatever came in meanwhile.
    const asked = items[from]!.as === 'message' && !isAgents(items[from]!);
    while (end < items.length && (items[end]!.as !== 'message' || (asked && steeredIn(items, end)))) end++;
    const turn = items.slice(from, end);
    from = end;
    const first = turn[0]!;
    hangLoose(first.at);

    const opening = openingOf(first, jobId, askedAt);
    let home: string | null = null;
    if (opening.by === 'reply') {
      const quoted = opening.key !== null && keys.has(opening.key) ? opening.key : null;
      // On a message in a thread: that thread. On one in the chat: its own. One this conversation lost: its session's.
      home = (quoted && threadOf.get(quoted)) ?? (opening.job && !(quoted && threads.has(quoted)) ? rootOf.get(opening.job) : null) ?? quoted;
      if (home && opening.chat) inChat.add(first.key);
    } else if (opening.by === 'answer') home = threadOf.get(opening.asked) ?? null;
    else if (opening.by === 'job') home = rootOf.get(opening.job) ?? null;

    // A request of yours that starts sessions is answered in the thread it makes; one that starts nothing, in the chat.
    const request = opening.by === 'you' && turn.some((item) => item.tool !== undefined && starts.has(item.key));
    if (request) home = first.key;

    const yours = opening.by === 'you' || opening.by === 'reply' || opening.by === 'answer';

    // The sessions this turn started, each under its root.
    const words = (index: number, step: 1 | -1) => {
      for (let i = index; i >= 0 && i < turn.length; i += step) if (turn[i]!.as === 'companion') return turn[i]!.key;
      return null;
    };
    turn.forEach((item, i) => {
      const job = item.tool && starts.get(item.key);
      if (!job) return;
      const own = yours ? first.key : null;
      hang(job, home ?? own ?? words(i, 1) ?? words(i, -1) ?? lastSaid ?? first.key);
    });

    // A report on a session with no root here (it began before this conversation): the companion's first words on it are.
    let waiting = opening.by === 'job' && !home ? opening.job : null;
    const places = turn.map((item, i): string | null | undefined => {
      if (item.tool && toolOf(item.tool.name) === 'ask_user' && !item.tool.result?.isError) {
        const question = args(item.tool).question;
        if (typeof question === 'string') askedAt.set(normalizeQuestion(question), item.key);
      }
      if (item.as === 'card') return null;
      if (item.as === 'relay') return (item.job && rootOf.get(item.job)) ?? null;
      if (item.as !== 'companion') return undefined;
      const named = [...new Set(namedJobs(item.text ?? '', jobs).map((one) => one.id))];
      if (named.length) names.set(item.key, named);
      if (threads.has(item.key)) return null;
      if (waiting) {
        hang(waiting, item.key);
        home = item.key;
        waiting = null;
        return null;
      }
      // You get your answer where your turn is, the chat or a thread, whatever it names.
      if (yours) return home;
      return named.map((job) => rootOf.get(job)).find((root) => root !== undefined) ?? home;
    });
    // Work goes with the words after it, else the ones before it.
    const near = (index: number, step: 1 | -1) => {
      for (let i = index; i >= 0 && i < turn.length; i += step) if (turn[i]!.as === 'companion') return places[i];
      return undefined;
    };
    turn.forEach((item, i) => {
      hangLoose(item.at);
      // One steered in goes with its session's thread; the turn's own place stays what its first message says.
      const about = i > 0 && item.as === 'message' ? openingOf(item, jobId, askedAt) : null;
      const place = item.as === 'message' ? ((about?.by === 'job' ? rootOf.get(about.job) : null) ?? home) : [places[i], near(i, 1), near(i, -1), home].find((one) => one !== undefined)!;
      put(item, place);
      if ((item.as === 'companion' || item.as === 'card') && (request || !threadOf.has(item.key))) lastSaid = item.key;
      if (item.as !== 'companion') return;
      // Its other sessions' threads say where this is. A thread this turn itself hangs off needs no link to its own answer.
      const here = place;
      const named = [...(names.get(item.key) ?? []), ...(opening.by === 'job' ? [opening.job] : [])];
      for (const root of new Set(named.map((job) => rootOf.get(job)))) {
        if (root === undefined || root === here || root === item.key || root === first.key) continue;
        threadAt(root).elsewhere.push({ key: item.key, at: item.at, root: here });
      }
    });
    homes.set(first.key, home);
    if (first.as === 'message') live = home;
  }
  hangLoose(Infinity);
  return { threads, threadOf, inChat, rootOf, starts, queued, names, live, homes, loose: loose.map((job) => ({ id: job.id, at: job.startedAt, root: rootOf.get(job.id) ?? null, ...(after.has(job.id) ? { after: after.get(job.id)! } : {}) })) };
}

/** A permission, question or plan of the companion's own session, as its place in the conversation is read. */
export interface ChatRequest {
  /** The call it is about, when the conversation has it by that id. */
  toolUseId?: string | null | undefined;
  /** One of its subagents asks. */
  subagent?: boolean | undefined;
  createdAt: number;
}

const AGENT_TOOLS = new Set(['Agent', 'Task']);
/** A subagent that works on by itself: its call has its result at once. */
const inBackground = (tool: PlainTool) => /async agent launched/i.test(tool.result?.text ?? '');

/**
 * The thread a request of the companion's own belongs to: the one whose message the turn answers that asks. Null for
 * the chat: a turn there, and one that took in messages from more than one place, where nothing says which it is for.
 */
export function threadOfRequest(items: readonly ChatItem[], asks: Pick<ChatThreads, 'homes'>, request: ChatRequest): string | null {
  /** Every place the turn at `index` had messages from by then: messages that came in between its steps too. */
  const places = (index: number): Set<string | null> => {
    const found = new Set<string | null>();
    for (let i = index; i >= 0; i--) {
      const home = asks.homes.get(items[i]!.key);
      if (home === undefined) continue;
      found.add(home);
      if (items[i]!.as !== 'message' || !goesOn(items, i)) break;
    }
    return found;
  };
  const before = (at: number) => items.findLastIndex((item) => item.as !== 'relay' && item.as !== 'card' && (item.at === null || item.at <= at));
  const call = request.toolUseId ? items.findIndex((item) => item.tool?.id === request.toolUseId) : -1;
  let from = [call >= 0 ? call : before(request.createdAt)];
  if (request.subagent && call < 0) {
    // Its own steps are not in the conversation: the call that started it is, and more than one can be at work.
    const at = items.flatMap((item, i) => (item.tool && AGENT_TOOLS.has(item.tool.name) && (!item.tool.result || inBackground(item.tool)) && (item.at === null || item.at <= request.createdAt) ? [i] : []));
    if (at.length) from = at;
  }
  const found = new Set(from.flatMap((index) => [...places(index)]));
  return found.size === 1 ? [...found][0]! : null;
}

/** One of its questions, where it was asked. */
export interface AskedHere {
  /** The key of the call that asked it, or the question's own id when no call here did. */
  id: string;
  question: string;
  context?: string | undefined;
  choices: readonly string[];
  details?: readonly string[] | undefined;
  recommended?: number | undefined;
  job: string | null;
  /** It still waits (also put off): its id, for the answer. */
  open: { id: string; later: boolean } | null;
  /** What you answered; null when you dismissed it; missing when it was settled another way, or its answer is no longer here. */
  answer?: string | null;
  /** Its id while the answer can still be changed. */
  editable: string | null;
}

/** A question of the companion's as this reads it, from the companion or a paired computer's list. */
export interface AskedQuestionState {
  id: string;
  question: string;
  context?: string | undefined;
  choices: readonly string[];
  details?: readonly string[] | undefined;
  recommended?: number | undefined;
  job: string | null;
  askedAt: number;
  later: boolean;
}

/**
 * Its questions by the message they were asked with (the companion's words around the call, whichever says more), so
 * each shows as a card at the end of it, and as one line once settled. Asked again, only the last asking has it. One no
 * call here asked is at the last thing the companion said before it. `''`: before everything.
 */
export function askedWith(items: readonly ChatItem[], questions: readonly AskedQuestionState[], handled: readonly { id: string; question: string; answer: string | null }[], jobId: (sessionId: string) => string | null = (id) => id): Map<string, AskedHere[]> {
  const out = new Map<string, AskedHere[]>();
  const put = (key: string, asked: AskedHere) => void out.set(key, [...(out.get(key) ?? []), asked]);
  const waiting = new Map(questions.map((q) => [normalizeQuestion(q.question), q]));
  const settled = new Map([...handled].reverse().map((q) => [normalizeQuestion(q.question), q]));
  const calls = new Map<string, number>();
  const answers = new Map<string, string | null>();
  items.forEach((item, i) => {
    if (item.tool && toolOf(item.tool.name) === 'ask_user' && !item.tool.result?.isError) {
      const question = args(item.tool).question;
      if (typeof question !== 'string' || !question.trim()) return;
      calls.delete(normalizeQuestion(question));
      calls.set(normalizeQuestion(question), i);
      answers.delete(normalizeQuestion(question));
    }
    const answered = item.as === 'message' ? answeredQuestion(item.text ?? '') : null;
    if (answered) answers.set(normalizeQuestion(answered.question), answered.answer);
  });
  for (const [key, at] of calls) {
    const open = waiting.get(key);
    waiting.delete(key);
    const input = args(items[at]!.tool!);
    const read = readAskUser(input);
    if ('error' in read) continue;
    const words = (step: 1 | -1) => {
      for (let i = at + step; i >= 0 && i < items.length && items[i]!.as !== 'message'; i += step) if (items[i]!.as === 'companion' && items[i]!.text?.trim()) return items[i]!;
      return null;
    };
    const [before, after] = [words(-1), words(1)];
    const place = before && after ? (after.text!.length > before.text!.length ? after : before) : (before ?? after ?? items[at]!);
    const done = settled.get(key);
    const answer = done ? done.answer : answers.get(key);
    put(place.key, { id: items[at]!.key, ...read, job: read.job ? jobId(read.job) : null, open: open ? { id: open.id, later: open.later } : null, ...(open || answer === undefined ? {} : { answer }), editable: !open && done?.answer ? done.id : null });
  }
  for (const q of waiting.values()) {
    const place = items.findLast((item) => (item.as === 'companion' || item.as === 'card') && item.at !== null && item.at <= q.askedAt);
    put(place?.key ?? '', { id: q.id, question: q.question, context: q.context, choices: q.choices, details: q.details, recommended: q.recommended, job: q.job, open: { id: q.id, later: q.later }, editable: null });
  }
  return out;
}

/** What the chat itself shows: everything that is in no thread, and the replies you sent there too, in order. */
export const mainStream = <T extends { key: string }>(items: readonly T[], asks: Pick<ChatThreads, 'threadOf' | 'inChat'>): T[] => items.filter((item) => !asks.threadOf.has(item.key) || asks.inChat.has(item.key));

/** You follow the threads you started or wrote in, until you say otherwise: only those count as new and notify you. */
export const followsThread = (thread: Pick<ChatThread, 'yours' | 'replies'>, said: boolean | undefined): boolean => said ?? (thread.yours || thread.replies.some((reply) => reply.yours));

/** How many of a thread's replies came after you last looked; yours are never new. */
export const freshReplies = (thread: Pick<ChatThread, 'replies'>, seen: number): number => thread.replies.filter((reply) => !reply.yours && (reply.at ?? 0) > seen).length;

/** "↳ Started 2 sessions" under a root. */
export const startedLine = (count: number): string => (count === 1 ? 'Started a session' : `Started ${count} sessions`);

/** "5 replies", or what the button says before there is one. */
export const repliesLabel = (count: number): string => (count === 0 ? 'Reply in thread' : count === 1 ? '1 reply' : `${count} replies`);

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** The day of a message, for the line above the first one of it: Today, Yesterday, or its date. */
export function chatDay(at: number, now: number, locale?: string): string {
  const day = new Date(at);
  const today = new Date(now);
  if (sameDay(day, today) || at > now) return 'Today';
  if (sameDay(day, new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1))) return 'Yesterday';
  return day.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', ...(day.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) });
}

/** When a message was written, beside its name: the time, with the day in front when it is not today's. */
export function chatTime(at: number, now: number, locale?: string): string {
  const time = new Date(at).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  const day = chatDay(at, now, locale);
  return day === 'Today' ? time : `${day} ${time}`;
}

/** The first row of each day, by its key, with its time: what the day's line sits above. */
export function chatDays<T>(rows: readonly T[], of: (row: T) => { key: string; at: number | null }): ReadonlyMap<string, number> {
  const days = new Map<string, number>();
  let last = '';
  for (const row of rows) {
    const { key, at } = of(row);
    if (at === null) continue;
    const day = new Date(at).toDateString();
    if (day !== last) days.set(key, at);
    last = day;
  }
  return days;
}

/**
 * The thread the companion still writes its first answer in, for "Nova is replying…" on its root; null once it said
 * something there, or while it doesn't work on one.
 */
export function replyingIn(asks: Pick<ChatThreads, 'live' | 'threads'>, working: boolean): string | null {
  if (!working || asks.live === null) return null;
  return asks.threads.get(asks.live)?.replies.every((reply) => reply.yours) ? asks.live : null;
}

/**
 * A turn's steps go under the words that follow them ("Ran 2 commands · Show work"), as one message. `role`: a run of
 * steps that can move, the companion's words, or anything else, which ends the run. A run without words stays a row.
 */
export function stepsUnderWords<T>(rows: readonly T[], role: (row: T) => 'steps' | 'words' | null): { rows: T[]; under: Map<T, T[]> } {
  const out: T[] = [];
  const under = new Map<T, T[]>();
  let steps: T[] = [];
  for (const row of rows) {
    const as = role(row);
    if (as === 'steps') {
      steps.push(row);
      continue;
    }
    if (as === 'words' && steps.length) under.set(row, steps);
    else out.push(...steps);
    steps = [];
    out.push(row);
  }
  return { rows: [...out, ...steps], under };
}
