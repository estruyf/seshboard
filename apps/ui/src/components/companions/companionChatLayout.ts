import { parseAgentMessage, parseCompanionReply, parseSessionUpdate } from '@seshboard/protocol/client';
import type { RenderItem } from '../transcript/displayItems.ts';

/*
 * A companion's chat as an overview and threads (#424, boards 14 and 15): where each item sits in a thread, and what
 * the overview shows: the items about no job, one card per job where it started, and one echo per job when something
 * new came in that you haven't seen. Pure, so tests import it.
 */

/** Where an item sits: yours on the right, the companion's on the left, a job's report as a compact card, a note centred. */
export type ChatSide = 'you' | 'companion' | 'update' | 'center';

/** Where an item sits in a thread. */
export function chatSide(item: RenderItem): ChatSide {
  switch (item.kind) {
    case 'user':
      if (item.peer) return 'update';
      if (!item.subagent && (parseSessionUpdate(item.text) || parseAgentMessage(item.text))) return 'update';
      return item.subagent ? 'companion' : 'you';
    case 'command':
    case 'companion-relay':
    case 'companion-ask':
      return 'you';
    case 'notice':
      return 'center';
    default:
      return 'companion';
  }
}

/** When an item happened (a run of tool calls: its first step's). */
export function itemAt(item: RenderItem): number | null {
  if (item.kind === 'activity') return item.items.find((i) => i.at !== null)?.at ?? null;
  return 'at' in item && typeof item.at === 'number' ? item.at : null;
}

export interface ChatRow {
  side: ChatSide;
  /** The first item of a run of the companion's: it carries its 22px head. */
  head: boolean;
  /** On a head outside a thread: the job the run is about (one job only). Never inside a thread. */
  job: string | null;
}

/**
 * Every item's place, by index: its side, and whether it starts a run of the companion's (its head). `jobOf` gives an
 * item's job; `thread`: the items are one job's thread, so they carry no job tags.
 */
export function chatLayout(items: readonly RenderItem[], jobOf: (item: RenderItem) => string | null, thread: boolean): ChatRow[] {
  return items.map((item, i) => {
    const side = chatSide(item);
    const head = side === 'companion' && (i === 0 || chatSide(items[i - 1]!) !== 'companion');
    return { side, head, job: head && !thread ? jobOf(item) : null };
  });
}

/** The tool names in a run of tool calls (or one call). */
export function toolNamesOf(item: RenderItem): string[] {
  if (item.kind === 'tool') return [item.name];
  if (item.kind !== 'activity') return [];
  return item.items.flatMap((i) => (i.kind === 'tool' ? [i.name] : []));
}

/** "3 tools" or the one tool's own name (without its MCP prefix): a folded run's line. */
export function toolSummary(names: readonly string[]): string {
  const short = (name: string) => name.slice(name.lastIndexOf('__') < 0 ? 0 : name.lastIndexOf('__') + 2);
  if (names.length === 1) return short(names[0]!);
  return `${names.length} tools`;
}

/** The main area is too narrow for the overview and a job's thread side by side under this width (together). */
export const THREAD_SIDE_BY_SIDE = 1000;

/** Whether a job's thread opens beside the overview (else it takes its place, with a back arrow). */
export const threadBeside = (areaWidth: number | null): boolean => areaWidth === null || areaWidth >= THREAD_SIDE_BY_SIDE;

/** How much of the session's body what sits beside the chat and the thread takes (the panels the rail opens). */
export const threadBesideWidth = (widths: readonly number[]): number => Math.round(widths.reduce((sum, w) => sum + Math.max(0, w), 0));

/**
 * The room for the chat and a job's thread together: the session's body less what sits beside them. The rail of tools
 * is outside the body, so its own width never counts twice. Null while the body isn't measured yet.
 */
export const threadRoomOf = (bodyWidth: number | null, beside: number): number | null => (bodyWidth === null ? null : Math.max(0, bodyWidth - beside));

// --- The overview ---------------------------------------------------------------------------------------------------

/** A job's card, where it started: it stands for every item about the job, which live in its thread. */
export interface JobCardRow {
  kind: 'job-card';
  key: string;
  job: string;
  /** Its messages: reports, your replies about it, the companion's answers about it, relays. */
  count: number;
  /** The latest report's first line, or null when none came yet (the card says what it does now). */
  latest: string | null;
  /** When its newest message came, or null for none yet. */
  lastAt: number | null;
  /**
   * When its newest message that the card itself shows came (a report, a reply, a relay): not the companion's own text
   * about the job, which only the echo and the thread show. A card in view counts as seen up to here, never further.
   */
  cardAt: number | null;
  /** Something came in that you haven't seen (`seen`). */
  fresh: boolean;
  /** A start that waits in the queue (at the focus limit), with the title it starts with: no session, no thread yet. */
  queued?: string;
}

/** One line at the bottom (board 15): something new in a job whose card you haven't seen since. */
export interface JobEchoRow {
  kind: 'job-echo';
  key: string;
  job: string;
  /** The newest message's first line. */
  line: string | null;
  at: number;
  /** How long ago, in ms, at `now`. */
  age: number;
}

/** An item that stays in the overview; `job` is set for one also posted from a job's thread (its small tag). */
export interface OverviewItemRow {
  kind: 'item';
  item: RenderItem;
  job: string | null;
}

export type OverviewRow = OverviewItemRow | JobCardRow | JobEchoRow;

/** An item that is a message (a report, a reply, an answer, a relay), not a tool run or the companion's thinking. */
function isMessage(item: RenderItem): boolean {
  if (item.kind === 'user') return !item.subagent;
  if (item.kind === 'text') return !item.subagent;
  return item.kind === 'companion-relay' || item.kind === 'command';
}

const firstLine = (text: string): string | null => text.split('\n').map((l) => l.trim()).find(Boolean) ?? null;

/** A report's first line: a session update's or a started session's message; null for anything else. */
export function reportLine(item: RenderItem): string | null {
  if (item.kind !== 'user' || item.subagent) return null;
  const update = parseSessionUpdate(item.text);
  if (update) return firstLine(update.lines.join('\n')) ?? `${update.title} ${update.end === 'finished' ? 'finished its turn' : update.end === 'failed' ? 'failed' : 'waits for you'}`;
  const message = parseAgentMessage(item.text);
  return message ? firstLine(message.text) : null;
}

/** A message's first line, for an echo: a report's, yours, the companion's or a relay's. */
function messageLine(item: RenderItem): string | null {
  const report = reportLine(item);
  if (report) return report;
  if (item.kind === 'user') return firstLine(parseCompanionReply(item.text)?.text ?? item.text);
  if (item.kind === 'text') return firstLine(item.text);
  if (item.kind === 'companion-relay') return firstLine(item.relay.text);
  return null;
}

/** A message from a job's thread that you chose to also post in the overview. */
const alsoPosted = (item: RenderItem): boolean => item.kind === 'user' && !item.subagent && parseCompanionReply(item.text)?.overview === true;

/**
 * The overview's rows (board 14): the items about no job, each job as one card right after the message that started
 * it (several cards stack under one message, in the order they started), and one echo per job whose newest message you
 * haven't seen (`seen`: the time of the newest item you saw, by job), at the time it came. A job's items leave the
 * overview for its thread, except a message you also posted here (it keeps a small job tag).
 *
 * `tags` is each item's job, by index (`jobOf` for render items), or the jobs of a run of steps that started several
 * (its start_session calls, folded into one run): such a run leaves the overview, as their cards stand for it.
 * `starts` is each job's starting message, by its key.
 */
export function overviewRows(items: readonly RenderItem[], tags: ReadonlyArray<string | readonly string[] | null>, starts: ReadonlyMap<string, string>, seen: Readonly<Record<string, number>>, now: number, queued: ReadonlyMap<string, string> = new Map()): OverviewRow[] {
  interface Stats {
    count: number;
    latest: string | null;
    lastAt: number | null;
    cardAt: number | null;
    line: string | null;
    first: number;
    /** Its newest message other than yours also posted in the overview (you see that there): what its echo and NEW go by. */
    newsAt: number | null;
    newsLine: string | null;
  }
  const stats = new Map<string, Stats>();
  items.forEach((item, i) => {
    const tag = tags[i];
    if (Array.isArray(tag)) {
      for (const job of tag) if (!stats.has(job)) stats.set(job, { count: 0, latest: null, lastAt: null, cardAt: null, line: null, first: i, newsAt: null, newsLine: null });
      return;
    }
    const job = tag as string | null;
    if (!job) return;
    const s = stats.get(job) ?? { count: 0, latest: null, lastAt: null, cardAt: null, line: null, first: i, newsAt: null, newsLine: null };
    stats.set(job, s);
    // The message that started it in the same turn (a reply that starts it, say) isn't news about it.
    if (!isMessage(item) || item.key === starts.get(job)) return;
    s.count++;
    const report = reportLine(item);
    if (report) s.latest = report;
    const at = itemAt(item);
    if (at !== null && (s.lastAt === null || at >= s.lastAt)) {
      s.lastAt = at;
      s.line = messageLine(item);
    }
    if (at !== null && !alsoPosted(item) && (s.newsAt === null || at >= s.newsAt)) {
      s.newsAt = at;
      s.newsLine = messageLine(item);
    }
    if (at !== null && item.kind !== 'text' && (s.cardAt === null || at > s.cardAt)) s.cardAt = at;
  });

  const card = (job: string): JobCardRow => {
    const s = stats.get(job)!;
    return { kind: 'job-card', key: `job-card:${job}`, job, count: s.count, latest: s.latest, lastAt: s.lastAt, cardAt: s.cardAt, fresh: s.newsAt !== null && s.newsAt > (seen[job] ?? 0), ...(queued.has(job) ? { queued: queued.get(job)! } : {}) };
  };

  // Each job's card goes after its starting message when the overview keeps it; else where its first item was.
  const keys = new Set(items.map((item) => item.key));
  const under = new Map<string, string[]>();
  const atIndex = new Map<number, string[]>();
  for (const [job, s] of [...stats].sort((a, b) => a[1].first - b[1].first)) {
    const start = starts.get(job);
    const startIndex = start && keys.has(start) ? items.findIndex((item) => item.key === start) : -1;
    if (startIndex >= 0 && !tags[startIndex]) under.set(start!, [...(under.get(start!) ?? []), job]);
    else atIndex.set(s.first, [...(atIndex.get(s.first) ?? []), job]);
  }

  const rows: OverviewRow[] = [];
  items.forEach((item, i) => {
    for (const job of atIndex.get(i) ?? []) rows.push(card(job));
    const tag = tags[i] ?? null;
    if (Array.isArray(tag)) return;
    const job = tag as string | null;
    if (!job) rows.push({ kind: 'item', item, job: null });
    else if (alsoPosted(item)) rows.push({ kind: 'item', item, job });
    for (const j of under.get(item.key) ?? []) rows.push(card(j));
  });

  // Echoes, newest last, each at the time its message came: after the last item that is not newer.
  const echoes = [...stats]
    .filter(([job, s]) => s.newsAt !== null && s.newsAt > (seen[job] ?? 0))
    .map(([job, s]): JobEchoRow => ({ kind: 'job-echo', key: `job-echo:${job}`, job, line: s.newsLine, at: s.newsAt!, age: Math.max(0, now - s.newsAt!) }))
    .sort((a, b) => a.at - b.at);
  for (const echo of echoes) {
    let at = rows.length;
    while (at > 0) {
      const row = rows[at - 1]!;
      const when = row.kind === 'item' ? itemAt(row.item) : row.kind === 'job-echo' ? row.at : null;
      if (when === null || when <= echo.at) break;
      at--;
    }
    rows.splice(at, 0, echo);
  }
  return rows;
}
