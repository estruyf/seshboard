import { startOfDay, type PanelStatus } from './companionPanel.ts';

/*
 * The job filter over a companion's chat where no panel lists its jobs (#424, board 13): the companion's page outside
 * its view, and the phone. Chips only for live jobs, and Jobs ▾ for every job, searched and grouped by state. Shared by
 * the app and the phone, so both sort and fold the same way. Plain TypeScript, no zod.
 */

/** A job: a session the companion started, as the row and Jobs ▾ show it. */
export interface JobItem {
  /** The session's id, as the chat's job tags have it. */
  id: string;
  title: string;
  /** The project's root (the app) or name (the phone): what its icon and line show. */
  project: string;
  status: PanelStatus | undefined;
  /** When something last happened in it. */
  at: number;
}

export type JobGroupId = 'needs-you' | 'running' | 'done-today' | 'earlier';

/** Where a job goes, by the panel's rules (`companionPanel`): what waits on you, what runs, then what finished. */
export function jobGroupOf(job: Pick<JobItem, 'status' | 'at'>, startOfToday: number): JobGroupId {
  if (job.status === 'needs-you' || job.status === 'unread' || job.status === 'error') return 'needs-you';
  if (job.status === 'running' || job.status === 'background') return 'running';
  return job.at >= startOfToday ? 'done-today' : 'earlier';
}

/** What waits longest first; the rest newest first, as in the panel. */
function sortGroup(id: JobGroupId, jobs: JobItem[]): JobItem[] {
  return jobs.sort((a, b) => (id === 'needs-you' ? a.at - b.at : b.at - a.at));
}

/** The live jobs, in the row's order: Needs you first, then Running. */
export function liveJobs(jobs: readonly JobItem[]): JobItem[] {
  const groups = { needs: [] as JobItem[], running: [] as JobItem[] };
  for (const job of jobs) {
    const group = jobGroupOf(job, 0);
    if (group === 'needs-you') groups.needs.push(job);
    else if (group === 'running') groups.running.push(job);
  }
  return [...sortGroup('needs-you', groups.needs), ...sortGroup('running', groups.running)];
}

export interface JobChipRow {
  /** The live jobs with a chip, in order. */
  chips: JobItem[];
  /** The job picked that has no chip of its own (a done one, or a live one folded away): a selected chip with ×. */
  picked: JobItem | null;
  /** How many live jobs folded into Jobs ▾ for want of room. */
  folded: number;
  /** Every job, the count on Jobs ▾. */
  total: number;
}

/**
 * The row over the chat: All, chips for the live jobs that fit (`fits` chip slots), and Jobs ▾. A picked job without a
 * chip takes one of the slots, as a selected chip with ×. Live jobs that don't fit fold into Jobs ▾.
 */
export function jobChips(jobs: readonly JobItem[], picked: string | null, fits: number): JobChipRow {
  const live = liveJobs(jobs);
  const slots = Math.max(0, Math.floor(fits));
  const onRow = live.slice(0, slots);
  const pickedJob = picked ? (jobs.find((j) => j.id === picked) ?? null) : null;
  if (!pickedJob || onRow.some((j) => j.id === picked)) return { chips: onRow, picked: null, folded: live.length - onRow.length, total: jobs.length };
  const chips = live.filter((j) => j.id !== picked).slice(0, Math.max(0, slots - 1));
  const liveLeft = live.filter((j) => j.id !== picked).length;
  return { chips, picked: pickedJob, folded: liveLeft - chips.length, total: jobs.length };
}

/** How many chips fit in `available` pixels, by their widths in order, with `gap` between them. */
export function fitChips(widths: readonly number[], available: number, gap: number): number {
  let used = 0;
  for (let i = 0; i < widths.length; i++) {
    used += widths[i]! + (i > 0 ? gap : 0);
    if (used > available + 0.5) return i;
  }
  return widths.length;
}

export interface JobGroup {
  id: JobGroupId;
  /** Its heading: "Needs you", "Running", "Done today", "Earlier". */
  label: string;
  /** Every job in it, in order. */
  jobs: JobItem[];
  /** How many show before "Show n more" (all of them: `jobs.length`). Earlier shows none until it is opened. */
  first: number;
  /** The line that opens what doesn't show: "Show 12 more", "This week · 23", or null when all show. */
  more: string | null;
}

/** How many of Done today show before "Show n more". */
export const DONE_TODAY_JOBS = 5;

const LABELS: Record<JobGroupId, string> = { 'needs-you': 'Needs you', running: 'Running', 'done-today': 'Done today', earlier: 'Earlier' };
const WEEK = 7 * 24 * 60 * 60_000;

/**
 * Jobs ▾'s groups: Needs you, Running, Done today (the first five, then "Show n more"), Earlier (folded to "This week ·
 * n", or "Earlier · n" when some are older). Empty groups are left out. A search (by title) shows every match, unfolded.
 */
export function jobGroups(jobs: readonly JobItem[], query: string, now = Date.now()): JobGroup[] {
  const needle = query.trim().toLowerCase();
  const day = startOfDay(now);
  const by = new Map<JobGroupId, JobItem[]>([
    ['needs-you', []],
    ['running', []],
    ['done-today', []],
    ['earlier', []],
  ]);
  for (const job of jobs) if (!needle || job.title.toLowerCase().includes(needle)) by.get(jobGroupOf(job, day))!.push(job);
  const groups: JobGroup[] = [];
  for (const [id, list] of by) {
    if (!list.length) continue;
    const sorted = sortGroup(id, list);
    let first = sorted.length;
    let more: string | null = null;
    if (!needle && id === 'done-today' && sorted.length > DONE_TODAY_JOBS) {
      first = DONE_TODAY_JOBS;
      more = `Show ${sorted.length - DONE_TODAY_JOBS} more`;
    } else if (!needle && id === 'earlier') {
      first = 0;
      more = `${sorted.every((j) => j.at >= now - WEEK) ? 'This week' : 'Earlier'} · ${sorted.length}`;
    }
    groups.push({ id, label: LABELS[id], jobs: sorted, first, more });
  }
  return groups;
}

/** The jobs Jobs ▾ shows, in order, with the groups in `opened` shown whole ("Show n more", "This week · n" opened). */
export function shownJobs(groups: readonly JobGroup[], opened: ReadonlySet<JobGroupId>): JobItem[] {
  return groups.flatMap((g) => (opened.has(g.id) ? g.jobs : g.jobs.slice(0, g.first)));
}

/** ↑ and ↓ through Jobs ▾'s rows (the headings are skipped): from none, ↓ is the first and ↑ the last; they stop at the ends. */
export function stepJob(ids: readonly string[], current: string | null, direction: 1 | -1): string | null {
  if (!ids.length) return null;
  const at = current === null ? -1 : ids.indexOf(current);
  if (at === -1) return direction === 1 ? ids[0]! : ids.at(-1)!;
  return ids[Math.min(ids.length - 1, Math.max(0, at + direction))]!;
}
