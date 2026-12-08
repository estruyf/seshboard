import { parseAgentMessage, parseCompanionReply, parseSessionUpdate, stepJob } from '@seshboard/protocol/client';
import type { DisplayItem } from '../transcript/displayItems.ts';

/**
 * The job filter's row and Jobs ▾ (#424, board 13), where no panel lists the jobs: live chips, and every job searched
 * and grouped. In the protocol, so the phone sorts and folds the same way.
 */
export { fitChips, jobChips, jobGroups, liveJobs, shownJobs, stepJob, type JobChipRow, type JobGroup, type JobItem } from '@seshboard/protocol/client';

/**
 * What a key in Jobs ▾'s search does: ↑ and ↓ move the highlight through the rows shown (`ids`), Enter picks the
 * highlighted one, and anything else is typing (null). Esc is the popover's: it closes and gives focus back.
 */
export function pickerKey(key: string, ids: readonly string[], current: string | null): { highlight: string | null } | { pick: string } | null {
  if (key === 'ArrowDown' || key === 'ArrowUp') return { highlight: stepJob(ids, current, key === 'ArrowDown' ? 1 : -1) };
  if (key === 'Enter' && current) return { pick: current };
  return null;
}

/*
 * Which job each item of a companion's chat is about (#424, board 10). The jobs are the sessions the companion
 * started; an item is about at most one, read from the chat itself, so the model writes nothing new for it. Pure, so
 * tests import it.
 */

/** A session the companion started, as the tags need it. */
export interface JobSession {
  sessionId: string;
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
 * Every item's job, by index:
 * - a session update: its session; a reply: the job of what it quotes; a started session's message: that session;
 * - a start_session call: the session it started;
 * - the companion's text in the turn after a session update or a reply about a job: that job, unless the turn also
 *   touches another job (a start, a message to another session);
 * - a turn your plain message started: none.
 */
export function jobTags(items: readonly DisplayItem[], started: readonly JobSession[]): Array<string | null> {
  const tags: Array<string | null> = items.map(() => null);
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
      const begun = startedBy(item, started);
      if (begun) {
        tags[j] = begun;
        touched.add(begun);
        continue;
      }
      const other = touchedBy(item, started);
      if (other) touched.add(other);
    }
    if (first && touched.size === 1) {
      for (let j = i + 1; j < end; j++) if (items[j]!.kind === 'text' && !(items[j] as { subagent: boolean }).subagent) tags[j] = first;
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
    if (item.kind === 'tool' && tag && turnStart && !starts.has(tag)) starts.set(tag, turnStart);
  });
  return starts;
}
