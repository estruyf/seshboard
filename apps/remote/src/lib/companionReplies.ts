import { matchQueuedStarts, parseAgentMessage, parseCompanionReply, queuedStartTitle, parseSessionUpdate, writeCompanionReply, type CompanionReply, type RemoteMessage, type ReplyTarget } from '@seshboard/protocol/remote-client';
import type { JobFilterItem, JobFilterState } from '@seshboard/protocol/remote-client';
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

const UPDATE_WORDS = { finished: 'finished its turn', failed: 'failed', waiting: 'waits for you' } as const;

/** What replying to an item quotes, or null for one you can't reply to (a run of steps, a note, thinking). */
export function phoneReplyTarget(item: TranscriptItem, job: { sessionId: string; title: string } | null): { to: ReplyTarget; update: boolean } | null {
  if (item.kind === 'text') return { to: { key: item.key, who: 'companion', job, excerpt: item.text }, update: false };
  if (item.kind !== 'message') return null;
  const text = textOf(item.message);
  const update = parseSessionUpdate(text);
  if (update) return { to: { key: item.key, who: 'companion', job: job ?? { sessionId: update.sessionId, title: update.title }, excerpt: `${update.title} ${UPDATE_WORDS[update.end]}. ${update.lines.join(' ')}` }, update: true };
  const from = parseAgentMessage(text);
  if (from) return { to: { key: item.key, who: 'companion', job, excerpt: from.text }, update: false };
  const reply = parseCompanionReply(text);
  return { to: { key: item.key, who: 'you', job, excerpt: reply ? reply.text : text }, update: false };
}

/** A reply being written on the phone. */
export interface PhoneReplyDraft {
  to: ReplyTarget;
  update: boolean;
  route: 'companion' | 'session';
  /** A reply about a whole job from its card: the job's lane, for the strip's square. */
  lane?: number;
}

/** A reply about a whole job, from its card's Reply in the overview: quotes nothing, tagged with the job, posted in the overview too. */
export function phoneJobReplyDraft(job: { sessionId: string; title: string }, lane: number): PhoneReplyDraft {
  return { to: { key: null, who: 'you', job, excerpt: '' }, update: false, route: 'companion', lane };
}

/** A draft about a whole job (its card's Reply), not a reply to one message. */
export const isPhoneJobReply = (draft: PhoneReplyDraft): boolean => draft.to.key === null && draft.to.job !== null;

/** What sending it does: a prompt to the companion with its quote, or your words straight to the session. */
export function phoneReplySend(draft: PhoneReplyDraft, text: string): { kind: 'companion'; prompt: string } | { kind: 'session'; sessionId: string; text: string; quote: { key: string; excerpt: string } } {
  if (isPhoneJobReply(draft)) return { kind: 'companion', prompt: phoneThreadMessage(text, draft.to.job!, true) };
  if (draft.route === 'session' && draft.update && draft.to.job && draft.to.key !== null) return { kind: 'session', sessionId: draft.to.job.sessionId, text: text.trim(), quote: { key: draft.to.key, excerpt: draft.to.excerpt } };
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
}

/** Where a job stands for the filter: waiting for you (a question, an error, an answer unread), working, or done. */
export const phoneJobState = (status: string): JobFilterState => (status === 'needs-you' || status === 'error' ? 'needs-you' : status === 'unread' ? 'review' : status === 'working' || status === 'background' ? 'running' : 'done');

/**
 * Every job the companion started that the phone's list has (it names them), for the filter. `startedAt` is when each
 * started (`startedSessions`); an older computer doesn't say, and its jobs keep the list's order (newest last).
 */
export function phoneJobs(started: readonly string[], sessions: ReadonlyArray<{ id: string; title: string; projectName: string; status: string; updatedAt: number }>, lanes: ReadonlyMap<string, number> = new Map(), startedAt: ReadonlyMap<string, number> = new Map()): PhoneJob[] {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  return started.flatMap((id, index) => {
    const s = byId.get(id);
    return s ? [{ id: s.id, title: s.title, project: s.projectName, status: s.status, state: phoneJobState(s.status), at: s.updatedAt, startedAt: startedAt.get(id) ?? index, lane: lanes.get(id) ?? 0 }] : [];
  });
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
  /** `about`: the jobs it is about, for its About chips (board 16). */
  | { kind: 'row'; row: R; job: string | null; about: readonly string[] }
  | { kind: 'job-card'; key: string; job: string; count: number; latest: string | null; lastAt: number | null; fresh: boolean }
  | { kind: 'job-echo'; key: string; job: string; line: string | null; at: number };

/**
 * The phone's overview, by the computer's rules (boards 14 and 16): the rows about no job, one card per job after the
 * message that started it, and one echo per job whose newest report you haven't seen (`seen`), at the time it came. The
 * companion's words and yours stay, with an About chip per job they are about (`aboutOf`); a job's reports and relays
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

/** "Since you looked" on the phone: the jobs with something unseen, those that need you first, then in review, then the newest. */
export function phoneSinceYouLooked<J extends { id: string; state: JobFilterState }>(jobs: readonly J[], lastAt: ReadonlyMap<string, number | null>, seen: Readonly<Record<string, number>>): J[] {
  return jobs
    .filter((j) => (lastAt.get(j.id) ?? 0) > (seen[j.id] ?? 0))
    .sort((a, b) => Number(b.state === 'needs-you') - Number(a.state === 'needs-you') || Number(b.state === 'review') - Number(a.state === 'review') || (lastAt.get(b.id) ?? 0) - (lastAt.get(a.id) ?? 0));
}

/** A title short enough to be a common word ("Fix") is no sign of its job in the text. */
const MIN_TITLE = 4;

/**
 * The jobs a companion's message names (board 16), by their ids or titles, in the order of `jobs`: a message about
 * several stays in the overview with an About chip for each. As the computer's `jobsMentioned` reads text.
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
