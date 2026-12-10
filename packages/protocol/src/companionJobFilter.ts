/*
 * The job filter over a companion's chat (#424), on the computer and the phone. The row never scrolls sideways: All,
 * chips for the live jobs (waiting for you, then working) that fit in two lines, a "+N" chip for the live jobs that
 * don't, and Jobs ▾, a searchable list of every job. A job picked there without a chip of its own (a done one, or a
 * live one past the cap) joins the row as a selected chip with ×. Pure and without zod, so both apps and their tests
 * use it.
 */

import { compareInGroup } from './companionJobOrder.ts';

/**
 * Where a job stands: waiting for you (a question, an approval, an error), finished and to review (not read yet, or read
 * with work still pending: a follow-up), working, or done.
 */
export type JobFilterState = 'needs-you' | 'review' | 'running' | 'done';

/** A job as the filter needs it: the session the companion started. */
export interface JobFilterItem {
  id: string;
  title: string;
  /** The project's name or folder, shown in the list and searched. */
  project: string;
  state: JobFilterState;
  /** When something last happened in it. */
  at: number;
  /** Read, but with work still pending (changes not committed or pushed, a next step): To review says Follow-up. */
  followUp?: boolean;
  /** When the companion started it: Working's order (`compareInGroup`), so a chip stays put while its job works. */
  startedAt: number;
  /** When it entered its state (`enteredGroup`): the order of Needs you, To review and Done. `at` when not given. */
  since?: number;
}

/** The most lines the chips take before the rest fold into "+N". */
export const JOB_FILTER_LINES = 2;

const LIVE_ORDER: Record<JobFilterState, number> = { 'needs-you': 0, review: 1, running: 2, done: 3 };

/**
 * Live ones before done ones, in the panel's group order (waiting for you, to review, then working), then each group's
 * own order (`compareInGroup`): never by the last activity, so the chips and the "+N" keep the same jobs while they work.
 */
const byStateThenOrder = (a: JobFilterItem, b: JobFilterItem) =>
  LIVE_ORDER[a.state] - LIVE_ORDER[b.state] || compareInGroup(a.state, { id: a.id, startedAt: a.startedAt, since: a.since ?? a.at }, { id: b.id, startedAt: b.startedAt, since: b.since ?? b.at });

/** The live jobs, as the row shows them: waiting for you first, then to review, then working, each in the panel's order. */
export function liveFilterJobs<J extends JobFilterItem>(jobs: readonly J[]): J[] {
  return jobs.filter((j) => j.state !== 'done').sort(byStateThenOrder);
}

/**
 * How many of the live chips fit, laid out as the row wraps them: All first, then the chips in order, then the picked
 * chip, then (when some don't fit) the "+N" chip, all within `lines` lines of `width`. Widths are the chips' own,
 * already capped by their max width.
 */
export function fitFilterChips(
  widths: readonly number[],
  layout: { width: number; gap: number; lines?: number; all: number; more: number; picked?: number },
): number {
  const lines = layout.lines ?? JOB_FILTER_LINES;
  const fitsIn = (items: readonly number[]) => {
    let line = 1;
    let used = 0;
    for (const w of items) {
      const width = Math.min(w, layout.width);
      if (used === 0) used = width;
      else if (used + layout.gap + width <= layout.width) used += layout.gap + width;
      else {
        line++;
        used = width;
      }
      if (line > lines) return false;
    }
    return true;
  };
  const tail = layout.picked ? [layout.picked] : [];
  if (fitsIn([layout.all, ...widths, ...tail])) return widths.length;
  for (let n = widths.length - 1; n > 0; n--) if (fitsIn([layout.all, ...widths.slice(0, n), ...tail, layout.more])) return n;
  return 0;
}

/** What the row shows. */
export interface JobFilterRow<J extends JobFilterItem> {
  /** The live chips that fit. */
  chips: J[];
  /** How many live jobs fold into "+N" (0: no such chip). */
  more: number;
  /** The picked job when it has no chip among `chips`: a selected chip with ×. */
  picked: J | null;
  /** Every job, for Jobs ▾'s count. */
  total: number;
}

/** The row for `fits` live chips (from `fitFilterChips`) and the job picked (null: All). */
export function jobFilterRow<J extends JobFilterItem>(jobs: readonly J[], picked: string | null, fits: number): JobFilterRow<J> {
  const live = liveFilterJobs(jobs);
  const chips = live.slice(0, Math.max(0, fits));
  const pickedJob = picked && !chips.some((j) => j.id === picked) ? (jobs.find((j) => j.id === picked) ?? null) : null;
  // A live job picked past the cap shows as the picked chip, so it isn't counted in "+N" too.
  const folded = live.length - chips.length - (pickedJob && pickedJob.state !== 'done' ? 1 : 0);
  return { chips, more: folded, picked: pickedJob, total: jobs.length };
}

/** A section of Jobs ▾. */
export interface JobListSection<J extends JobFilterItem> {
  id: 'live' | 'done';
  label: string;
  jobs: J[];
}

/** Whether every word of the query is in the job's title or project, ignoring case. */
export function jobMatches(job: Pick<JobFilterItem, 'title' | 'project'>, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = `${job.title} ${job.project}`.toLowerCase();
  return words.every((w) => text.includes(w));
}

/** Jobs ▾'s list: Live (waiting for you, to review, then working) and Done, each in the panel's order, only those matching `query`. */
export function jobListSections<J extends JobFilterItem>(jobs: readonly J[], query: string): JobListSection<J>[] {
  const found = jobs.filter((j) => jobMatches(j, query)).sort(byStateThenOrder);
  const live = found.filter((j) => j.state !== 'done');
  const done = found.filter((j) => j.state === 'done');
  return [
    { id: 'live' as const, label: 'Live', jobs: live },
    { id: 'done' as const, label: 'Done', jobs: done },
  ].filter((s) => s.jobs.length > 0);
}

/**
 * A key in Jobs ▾'s search: ↑ and ↓ move the highlight (wrapping), Home and End jump to the ends, Enter picks the
 * highlighted job. Null: the key isn't the list's, so the field keeps it.
 */
export function jobListKey(key: string, ids: readonly string[], current: string | null): { highlight: string } | { pick: string } | null {
  if (!ids.length) return null;
  const at = current ? ids.indexOf(current) : -1;
  if (key === 'Enter') return at >= 0 ? { pick: ids[at]! } : null;
  if (key === 'ArrowDown') return { highlight: ids[(at + 1) % ids.length]! };
  if (key === 'ArrowUp') return { highlight: ids[at <= 0 ? ids.length - 1 : at - 1]! };
  if (key === 'Home') return { highlight: ids[0]! };
  if (key === 'End') return { highlight: ids.at(-1)! };
  return null;
}

/** A job's state in words, for the list and the chips' tooltips. */
export const JOB_STATE_WORD: Record<JobFilterState, string> = { 'needs-you': 'Needs you', review: 'To review', running: 'Working', done: 'Done' };

/** The words for a session's status where they say more than its state (the computer says running, the phone working). */
const STATUS_WORD: Record<string, string> = { error: 'Failed', running: 'Working', working: 'Working', background: 'In background' };

/**
 * A job's status in words: Failed and In background say more than Needs you or Working. A finished job is To review
 * (unread, or read while it is open), or Follow-up once read with work still pending.
 */
export function jobStatusWord(job: Pick<JobFilterItem, 'state' | 'followUp'> & { status?: string | null }): string {
  if (job.state === 'review') return job.followUp && job.status !== 'unread' ? 'Follow-up' : JOB_STATE_WORD.review;
  return (job.status && STATUS_WORD[job.status]) || JOB_STATE_WORD[job.state];
}
