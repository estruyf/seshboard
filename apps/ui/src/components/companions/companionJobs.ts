import { matchQueuedStarts, normalizeQuestion, parseAgentMessage, parseCompanionReply, parseSessionUpdate, queuedStartTitle, type CompanionQuestion } from '@seshboard/protocol/client';
import type { DisplayItem, RenderItem } from '../transcript/displayItems.ts';

/*
 * Which job each item of a companion's chat is about (#424, board 10). The jobs are the sessions the companion
 * started; an item is about at most one, read from the chat itself, so the model writes nothing new for it. Pure, so
 * tests import it.
 */

/** A session the companion started, as the tags need it: its title and start time tie a queued start to it. */
export interface JobSession {
  sessionId: string;
  title?: string;
  startedAt?: number;
}

/** The tool's own name, without the MCP server's prefix (`mcp__seshboard__start_session`). */
const toolName = (name: string) => {
  const at = name.lastIndexOf('__');
  return at < 0 ? name : name.slice(at + 2);
};

/**
 * The message a question of the companion's (ask_user) was asked in, by its key: its own words next to the call in that
 * turn, just before or just after it, whichever says more (the explanation is usually there). The call itself when the
 * turn has no words; null when the chat doesn't hold the call (a run of its own asked it, or the chat started again).
 */
export function askedIn(items: readonly DisplayItem[], question: Pick<CompanionQuestion, 'question' | 'job'>): string | null {
  const wanted = normalizeQuestion(question.question);
  const asks = (item: DisplayItem) => {
    if (item.kind !== 'tool' || item.subagent || toolName(item.name) !== 'ask_user' || item.result?.isError) return false;
    const input = (item.input ?? {}) as { question?: unknown; job?: unknown };
    const job = typeof input.job === 'string' && input.job.trim() ? input.job.trim() : null;
    return typeof input.question === 'string' && normalizeQuestion(input.question) === wanted && job === question.job;
  };
  // The last call: asking it again replaced the card.
  const at = items.findLastIndex(asks);
  if (at < 0) return null;
  const words = (step: 1 | -1) => {
    for (let i = at + step; i >= 0 && i < items.length; i += step) {
      const item = items[i]!;
      if ((item.kind === 'user' && !item.subagent) || item.kind === 'command') return null;
      if (item.kind === 'text' && !item.subagent && item.text.trim()) return item;
    }
    return null;
  };
  const [before, after] = [words(-1), words(1)];
  if (before && after) return after.text.length > before.text.length ? after.key : before.key;
  return (before ?? after ?? items[at]!).key;
}

/** The tools that act on one session the companion started. */
const SESSION_TOOLS = new Set(['message_session', 'read_session', 'wait_for_session', 'set_thread_summary', 'ask_user']);

/** The session a start_session call started: one of `started` its result names ("… as session <id>, …"). */
export function startedBy(item: DisplayItem, started: readonly JobSession[]): string | null {
  if (item.kind !== 'tool' || toolName(item.name) !== 'start_session' || !item.result || item.result.isError) return null;
  const text = item.result.text;
  const known = started.find((s) => text.includes(s.sessionId));
  if (known) return known.sessionId;
  return /\bas session ([^\s,]+?)[.,]?(?:\s|$)/.exec(text)?.[1] ?? null;
}

/**
 * The session each start_session call started, by index. A start that waited in the queue names none: it is tied to
 * the session Seshboard recorded under its title once a slot freed (`matchQueuedStarts`), so it gets its card, lane
 * and thread like any other.
 */
export function startedSessions(items: readonly DisplayItem[], started: readonly JobSession[]): Map<number, string> {
  const begun = new Map<number, string>();
  const queued: Array<{ index: number; title: string; at: number | null }> = [];
  items.forEach((item, index) => {
    const direct = startedBy(item, started);
    if (direct) return void begun.set(index, direct);
    if (item.kind !== 'tool' || toolName(item.name) !== 'start_session' || !item.result || item.result.isError) return;
    const title = queuedStartTitle(item.result.text);
    if (title !== null) queued.push({ index, title, at: item.at });
  });
  if (!queued.length) return begun;
  const candidates = started.flatMap((s) => (typeof s.title === 'string' ? [{ sessionId: s.sessionId, title: s.title, startedAt: s.startedAt ?? 0 }] : []));
  const matched = matchQueuedStarts(queued, candidates, new Set(begun.values()));
  queued.forEach((call, i) => matched[i] && begun.set(call.index, matched[i]!));
  return begun;
}

/** The session another session tool (message_session, read_session, wait_for_session) acted on, when it is a job. */
function touchedBy(item: Extract<DisplayItem, { kind: 'tool' }>, started: readonly JobSession[]): string | null {
  if (!SESSION_TOOLS.has(toolName(item.name))) return null;
  const input = JSON.stringify(item.input ?? '');
  return started.find((s) => input.includes(s.sessionId))?.sessionId ?? null;
}

/** A title short enough to be a common word ("Fix") is no sign of its job in the text. */
const MIN_TITLE = 4;

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The jobs an item is about, from the sessions it names (#424, board 16): their ids or titles in a message's text, or
 * the sessions its tool calls act on (start_session's result, message_session, read_session, wait_for_session). In the
 * order the companion started them. A message about several appears in each of their threads.
 */
export function jobsMentioned(item: DisplayItem | RenderItem, started: readonly JobSession[]): string[] {
  const found = new Set<string>();
  const visit = (one: DisplayItem | RenderItem) => {
    if (one.kind === 'activity') return one.items.forEach(visit);
    if (one.kind === 'tool') {
      const begun = startedBy(one, started);
      if (begun) found.add(begun);
      const touched = touchedBy(one, started);
      if (touched) found.add(touched);
      return;
    }
    if (one.kind !== 'text' || one.subagent) return;
    for (const s of started) {
      if (one.text.includes(s.sessionId)) found.add(s.sessionId);
      else if (s.title && s.title.trim().length >= MIN_TITLE && new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(s.title.trim())}(?![\\p{L}\\p{N}])`, 'iu').test(one.text)) found.add(s.sessionId);
    }
  };
  visit(item);
  return started.flatMap((s) => (found.has(s.sessionId) ? [s.sessionId] : []));
}

/** A message that starts a turn: one of yours, or one Seshboard or another session sent. */
const startsTurn = (item: DisplayItem) => (item.kind === 'user' && !item.subagent) || item.kind === 'command';

/** The job a turn's first item is about: a session update's, a reply's, or a started session's message. */
function startJob(item: DisplayItem, started: readonly JobSession[]): string | null {
  if (item.kind !== 'user' || item.subagent || item.peer) return null;
  const update = parseSessionUpdate(item.text);
  if (update) return update.sessionId;
  const reply = parseCompanionReply(item.text);
  if (reply) return reply.to.job?.sessionId ?? null;
  const message = parseAgentMessage(item.text);
  if (message && !message.computer && started.some((s) => s.sessionId === message.sessionId)) return message.sessionId;
  return null;
}

/**
 * The starts that still wait in the queue, by the call's key, with the title they will start with: no session yet. The
 * overview shows each as a Queued card in place of its call, until it starts and becomes a job like any other.
 */
export function queuedStarts(items: readonly DisplayItem[], started: readonly JobSession[]): Map<string, string> {
  const begun = startedSessions(items, started);
  const out = new Map<string, string>();
  items.forEach((item, index) => {
    if (begun.has(index) || item.kind !== 'tool' || toolName(item.name) !== 'start_session' || !item.result || item.result.isError) return;
    const title = queuedStartTitle(item.result.text);
    if (title !== null) out.set(item.key, title);
  });
  return out;
}

/** A queued start's stand-in job in the overview, until it starts: never a session id, never stored as seen. */
export const QUEUED_JOB = 'queued:';
export const isQueuedJob = (job: string): boolean => job.startsWith(QUEUED_JOB);

/**
 * Every item's job, by index:
 * - a session update: its session; a reply: the job of what it quotes; a started session's message: that session;
 * - a start_session call: the session it started (a queued one: once it started);
 * - a message_session, read_session or wait_for_session call on a job: that job, so it goes to its thread;
 * - the companion's text, thinking and tool calls in the turn after a session update or a reply about a job: that job,
 *   unless the turn also touches another job (a start, a message to another session), or the text names another one;
 * - a turn your plain message started: none, except the calls above.
 */
export function jobTags(items: readonly DisplayItem[], started: readonly JobSession[]): Array<string | null> {
  const tags: Array<string | null> = items.map(() => null);
  const begunAt = startedSessions(items, started);
  let i = 0;
  while (i < items.length) {
    // One turn: its first item, up to the next message that starts one.
    let end = i + 1;
    while (end < items.length && !startsTurn(items[end]!)) end++;
    const first = startsTurn(items[i]!) ? startJob(items[i]!, started) : null;
    if (first) tags[i] = first;
    const touched = new Set<string>();
    if (first) touched.add(first);
    for (let j = i; j < end; j++) {
      const item = items[j]!;
      if (item.kind !== 'tool') continue;
      const begun = begunAt.get(j);
      if (begun) {
        tags[j] = begun;
        touched.add(begun);
        continue;
      }
      const other = item.subagent ? null : touchedBy(item, started);
      if (other) {
        tags[j] = other;
        touched.add(other);
      }
    }
    if (first && touched.size === 1) {
      for (let j = i + 1; j < end; j++) {
        const item = items[j]!;
        if (tags[j] !== null) continue;
        // A message that names another job is about several: it has no single job (`jobsMentioned`).
        if (item.kind === 'text' && !item.subagent && jobsMentioned(item, started).some((job) => job !== first)) continue;
        if ((item.kind === 'text' || item.kind === 'tool') && !item.subagent) tags[j] = first;
        else if (item.kind === 'thinking') tags[j] = first;
      }
    }
    i = end;
  }
  return tags;
}

/** The job of `items[index]`, as `jobTags` reads it (null for none). */
export function jobOf(items: readonly DisplayItem[], index: number, started: readonly JobSession[]): string | null {
  return jobTags(items, started)[index] ?? null;
}

/**
 * Each job's starting message: the message that began the turn where the companion started it (yours, most often).
 * The filter shows it with the job's own items.
 */
export function jobStarts(items: readonly DisplayItem[], tags: ReadonlyArray<string | null>): Map<string, string> {
  const starts = new Map<string, string>();
  let turnStart: string | null = null;
  items.forEach((item, index) => {
    if (startsTurn(item)) turnStart = item.key;
    const tag = tags[index];
    // Only the call that started it: a later message_session to it is in its thread, not where it began.
    if (item.kind === 'tool' && toolName(item.name) === 'start_session' && tag && turnStart && !starts.has(tag)) starts.set(tag, turnStart);
  });
  return starts;
}

/**
 * The jobs each of the companion's messages is about, by its key, for the job chips in its header: what it names, the jobs its
 * turn's calls act on (message_session, read_session, wait_for_session), and its own job (`tags`). Only messages about at least one job are listed.
 */
export function aboutJobs(items: readonly DisplayItem[], tags: ReadonlyArray<string | null>, started: readonly JobSession[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let i = 0;
  while (i < items.length) {
    let end = i + 1;
    while (end < items.length && !startsTurn(items[end]!)) end++;
    const byTools = new Set<string>();
    // The sessions its calls act on (a start has its card already, right there).
    for (let j = i; j < end; j++) {
      const item = items[j]!;
      const touched = item.kind === 'tool' && !item.subagent ? touchedBy(item, started) : null;
      if (touched) byTools.add(touched);
    }
    for (let j = i; j < end; j++) {
      const item = items[j]!;
      if (item.kind !== 'text' || item.subagent) continue;
      const jobs = new Set([...(tags[j] ? [tags[j]!] : []), ...jobsMentioned(item, started), ...byTools]);
      if (jobs.size) out.set(item.key, started.flatMap((s) => (jobs.has(s.sessionId) ? [s.sessionId] : [])).concat([...jobs].filter((job) => !started.some((s) => s.sessionId === job))));
    }
    i = end;
  }
  return out;
}

/** What one of your messages led to: the jobs its turn started or wrote to, and the companion's answer if it went to them. */
export interface TurnWork {
  jobs: Array<{ job: string; kind: 'started' | 'sent' }>;
  /** The first line of the companion's last words in that turn, when they are in a job's thread rather than here. */
  reply: string | null;
}

/** The first line with words, without the marks of a heading, a list or bold text. */
const firstLine = (text: string): string | null => {
  const line = text.split('\n').map((l) => l.trim()).find(Boolean);
  return line ? line.replace(/^(#+|[-*]|\d+\.)\s+/, '').replace(/\*\*/g, '') : null;
};

/** A message of yours that begins a turn: not a report, a session's message or a reply about a job. */
function yours(item: DisplayItem): boolean {
  if (item.kind !== 'user' || item.subagent || item.peer) return false;
  if (parseSessionUpdate(item.text) || parseAgentMessage(item.text)) return false;
  return !parseCompanionReply(item.text)?.to.job;
}

/**
 * For each of your messages in the chat, by its key, what the companion did with jobs in the turn it started: the
 * sessions it started (start_session) and wrote to (message_session), and the first line of its answer when that went to
 * a job's thread (`tags`, `about`). The chat shows it under your message, so the work it led to is never out of sight.
 * Only messages that led to work are listed.
 */
export function turnWork(items: readonly DisplayItem[], tags: ReadonlyArray<string | null>, started: readonly JobSession[], about: ReadonlyMap<string, readonly string[]>): Map<string, TurnWork> {
  const begunAt = startedSessions(items, started);
  const out = new Map<string, TurnWork>();
  let i = 0;
  while (i < items.length) {
    let end = i + 1;
    while (end < items.length && !startsTurn(items[end]!)) end++;
    const first = items[i]!;
    if (yours(first)) {
      const jobs: TurnWork['jobs'] = [];
      let reply: string | null = null;
      for (let j = i + 1; j < end; j++) {
        const item = items[j]!;
        if ('subagent' in item && item.subagent) continue;
        if (item.kind === 'text') {
          if (tags[j] || about.get(item.key)?.length) reply = firstLine(item.text);
          else reply = null;
          continue;
        }
        if (item.kind !== 'tool') continue;
        const begun = begunAt.get(j);
        const sent = !begun && toolName(item.name) === 'message_session' && !item.result?.isError ? touchedBy(item, started) : null;
        const job = begun ?? sent;
        if (job && !jobs.some((w) => w.job === job)) jobs.push({ job, kind: begun ? 'started' : 'sent' });
      }
      if (jobs.length) out.set(first.key, { jobs, reply });
    }
    i = end;
  }
  return out;
}
