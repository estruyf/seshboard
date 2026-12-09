/*
 * A companion's chat read like a messaging app (#424, board 11): its messages on the left under its head, yours on the
 * right, session updates as compact cards under its column, its tool calls folded to one line, and a separator per day.
 * Shared by the app's chat and the phone's, each with its own items. Plain TypeScript, no zod.
 */

/**
 * Where an item sits: the companion's column (its messages, its tool calls, its question cards), yours on the right
 * (your messages and replies, a reply sent straight to a session), an update card under its column (a session update,
 * a message from a session), or across the middle (a notice).
 */
export type ChatSide = 'companion' | 'you' | 'update' | 'center';

export interface ChatPlace {
  side: ChatSide;
  /** The first item of a run of the companion's: it carries its head, its name, the job tag and the time. */
  head: boolean;
  /** A day separator above it ("Today", "Yesterday", a date), on the first item of each day. */
  day: string | null;
  /** On a head: when the run started. */
  at: number | null;
  /** On a head: the indexes of its run's items (for the job its run is about). */
  run: number[] | null;
}

const startOfLocalDay = (at: number) => {
  const day = new Date(at);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
};

/** A day separator's words: "Today", "Yesterday", or the date ("Monday 7 December", with the year when it isn't this one). */
export function chatDayLabel(at: number, now: number): string {
  const day = startOfLocalDay(at);
  const today = startOfLocalDay(now);
  if (day === today) return 'Today';
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (day === yesterday.getTime()) return 'Yesterday';
  const date = new Date(at);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString(undefined, sameYear ? { weekday: 'long', day: 'numeric', month: 'long' } : { day: 'numeric', month: 'long', year: 'numeric' });
}

/**
 * Every item's place in the chat, by index, from its side and when it happened (null: not known, the day before it
 * holds). A run of the companion's items ends at one of yours, an update, a notice or a new day; its first item has the
 * head.
 */
export function chatPlaces(entries: ReadonlyArray<{ side: ChatSide; at: number | null }>, now: number): ChatPlace[] {
  const places: ChatPlace[] = [];
  let lastDay: number | null = null;
  let run: number[] = [];
  const close = () => {
    if (!run.length) return;
    const head = places[run[0]!]!;
    head.head = true;
    head.at = run.map((i) => entries[i]!.at).find((at) => at !== null) ?? null;
    head.run = run;
    run = [];
  };
  entries.forEach(({ side, at }, index) => {
    const day = at === null ? lastDay : startOfLocalDay(at);
    const newDay = day !== null && day !== lastDay;
    if (newDay) close();
    lastDay = day;
    places.push({ side, head: false, day: newDay ? chatDayLabel(at!, now) : null, at: null, run: null });
    if (side === 'companion') run.push(index);
    else close();
  });
  close();
  return places;
}

/** A tool's own name, without its MCP server's prefix (`mcp__seshboard__start_session`). */
const toolName = (name: string) => {
  const at = name.lastIndexOf('__');
  return at < 0 ? name : name.slice(at + 2);
};

const sessions = (verb: string) => (n: number) => `${verb} ${n === 1 ? 'a session' : `${n} sessions`}`;

/** What each tool did, in words, by how many times it ran. Tools not here make the plain "Used n tools". */
const PHRASES: Record<string, (n: number) => string> = {
  list_computers: () => 'checked the computers',
  start_session: sessions('started'),
  start_later: sessions('planned'),
  message_session: sessions('messaged'),
  read_session: sessions('read'),
  wait_for_session: sessions('waited for'),
  find_sessions: () => 'looked through the sessions',
  hand_off: () => 'handed off',
  usage: () => 'checked the usage',
  notify_me: () => 'sent you a notification',
  read_notes: () => 'read its notes',
  write_notes: () => 'wrote in its notes',
  find_notes: () => 'searched its notes',
  suggest: () => 'made a suggestion',
  repo_info: () => 'checked the repository',
  Read: () => 'read files',
  Grep: () => 'searched files',
  Glob: () => 'searched files',
  Bash: (n) => (n === 1 ? 'ran a command' : `ran ${n} commands`),
  Edit: () => 'changed files',
  MultiEdit: () => 'changed files',
  Write: () => 'changed files',
  WebSearch: () => 'searched the web',
  WebFetch: () => 'read a web page',
  TodoWrite: () => 'updated its tasks',
};

/**
 * The folded line of a turn's tool calls: what they did, from their names ("Checked the computers, started a
 * session"), or "Used 3 tools" when one isn't known or they did more than two things.
 */
export function toolSummary(names: readonly string[]): string {
  const plain = `Used ${names.length} ${names.length === 1 ? 'tool' : 'tools'}`;
  if (!names.length) return plain;
  const counts = new Map<string, number>();
  for (const name of names.map(toolName)) counts.set(name, (counts.get(name) ?? 0) + 1);
  if ([...counts.keys()].some((name) => !PHRASES[name])) return plain;
  const phrases = [...new Set([...counts].map(([name, n]) => PHRASES[name]!(n)))];
  if (phrases.length > 2) return plain;
  const text = phrases.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
