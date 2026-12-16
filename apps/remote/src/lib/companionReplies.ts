import { matchQueuedStarts, parseAgentMessage, parseCompanionReply, queuedStartTitle, parseSessionUpdate, writeCompanionReply, type CompanionReply, type RemoteMessage, type ReplyTarget } from '@seshboard/protocol/remote-client';
import { liveLine, type JobFilterItem, type JobFilterState, type JobPr, type LiveStep } from '@seshboard/protocol/remote-client';
import type { TranscriptItem } from './steps.ts';

/*
 * Replies in a companion's chat on the phone (#424, board 10), as on the computer: which job each item is about, what
 * a reply quotes and sends, the companion's answer to a reply, the job chips and their filter, and the swipe that
 * starts a reply. Pure, with tests.
 */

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
 * Each item's job by its key, by the computer's rules (`companionJobs.ts`): a session update, a reply about a job and a
 * started session's message have theirs; a start_session call the session it started (a queued one once it started,
 * by its title in `sessions`); a run of message_session, read_session or wait_for_session calls on one job that job;
 * the companion's text and runs in a turn that one of those began, unless the turn touches another job; a turn your
 * plain message began has none.
 */
export function phoneJobTags(items: readonly TranscriptItem[], started: readonly string[], results: ReadonlyMap<string, { text: string; isError: boolean }>, sessions: readonly PhoneStartedSession[] = []): Map<string, string> {
  const tags = new Map<string, string>();
  // The session each start_session step started, by its id: named in its result, or a queued one matched by title.
  const begunBy = new Map<string, string>();
  const queued: Array<{ id: string; title: string; at: null }> = [];
  for (const item of items) {
    if (item.kind !== 'run') continue;
    for (const step of item.steps) {
      if (step.type !== 'tool_use' || toolName(step.name) !== 'start_session') continue;
      const result = results.get(step.id);
      if (!result || result.isError) continue;
      const named = started.find((id) => result.text.includes(id)) ?? /\bas session ([^\s,]+?)[.,]?(?:\s|$)/.exec(result.text)?.[1] ?? null;
      if (named) begunBy.set(step.id, named);
      else {
        const title = queuedStartTitle(result.text);
        if (title !== null) queued.push({ id: step.id, title, at: null });
      }
    }
  }
  if (queued.length) {
    const matched = matchQueuedStarts(queued, sessions.map((s) => ({ sessionId: s.id, title: s.title, startedAt: s.startedAt })), new Set(begunBy.values()));
    queued.forEach((call, i) => matched[i] && begunBy.set(call.id, matched[i]!));
  }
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
export function phoneJobStarts(items: readonly TranscriptItem[], tags: ReadonlyMap<string, string>): Map<string, string> {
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
export function phoneReplyTarget(item: TranscriptItem, job: { sessionId: string; title: string } | null): { to: ReplyTarget } | null {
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
export function phoneAnswerQuotes(items: readonly TranscriptItem[]): Map<string, { replyKey: string; reply: CompanionReply }> {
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
  /** Its lane colour (`JOB_LANES`), the one the computer gave it. */
  lane: number;
  /** Its session's pull request, for the chip on its card (board 16); null when it has none. */
  pr: JobPr | null;
  /** The call it is in now, while it works: what its card's line says (`liveLine`). */
  step?: LiveStep;
}

/**
 * Where a job stands for the filter: waiting for you (a question, an error), to review (finished, unread), to follow up
 * (read, with work still pending, as its computer says: `followUp`), working, or done.
 */
export const phoneJobState = (status: string, followUp = false): JobFilterState =>
  status === 'needs-you' || status === 'error' ? 'needs-you' : status === 'unread' ? 'review' : status === 'working' || status === 'background' ? 'running' : followUp ? 'follow-up' : 'done';

/**
 * Every job the companion started that the phone's list has (it names them), for the filter. `startedAt` is when each
 * started (`startedSessions`); an older computer doesn't say, and its jobs keep the list's order (newest last).
 * `pending`: the jobs with work still pending (`startedSessions`' `followUp`).
 */
export function phoneJobs(started: readonly string[], sessions: ReadonlyArray<{ id: string; title: string; projectName: string; status: string; updatedAt: number; step?: LiveStep | undefined }>, lanes: ReadonlyMap<string, number> = new Map(), startedAt: ReadonlyMap<string, number> = new Map(), prs: ReadonlyMap<string, JobPr> = new Map(), pending: ReadonlySet<string> = new Set()): PhoneJob[] {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  return started.flatMap((id, index) => {
    const s = byId.get(id);
    return s ? [{ id: s.id, title: s.title, project: s.projectName, status: s.status, state: phoneJobState(s.status, pending.has(id)), followUp: phoneJobState(s.status, pending.has(id)) === 'follow-up', at: s.updatedAt, startedAt: startedAt.get(id) ?? index, lane: lanes.get(id) ?? 0, pr: prs.get(id) ?? null, ...(s.step ? { step: s.step } : {}) }] : [];
  });
}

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

/** A job's card or echo in the phone's overview, as on the computer (`overviewRows`). */
export type PhoneOverviewRow<R> =
  /** `about`: the jobs it is about, for the job chips in its header (board 17). */
  | { kind: 'row'; row: R; job: string | null; about: readonly string[] }
  | { kind: 'job-card'; key: string; job: string; count: number; latest: string | null; lastAt: number | null; fresh: boolean }
  | { kind: 'job-echo'; key: string; job: string; line: string | null; at: number };

/**
 * The phone's overview, by the computer's rules (boards 14 and 16): the rows about no job, one card per job after the
 * message that started it, and one echo per job whose newest report you haven't seen (`seen`), at the time it came. The
 * companion's words and yours stay, with a chip per job they are about in their header (`aboutOf`); a job's reports and relays
 * leave, for its card and echo. `jobOf` gives a row's job; `starts` each job's starting message, by its key.
 */
export function phoneOverview<R extends { key: string }>(rows: readonly R[], jobOf: (row: R) => string | null, starts: ReadonlyMap<string, string>, facts: (row: R) => PhoneRowFacts, seen: Readonly<Record<string, number>>, aboutOf: (row: R, job: string | null) => readonly string[] = (_row, job) => (job ? [job] : [])): Array<PhoneOverviewRow<R>> {
  // `newsAt`, `newsLine`: its newest report (the session's own news, which only its card and echo show).
  const stats = new Map<string, { count: number; latest: string | null; lastAt: number | null; line: string | null; first: number; newsAt: number | null; newsLine: string | null }>();
  const tags = rows.map(jobOf);
  rows.forEach((row, i) => {
    const job = tags[i];
    if (!job) return;
    const s = stats.get(job) ?? { count: 0, latest: null, lastAt: null, line: null, first: i, newsAt: null, newsLine: null };
    stats.set(job, s);
    const f = facts(row);
    if (!f.message || row.key === starts.get(job)) return;
    s.count++;
    if (f.report) s.latest = f.report;
    if (f.at !== null && (s.lastAt === null || f.at >= s.lastAt)) {
      s.lastAt = f.at;
      s.line = f.line;
    }
    if (f.at !== null && f.report !== null && (s.newsAt === null || f.at >= s.newsAt)) {
      s.newsAt = f.at;
      s.newsLine = f.line;
    }
  });
  const card = (job: string): PhoneOverviewRow<R> => {
    const s = stats.get(job)!;
    return { kind: 'job-card', key: `job-card:${job}`, job, count: s.count, latest: s.latest, lastAt: s.lastAt, fresh: s.newsAt !== null && s.newsAt > (seen[job] ?? 0) };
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
  const echoes = [...stats]
    .filter(([job, s]) => s.newsAt !== null && s.newsAt > (seen[job] ?? 0))
    .map(([job, s]): PhoneOverviewRow<R> => ({ kind: 'job-echo', key: `job-echo:${job}`, job, line: s.newsLine, at: s.newsAt! }))
    .sort((a, b) => (a as { at: number }).at - (b as { at: number }).at);
  for (const echo of echoes) {
    const when = (echo as { at: number }).at;
    let i = out.length;
    while (i > 0) {
      const prev = out[i - 1]!;
      const t = prev.kind === 'row' ? facts(prev.row).at : prev.kind === 'job-echo' ? prev.at : null;
      if (t === null || t <= when) break;
      i--;
    }
    out.splice(i, 0, echo);
  }
  return out;
}

/** The jobs with something unseen on the phone (the tray's NEW dots, `phoneTrayNews`): those that need you first, then in review, to follow up, then the newest. */
export function phoneSinceYouLooked<J extends { id: string; state: JobFilterState }>(jobs: readonly J[], lastAt: ReadonlyMap<string, number | null>, seen: Readonly<Record<string, number>>): J[] {
  return jobs
    .filter((j) => (lastAt.get(j.id) ?? 0) > (seen[j.id] ?? 0))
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
export function phoneItemFacts(item: TranscriptItem, at: number | null): PhoneRowFacts {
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

/** A chip's state dot, in the state colours. */
export const PHONE_CHIP_DOT: Record<string, string> = { 'needs-you': 'bg-warn', working: 'bg-accent-ink', background: 'bg-ok', unread: 'bg-unread', error: 'bg-error' };

/** How far right a finger goes before letting go starts a reply (and the most a message follows it). */
export const REPLY_SWIPE = 64;

/** A drag to the right, mostly sideways, far enough: letting go replies. */
export const swipeReplies = (dx: number, dy: number): boolean => dx >= REPLY_SWIPE && Math.abs(dy) < dx / 2;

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

/** A job card's line on the phone (board 16): while it works, what it does now (`liveLine`, as on the computer), else its latest report. */
export function phoneCardLine(job: Pick<PhoneJob, 'status' | 'step'>, latest: string | null): string | null {
  return job.status === 'working' ? liveLine({ step: job.step ?? null }) : latest;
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

/** The job tray's NEW dots on the phone (board 17): the jobs with something unseen (`phoneSinceYouLooked`), and their states. */
export function phoneTrayNews<J extends { id: string; state: JobFilterState }>(jobs: readonly J[], lastAt: ReadonlyMap<string, number | null>, seen: Readonly<Record<string, number>>): { jobs: ReadonlySet<string>; states: ReadonlySet<JobFilterState> } {
  const fresh = phoneSinceYouLooked(jobs, lastAt, seen);
  return { jobs: new Set(fresh.map((j) => j.id)), states: new Set(fresh.map((j) => j.state)) };
}
