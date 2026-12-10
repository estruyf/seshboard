import { matchQueuedStarts, parseAgentMessage, parseCompanionReply, parseSessionUpdate, queuedStartTitle } from '@seshboard/protocol/client';
import type { DisplayItem } from '../transcript/displayItems.ts';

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

/** The tools that act on one session the companion started. */
const SESSION_TOOLS = new Set(['message_session', 'read_session', 'wait_for_session']);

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
 *   unless the turn also touches another job (a start, a message to another session);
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
