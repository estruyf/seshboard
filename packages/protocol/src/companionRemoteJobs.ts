import { writeCompanionReply } from './companionReply.ts';
import { jobHiccup } from './jobHiccup.ts';
import { liveLine, type LiveStep } from './liveLine.ts';
import { compareJobStart } from './companionJobOrder.ts';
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
  | { kind: 'notice'; key: string; text: string; /** A compaction's summary, behind its line. */ summary?: string }
  | { kind: 'text'; key: string; text: string }
  | { kind: 'thinking'; key: string; text: string }
  | { kind: 'image'; key: string }
  /** A visual Claude drew, where it made it: never folded into a run. */
  | { kind: 'visual'; key: string; call: ToolUse }
  /** `steps`: the calls and the thinking between them, in order. */
  | { kind: 'run'; key: string; steps: Array<ToolUse | Thinking> };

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

/** Where a job's page is among the jobs of its state (`phoneJobSteps`' order), and the jobs either side; null with no others. */
export interface PhoneJobSteps {
  index: number;
  total: number;
  previous: string | null;
  next: string | null;
}

/**
 * Previous and next on a job's page (#424): the jobs in the same state as this one, only those the phone can open. Needs
 * you: the longest waiting first. Working: newest started first, so a job never moves while it works. The rest: newest
 * first. No wrapping; null when it is the only one.
 */
export function phoneJobSteps(jobs: readonly PhoneJob[], job: string, canOpen: (id: string) => boolean): PhoneJobSteps | null {
  const own = jobs.find((j) => j.id === job);
  if (!own) return null;
  const sinceOf = (j: PhoneJob) => j.since ?? j.at;
  const order = (a: PhoneJob, b: PhoneJob) =>
    own.state === 'running' ? compareJobStart(a, b) : (own.state === 'needs-you' ? sinceOf(a) - sinceOf(b) : sinceOf(b) - sinceOf(a)) || (a.id < b.id ? -1 : 1);
  const ids = jobs.filter((j) => j.state === own.state && (j.id === job || canOpen(j.id))).sort(order).map((j) => j.id);
  const at = ids.indexOf(job);
  if (at < 0 || ids.length < 2) return null;
  return { index: at + 1, total: ids.length, previous: at > 0 ? ids[at - 1]! : null, next: at + 1 < ids.length ? ids[at + 1]! : null };
}

/** Done (or Review later) on a job's page: the job to go on to, the next in its state, else the one before; null for none. */
export const phoneMoveOn = (steps: PhoneJobSteps | null): string | null => steps?.next ?? steps?.previous ?? null;

/** Where a job's thread sends on the phone (board 16): the session, or the companion ("Ask Nova instead"). */
export type PhoneThreadTarget = 'session' | 'companion';

/**
 * What sending from a job's own chat does, by the switch: to the session as a relay (the companion reads it with its next
 * turn) when the computer takes one and nothing is attached, else as your plain prompt there; or to the companion's chat,
 * about this job.
 */
export function phoneThreadSend(target: PhoneThreadTarget, text: string, job: { sessionId: string; title: string }, canRelay: boolean, attached: boolean): { kind: 'relay'; text: string } | { kind: 'session'; text: string } | { kind: 'companion'; prompt: string } {
  if (target === 'companion') return { kind: 'companion', prompt: phoneThreadMessage(text, job) };
  return canRelay && !attached ? { kind: 'relay', text: text.trim() } : { kind: 'session', text };
}

/** What a message to the companion from a job's own chat sends: about that job, quoting nothing. */
export function phoneThreadMessage(text: string, job: { sessionId: string; title: string }): string {
  if (text.trimStart().startsWith('/')) return text;
  return writeCompanionReply({ to: { key: null, who: 'you', job, excerpt: '' }, text });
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
