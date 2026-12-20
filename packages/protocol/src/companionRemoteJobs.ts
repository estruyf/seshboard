import { matchQueuedStarts, queuedStartTitle } from './companionQueuedStart.ts';
import { parseAgentMessage } from './agentMessage.ts';
import { parseCompanionReply, writeCompanionReply, type CompanionReply, type ReplyTarget } from './companionReply.ts';
import { parseSessionUpdate } from './orchestrator.ts';
import { doneAtOf, readAtOf } from './companionFollowUp.ts';
import { jobHiccup } from './jobHiccup.ts';
import { liveLine, type LiveStep } from './liveLine.ts';
import { trayButtons, trayGroups } from './companionTray.ts';
import type { JobFilterItem, JobFilterState } from './companionJobFilter.ts';
import type { JobPr } from './jobPr.ts';
import type { RemoteBlock, RemoteCompanion, RemoteMessage, RemoteSession } from './remote.ts';

type ToolUse = Extract<RemoteBlock, { type: 'tool_use' }>;
type Thinking = Extract<RemoteBlock, { type: 'thinking' }>;

/**
 * The conversation as the phone draws it: your messages, Claude Code's own lines, Claude's text, and runs of tool calls in a row folded into
 * one line ("6 steps · edited 3 files, ran 2 commands"). Thinking between two calls belongs to their run. Pure, so the
 * grouping and the counting are easy to check.
 */
export type RemoteTranscriptItem =
  | { kind: 'message'; key: string; message: RemoteMessage }
  /** A line from Claude Code itself: a background task finishing, command output, an interrupt, a compaction. */
  | { kind: 'notice'; key: string; text: string }
  | { kind: 'text'; key: string; text: string }
  | { kind: 'thinking'; key: string; text: string }
  | { kind: 'image'; key: string }
  /** A visual Claude drew, where it made it: never folded into a run. */
  | { kind: 'visual'; key: string; call: ToolUse }
  /** `steps`: the calls and the thinking between them, in order. */
  | { kind: 'run'; key: string; steps: Array<ToolUse | Thinking> };

const textOf = (message: RemoteMessage) => message.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n');

/** The tool's own name, without the MCP server's prefix. */
const toolName = (name: string) => {
  const at = name.lastIndexOf('__');
  return at < 0 ? name : name.slice(at + 2);
};
const SESSION_TOOLS = new Set(['message_session', 'read_session', 'wait_for_session']);

/** The job a message that starts a turn is about: a session update's, a reply's, or a started session's message. */
function startJob(message: RemoteMessage, started: readonly string[]): string | null {
  const text = textOf(message);
  const update = parseSessionUpdate(text);
  if (update) return update.sessionId;
  const reply = parseCompanionReply(text);
  if (reply) return reply.to.job?.sessionId ?? null;
  const from = parseAgentMessage(text);
  return from && !from.computer && started.includes(from.sessionId) ? from.sessionId : null;
}

/** A session the companion started, as the phone gets it: its title and start time tie a queued start to it. */
export interface PhoneStartedSession {
  id: string;
  title: string;
  startedAt: number;
}

/**
 * The session each start_session step started, by the step's id: named in its result, or a queued one matched by its
 * title once it started (`sessions`). `queued`: the steps whose session still waits in the queue, with its title.
 */
export function phoneJobCalls(items: readonly RemoteTranscriptItem[], started: readonly string[], results: ReadonlyMap<string, { text: string; isError: boolean }>, sessions: readonly PhoneStartedSession[] = []): { begun: Map<string, string>; queued: Map<string, string> } {
  const begun = new Map<string, string>();
  const waiting: Array<{ id: string; title: string; at: null }> = [];
  for (const item of items) {
    if (item.kind !== 'run') continue;
    for (const step of item.steps) {
      if (step.type !== 'tool_use' || toolName(step.name) !== 'start_session') continue;
      const result = results.get(step.id);
      if (!result || result.isError) continue;
      const named = started.find((id) => result.text.includes(id)) ?? /\bas session ([^\s,]+?)[.,]?(?:\s|$)/.exec(result.text)?.[1] ?? null;
      if (named) begun.set(step.id, named);
      else {
        const title = queuedStartTitle(result.text);
        if (title !== null) waiting.push({ id: step.id, title, at: null });
      }
    }
  }
  const matched = waiting.length ? matchQueuedStarts(waiting, sessions.map((s) => ({ sessionId: s.id, title: s.title, startedAt: s.startedAt })), new Set(begun.values())) : [];
  const queued = new Map<string, string>();
  waiting.forEach((call, i) => (matched[i] ? begun.set(call.id, matched[i]!) : queued.set(call.id, call.title)));
  return { begun, queued };
}

/**
 * Each item's job by its key, by the computer's rules (`companionJobs.ts`): a session update, a reply about a job and a
 * started session's message have theirs; a start_session call the session it started (a queued one once it started,
 * by its title in `sessions`); a run of message_session, read_session or wait_for_session calls on one job that job;
 * the companion's text and runs in a turn that one of those began, unless the turn touches another job; a turn your
 * plain message began has none.
 */
export function phoneJobTags(items: readonly RemoteTranscriptItem[], started: readonly string[], results: ReadonlyMap<string, { text: string; isError: boolean }>, sessions: readonly PhoneStartedSession[] = []): Map<string, string> {
  const tags = new Map<string, string>();
  const begunBy = phoneJobCalls(items, started, results, sessions).begun;
  let i = 0;
  while (i < items.length) {
    let end = i + 1;
    while (end < items.length && items[end]!.kind !== 'message') end++;
    const head = items[i]!;
    const first = head.kind === 'message' ? startJob(head.message, started) : null;
    if (first) tags.set(head.key, first);
    const touched = new Set<string>(first ? [first] : []);
    for (let j = i; j < end; j++) {
      const item = items[j]!;
      if (item.kind !== 'run') continue;
      const runJobs = new Set<string>();
      for (const step of item.steps) {
        if (step.type !== 'tool_use') continue;
        const name = toolName(step.name);
        const begun = begunBy.get(step.id);
        if (begun) {
          touched.add(begun);
          if (!tags.has(item.key)) tags.set(item.key, begun);
        } else if (SESSION_TOOLS.has(name)) {
          const input = JSON.stringify(step.input ?? '');
          const other = started.find((id) => input.includes(id));
          if (other) (touched.add(other), runJobs.add(other));
        }
      }
      // A run that only acts on one job goes to its thread.
      if (!tags.has(item.key) && runJobs.size === 1) tags.set(item.key, [...runJobs][0]!);
    }
    if (first && touched.size === 1) for (let j = i + 1; j < end; j++) if ((items[j]!.kind === 'text' || items[j]!.kind === 'run' || items[j]!.kind === 'thinking') && !tags.has(items[j]!.key)) tags.set(items[j]!.key, first);
    i = end;
  }
  return tags;
}

/** Each job's starting message: the one that began the turn where the companion started it. */
export function phoneJobStarts(items: readonly RemoteTranscriptItem[], tags: ReadonlyMap<string, string>): Map<string, string> {
  const starts = new Map<string, string>();
  let turn: string | null = null;
  for (const item of items) {
    if (item.kind === 'message') turn = item.key;
    const tag = tags.get(item.key);
    // Only the run that started it: a later run that messages it is in its thread, not where it began.
    const starting = item.kind === 'run' && item.steps.some((step) => step.type === 'tool_use' && toolName(step.name) === 'start_session');
    if (starting && tag && turn && !starts.has(tag)) starts.set(tag, turn);
  }
  return starts;
}

/**
 * What replying to an item quotes, or null for one you can't reply to (a run of steps, a note, thinking, a session
 * update: you answer the session in its own chat, board 16).
 */
export function phoneReplyTarget(item: RemoteTranscriptItem, job: { sessionId: string; title: string } | null): { to: ReplyTarget } | null {
  if (item.kind === 'text') return { to: { key: item.key, who: 'companion', job, excerpt: item.text } };
  if (item.kind !== 'message') return null;
  const text = textOf(item.message);
  if (parseSessionUpdate(text)) return null;
  const from = parseAgentMessage(text);
  if (from) return { to: { key: item.key, who: 'companion', job, excerpt: from.text } };
  const reply = parseCompanionReply(text);
  return { to: { key: item.key, who: 'you', job, excerpt: reply ? reply.text : text } };
}

/** A reply being written on the phone: always to the companion (a job's own chat talks to the session, board 16). */
export interface PhoneReplyDraft {
  to: ReplyTarget;
  /** A reply about a whole job from its card: the job's lane, for the strip's square. */
  lane?: number;
}

/** A reply about a whole job, from its card's Reply in the overview: quotes nothing, tagged with the job, posted in the overview too. */
export function phoneJobReplyDraft(job: { sessionId: string; title: string }, lane: number): PhoneReplyDraft {
  return { to: { key: null, who: 'you', job, excerpt: '' }, lane };
}

/** A draft about a whole job (its card's Reply), not a reply to one message. */
export const isPhoneJobReply = (draft: PhoneReplyDraft): boolean => draft.to.key === null && draft.to.job !== null;

/** What sending it does: a prompt to the companion, with its quote. */
export function phoneReplySend(draft: PhoneReplyDraft, text: string): { kind: 'companion'; prompt: string } {
  if (isPhoneJobReply(draft)) return { kind: 'companion', prompt: phoneThreadMessage(text, draft.to.job!, true) };
  return { kind: 'companion', prompt: writeCompanionReply({ to: draft.to, text }) };
}

/** The companion's first text after each of your replies quotes it: by the answer's key, the reply's key and words. */
export function phoneAnswerQuotes(items: readonly RemoteTranscriptItem[]): Map<string, { replyKey: string; reply: CompanionReply }> {
  const out = new Map<string, { replyKey: string; reply: CompanionReply }>();
  let open: { replyKey: string; reply: CompanionReply } | null = null;
  for (const item of items) {
    if (item.kind === 'message') {
      const reply = parseCompanionReply(textOf(item.message));
      open = reply ? { replyKey: item.key, reply } : null;
    } else if (open && item.kind === 'text') {
      out.set(item.key, open);
      open = null;
    }
  }
  return out;
}

/** A job in the filter on the phone: what the shared filter needs, plus the session's status for its dot. */
export interface PhoneJob extends JobFilterItem {
  status: string;
  summary?: { lines: string[]; at: number };
  hiccup?: string;
  /** Its lane colour (`JOB_LANES`), the one the computer gave it. */
  lane: number;
  /** Its session's pull request, for the chip on its card (board 16); null when it has none. */
  pr: JobPr | null;
  /** The call it is in now, while it works: what its card's line says (`liveLine`). */
  step?: LiveStep;
  /** When its session was marked Done, as its computer says: what came before is no longer new. */
  doneAt?: number;
  /** Up to when you read its session (`Infinity` once it is finished and not unread): what came before is no longer new. */
  readAt?: number;
}

/**
 * Where a job stands for the filter: waiting for you (a question, an error), working, done (its session marked Done,
 * read or not, as its computer says: `doneAt`), to review (finished, unread), to follow up (read, with work still
 * pending, as its computer says: `followUp`), or done.
 */
export const phoneJobState = (status: string, followUp = false, done = false): JobFilterState =>
  status === 'needs-you' || status === 'error' ? 'needs-you' : status === 'working' || status === 'background' ? 'running' : done ? 'done' : status === 'unread' ? 'review' : followUp ? 'follow-up' : 'done';

/** A job whose session was marked Done, as its computer says (`startedSessions`' `doneAt`): it has left the list. */
export interface PhoneDoneJob {
  doneAt: number;
  title: string;
}

type PhoneJobSession = Pick<RemoteSession, 'id' | 'title' | 'projectName' | 'updatedAt' | 'step' | 'apiRetry' | 'usageLimit' | 'queueHold' | 'compacting' | 'waitLine'> & { status: string };

/**
 * Every job the companion started that the phone's list has (it names them), for the filter. `startedAt` is when each
 * started (`startedSessions`); an older computer doesn't say, and its jobs keep the list's order (newest last).
 * `pending`: the jobs with work still pending (`startedSessions`' `followUp`). `done`: the jobs whose session was marked
 * Done (`doneAt`): under Done, though a session in Done has left the list.
 */
export function phoneJobs(started: readonly string[], sessions: readonly PhoneJobSession[], lanes: ReadonlyMap<string, number> = new Map(), startedAt: ReadonlyMap<string, number> = new Map(), prs: ReadonlyMap<string, JobPr> = new Map(), pending: ReadonlySet<string> = new Set(), done: ReadonlyMap<string, PhoneDoneJob> = new Map()): PhoneJob[] {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  return started.flatMap((id, index) => {
    const s = byId.get(id);
    const closed = done.get(id);
    if (!s) return closed ? [{ id, title: closed.title, project: '', status: 'idle', state: 'done' as const, followUp: false, at: closed.doneAt, startedAt: startedAt.get(id) ?? index, lane: lanes.get(id) ?? 0, pr: prs.get(id) ?? null, doneAt: closed.doneAt }] : [];
    const state = phoneJobState(s.status, pending.has(id), closed !== undefined);
    const hiccup = jobHiccup(s, null);
    return [{ id: s.id, title: s.title, project: s.projectName, status: s.status, state, followUp: state === 'follow-up', at: state === 'done' && closed ? Math.max(s.updatedAt, closed.doneAt) : s.updatedAt, startedAt: startedAt.get(id) ?? index, lane: lanes.get(id) ?? 0, pr: prs.get(id) ?? null, ...(hiccup ? { hiccup } : {}), ...(s.step ? { step: s.step } : {}), ...(state === 'done' && closed ? { doneAt: closed.doneAt } : {}), ...(s.status === 'idle' || s.status === 'stopped' ? { readAt: Number.POSITIVE_INFINITY } : {}) }];
  });
}

/**
 * A companion's jobs on the phone (`phoneJobs`), with what its computer says of each in `startedSessions`: its lane, its
 * start, its pull request, its pending work and when its session was marked Done.
 */
export function companionPhoneJobs(companion: Pick<RemoteCompanion, 'started' | 'startedSessions'>, sessions: Parameters<typeof phoneJobs>[1]): PhoneJob[] {
  const known = companion.startedSessions ?? [];
  const lanes = new Map(known.flatMap((s) => (typeof s.lane === 'number' ? [[s.id, s.lane] as const] : [])));
  const startedAt = new Map(known.map((s) => [s.id, s.startedAt] as const));
  const prs = new Map(known.flatMap((s) => (s.pr ? [[s.id, s.pr] as const] : [])));
  const pending = new Set(known.flatMap((s) => (s.followUp ? [s.id] : [])));
  const done = new Map(known.flatMap((s) => (typeof s.doneAt === 'number' ? [[s.id, { doneAt: s.doneAt, title: s.title }] as const] : [])));
  const summaries = new Map(known.map((s) => [s.id, s.summary]));
  return phoneJobs(companion.started, sessions, lanes, startedAt, prs, pending, done).map((job) => {
    const summary = summaries.get(job.id);
    return summary ? { ...job, summary } : job;
  });
}

/** Where a job's page is among the jobs of its state (the tray's order), and the jobs either side; null with no others. */
export interface PhoneJobSteps {
  index: number;
  total: number;
  previous: string | null;
  next: string | null;
}

/**
 * Previous and next on a job's page (#424): the jobs in the same state as this one, in the tray's order (`trayGroups`;
 * Done's earlier ones after today's), only those the phone can open. No wrapping; null when it is the only one.
 */
export function phoneJobSteps(jobs: readonly PhoneJob[], job: string, dayStart: number, canOpen: (id: string) => boolean): PhoneJobSteps | null {
  const own = jobs.find((j) => j.id === job);
  if (!own) return null;
  const groups = trayGroups(jobs, [], dayStart);
  const inState = [...groups.cards[own.state].flatMap((card) => (card.kind === 'job' ? [card.job.id] : [])), ...(own.state === 'done' ? groups.earlier.map((j) => j.id) : [])];
  const ids = inState.filter((id) => id === job || canOpen(id));
  const at = ids.indexOf(job);
  if (at < 0 || ids.length < 2) return null;
  return { index: at + 1, total: ids.length, previous: at > 0 ? ids[at - 1]! : null, next: at + 1 < ids.length ? ids[at + 1]! : null };
}

/** Done (or Review later) on a job's page: the job to go on to, the next in its state, else the one before; null for none. */
export const phoneMoveOn = (steps: PhoneJobSteps | null): string | null => steps?.next ?? steps?.previous ?? null;

/** What a question's card says it is about: a job whose thread opens, or only its title (and computer) when it can't. */
export type QuestionJob = { kind: 'job'; job: PhoneJob } | { kind: 'title'; title: string; computer: string | null };

/**
 * The job a companion's question is about, on the phone: a chip that opens it when this computer's list has it, else its
 * title as the computer keeps it, with its computer's name for one on another computer (the phone can't open that one).
 */
export function questionJob(job: string | null, jobs: readonly PhoneJob[], started: ReadonlyArray<{ id: string; title: string; computer?: { name: string } | null | undefined }>): QuestionJob | null {
  if (!job) return null;
  const listed = jobs.find((j) => j.id === job);
  if (listed) return { kind: 'job', job: listed };
  const known = started.find((s) => s.id === job);
  return known ? { kind: 'title', title: known.title, computer: known.computer?.name ?? null } : null;
}

// --- The overview (#424, board 14) ----------------------------------------------------------------------------------

/** What the phone's overview reads of a row: when it came, whether it is a message, a report's first line, its first line. */
export interface PhoneRowFacts {
  at: number | null;
  message: boolean;
  report: string | null;
  line: string | null;
  /** A message from a job's thread you also posted in the overview. */
  alsoPosted: boolean;
  /** A reply you sent straight to a session (its text is in that session): it leaves the overview with its job's reports. */
  relay?: boolean;
}

/** A job's card in the phone's overview, as on the computer (`overviewRows`). */
export type PhoneOverviewRow<R> =
  /** `about`: the jobs it is about, for the job chips in its header (board 17). */
  | { kind: 'row'; row: R; job: string | null; about: readonly string[] }
  /** `newsAt`: its newest report, what NEW goes by (the companion's words and yours are no news). */
  | { kind: 'job-card'; key: string; job: string; count: number; latest: string | null; lastAt: number | null; newsAt: number | null; fresh: boolean };

/**
 * The phone's overview, by the computer's rules (boards 14 and 16): the rows about no job and one card per job after the
 * message that started it, marked fresh while its newest report is one you haven't seen (`seen`). Nothing comes in between:
 * the job tray shows a job's progress. The companion's words and yours stay, with a chip per job they are about in their
 * header (`aboutOf`); a job's reports and relays leave, for its card. `jobOf` gives a row's job; `starts` each job's starting message, by its key.
 */
export function phoneOverview<R extends { key: string }>(rows: readonly R[], jobOf: (row: R) => string | null, starts: ReadonlyMap<string, string>, facts: (row: R) => PhoneRowFacts, seen: Readonly<Record<string, number>>, aboutOf: (row: R, job: string | null) => readonly string[] = (_row, job) => (job ? [job] : [])): Array<PhoneOverviewRow<R>> {
  // `newsAt`: its newest report (the session's own news, which only its card shows).
  const stats = new Map<string, { count: number; latest: string | null; lastAt: number | null; first: number; newsAt: number | null }>();
  const tags = rows.map(jobOf);
  rows.forEach((row, i) => {
    const job = tags[i];
    if (!job) return;
    const s = stats.get(job) ?? { count: 0, latest: null, lastAt: null, first: i, newsAt: null };
    stats.set(job, s);
    const f = facts(row);
    if (!f.message || row.key === starts.get(job)) return;
    s.count++;
    if (f.report) s.latest = f.report;
    if (f.at !== null && (s.lastAt === null || f.at >= s.lastAt)) s.lastAt = f.at;
    if (f.at !== null && f.report !== null && (s.newsAt === null || f.at >= s.newsAt)) s.newsAt = f.at;
  });
  const card = (job: string): PhoneOverviewRow<R> => {
    const s = stats.get(job)!;
    return { kind: 'job-card', key: `job-card:${job}`, job, count: s.count, latest: s.latest, lastAt: s.lastAt, newsAt: s.newsAt, fresh: s.newsAt !== null && s.newsAt > (seen[job] ?? 0) };
  };
  const index = new Map(rows.map((row, i) => [row.key, i]));
  const under = new Map<string, string[]>();
  const at = new Map<number, string[]>();
  for (const [job, s] of [...stats].sort((a, b) => a[1].first - b[1].first)) {
    const start = starts.get(job);
    const i = start !== undefined ? index.get(start) : undefined;
    if (i !== undefined && !tags[i]) under.set(start!, [...(under.get(start!) ?? []), job]);
    else at.set(s.first, [...(at.get(s.first) ?? []), job]);
  }
  const out: Array<PhoneOverviewRow<R>> = [];
  rows.forEach((row, i) => {
    for (const job of at.get(i) ?? []) out.push(card(job));
    const job = tags[i] ?? null;
    const f = facts(row);
    if (!job) out.push({ kind: 'row', row, job: null, about: aboutOf(row, null) });
    else if (f.message && f.report === null && !f.relay) out.push({ kind: 'row', row, job, about: aboutOf(row, job) });
    for (const j of under.get(row.key) ?? []) out.push(card(j));
  });
  return out;
}

/**
 * Up to when a job counts as seen, as on the computer (`seenUpTo`): its thread opened, its end read, or its session marked
 * Done (here or on the computer), whichever came last.
 */
export const phoneSeenUpTo = (job: { id: string; doneAt?: number | undefined; readAt?: number | undefined }, seen: Readonly<Record<string, number>>): number =>
  Math.max(seen[job.id] ?? 0, readAtOf(seen, job.id) ?? 0, doneAtOf(seen, job.id) ?? 0, job.doneAt ?? 0, job.readAt ?? 0);

/** The seen map with each job seen up to `phoneSeenUpTo`: what the overview's cards go by, so they say NEW as the tray does. */
export function phoneSeenThrough(seen: Readonly<Record<string, number>>, jobs: ReadonlyArray<{ id: string; doneAt?: number | undefined; readAt?: number | undefined }>): Readonly<Record<string, number>> {
  let out: Record<string, number> | null = null;
  for (const job of jobs) {
    const at = phoneSeenUpTo(job, seen);
    if (at > (seen[job.id] ?? 0)) (out ??= { ...seen })[job.id] = at;
  }
  return out ?? seen;
}

/** The jobs with something unseen on the phone (the tray's NEW, `phoneTrayNews`): those that need you first, then in review, to follow up, then the newest. */
export function phoneSinceYouLooked<J extends { id: string; state: JobFilterState; doneAt?: number | undefined; readAt?: number | undefined }>(jobs: readonly J[], lastAt: ReadonlyMap<string, number | null>, seen: Readonly<Record<string, number>>): J[] {
  return jobs
    .filter((j) => (lastAt.get(j.id) ?? 0) > phoneSeenUpTo(j, seen))
    .sort((a, b) => Number(b.state === 'needs-you') - Number(a.state === 'needs-you') || Number(b.state === 'review') - Number(a.state === 'review') || Number(b.state === 'follow-up') - Number(a.state === 'follow-up') || (lastAt.get(b.id) ?? 0) - (lastAt.get(a.id) ?? 0));
}

/** A title short enough to be a common word ("Fix") is no sign of its job in the text. */
const MIN_TITLE = 4;

/**
 * The jobs a companion's message names (board 16), by their ids or titles, in the order of `jobs`: a message about
 * several stays in the overview with a chip for each in its header. As the computer's `jobsMentioned` reads text.
 */
export function phoneJobsMentioned(text: string, jobs: ReadonlyArray<{ id: string; title: string }>): string[] {
  return jobs.flatMap((job) => {
    if (text.includes(job.id)) return [job.id];
    const title = job.title.trim();
    if (title.length < MIN_TITLE) return [];
    const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'iu').test(text) ? [job.id] : [];
  });
}

/** Where a job's thread sends on the phone (board 16): the session, or the companion ("Ask Nova instead"). */
export type PhoneThreadTarget = 'session' | 'companion';

/**
 * What sending from a job's own chat does, by the switch: to the session as a relay (the companion reads it with its next
 * turn) when the computer takes one and nothing is attached, else as your plain prompt there; or to the companion's chat,
 * about this job.
 */
export function phoneThreadSend(target: PhoneThreadTarget, text: string, job: { sessionId: string; title: string }, canRelay: boolean, attached: boolean): { kind: 'relay'; text: string } | { kind: 'session'; text: string } | { kind: 'companion'; prompt: string } {
  if (target === 'companion') return { kind: 'companion', prompt: phoneThreadMessage(text, job, false) };
  return canRelay && !attached ? { kind: 'relay', text: text.trim() } : { kind: 'session', text };
}

/** The facts of a transcript item for the overview: messages are yours, the companion's text, session updates. */
export function phoneItemFacts(item: RemoteTranscriptItem, at: number | null): PhoneRowFacts {
  const first = (text: string) => text.split('\n').map((l) => l.trim()).find(Boolean) ?? null;
  if (item.kind === 'text') return { at, message: true, report: null, line: first(item.text), alsoPosted: false };
  if (item.kind !== 'message') return { at, message: false, report: null, line: null, alsoPosted: false };
  const text = textOf(item.message);
  const update = parseSessionUpdate(text);
  const from = update ? null : parseAgentMessage(text);
  const reply = parseCompanionReply(text);
  const report = update ? (first(update.lines.join('\n')) ?? update.title) : from ? first(from.text) : null;
  return { at, message: true, report, line: report ?? first(reply?.text ?? text), alsoPosted: reply?.overview === true };
}

// --- What you have seen (#424, board 14) ----------------------------------------------------------------------------

/** The seen map with `job` seen up to `at`, or null when it was seen up to then already (nothing to send). */
export function phoneSeenAfter(seen: Readonly<Record<string, number>>, job: string, at: number | null): Record<string, number> | null {
  if (at === null || (seen[job] ?? -1) >= at) return null;
  return { ...seen, [job]: at };
}

/**
 * The first look at a companion's overview (no seen map yet, on the computer or here): every job seen up to its
 * newest item, and `*` to mark the look done. Null when there is a map already.
 */
export function phoneBaselineSeen(seen: Readonly<Record<string, number>>, lastAt: ReadonlyMap<string, number | null>): Record<string, number> | null {
  if (Object.keys(seen).length > 0) return null;
  return { ...Object.fromEntries([...lastAt].map(([job, at]) => [job, at ?? 0])), '*': 0 };
}

/** What a message from a job's thread sends: about that job, quoting nothing; with `overview`, also shown there. */
export function phoneThreadMessage(text: string, job: { sessionId: string; title: string }, overview: boolean): string {
  if (text.trimStart().startsWith('/')) return text;
  return writeCompanionReply({ to: { key: null, who: 'you', job, excerpt: '' }, text, ...(overview ? { overview: true } : {}) });
}

/** A delay comes before the live step, and a companion's summary before the latest report. */
export function phoneCardLine(job: Pick<PhoneJob, 'status' | 'step' | 'summary' | 'hiccup'>, latest: string | null): string | null {
  return job.hiccup ?? (job.status === 'working' ? liveLine({ step: job.step ?? null }) : job.summary?.lines.join(' ') ?? latest);
}

/** The most of a starting message "Started by Nova from your message" shows, before "…". */
export const STARTED_EXCERPT_MAX = 80;

/**
 * Over a job's own chat (board 16): "Started by Nova from your message: “…”" (cut with "…"), or "Started by Nova"
 * when the computer knows no message (an older job, or one a report started).
 */
export function phoneStartedLine(name: string, from: { excerpt: string } | null | undefined): string {
  const line = from?.excerpt.trim() ?? '';
  if (!line) return `Started by ${name}`;
  const cut = line.length > STARTED_EXCERPT_MAX ? `${line.slice(0, STARTED_EXCERPT_MAX - 1).trimEnd()}…` : line;
  return `Started by ${name} from your message: “${cut}”`;
}

/** The phone's key of the message with this uuid (its items are keyed `<uuid>` or `<uuid>:<n>`), or null when not loaded. */
export function phoneKeyOf(items: ReadonlyArray<{ key: string }>, uuid: string): string | null {
  return items.find((i) => i.key === uuid || i.key.startsWith(`${uuid}:`))?.key ?? null;
}


/** A companion message's header on the phone (board 17): the jobs it is about, and whether it starts a run about them. */
export interface PhoneMessageHeader {
  jobs: readonly string[];
  /** The first of consecutive messages about the same jobs: it shows the name and the chips, the others nothing more. */
  first: boolean;
}

/**
 * The header of each of the companion's messages about jobs, by key, as the computer's `messageHeaders`: consecutive
 * messages about the same jobs share one; any other row between them starts a new run. `isCompanionText` says which
 * rows are the companion's own messages.
 */
export function phoneMessageHeaders<R extends { key: string }>(entries: ReadonlyArray<PhoneOverviewRow<R>>, isCompanionText: (row: R) => boolean): Map<string, PhoneMessageHeader> {
  const out = new Map<string, PhoneMessageHeader>();
  let run: readonly string[] | null = null;
  for (const entry of entries) {
    if (entry.kind !== 'row' || !isCompanionText(entry.row) || !entry.about.length) {
      run = null;
      continue;
    }
    const first = !run || run.length !== entry.about.length || run.some((job, i) => job !== entry.about[i]);
    out.set(entry.row.key, { jobs: entry.about, first });
    run = entry.about;
  }
  return out;
}

/** A header's chips on the phone: the first two jobs, and how many fold into "+n". */
export function phoneHeaderChips(jobs: readonly string[]): { shown: readonly string[]; more: number } {
  return { shown: jobs.slice(0, 2), more: Math.max(0, jobs.length - 2) };
}

/**
 * The job tray's NEW on the phone (board 17): the jobs with something unseen (`phoneSinceYouLooked`), NEW on their cards,
 * and their states, a dot on their buttons. It is where a job's progress shows: the overview has no row for it.
 */
export function phoneTrayNews<J extends { id: string; state: JobFilterState; doneAt?: number | undefined; readAt?: number | undefined }>(jobs: readonly J[], lastAt: ReadonlyMap<string, number | null>, seen: Readonly<Record<string, number>>): { jobs: ReadonlySet<string>; states: ReadonlySet<JobFilterState> } {
  const fresh = phoneSinceYouLooked(jobs, lastAt, seen);
  return { jobs: new Set(fresh.map((j) => j.id)), states: new Set(fresh.map((j) => j.state)) };
}

/**
 * The states the phone's tray row shows: only those with something in them, so it stays one short line (none: no row).
 * Jobs done before today open from the chat's `⋯` menu when Done has no button.
 */
export function phoneTrayStates(counts: Record<JobFilterState, number>): JobFilterState[] {
  return trayButtons(counts).filter((state) => counts[state] > 0);
}
