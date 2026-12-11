/*
 * The order of a companion's jobs (#424): the panel's groups, the job bar's chips and Jobs ▾, and the Activity's
 * Started list all use it, on the computer and the phone. A job never moves while it works; it moves only when it
 * changes group, and lands by a fixed key there:
 * - Needs you, To review and To follow up are queues: oldest first, by when the job entered the group (it asked, it
 *   finished, you read it with work still pending);
 * - Running: by when it started, newest first, like the sidebar's Working (`byWorkingSince`), never by its last output;
 * - Done today: newest finished first.
 * When a job entered its group is pinned the first time it is seen there (`enteredGroup`), so later activity doesn't
 * move it. Plain TypeScript, no zod.
 */

/** A job's group, as the panel and the job bar name it. */
export type JobGroup = 'needs-you' | 'review' | 'follow-up' | 'running' | 'done';

/** The groups in the panel's order: the chips follow it. */
export const JOB_GROUP_RANK: Record<JobGroup, number> = { 'needs-you': 0, review: 1, 'follow-up': 2, running: 3, done: 4 };

/** What the order reads of a job: its id (ties), when the companion started it, and when it entered its group. */
export interface JobStart {
  id: string;
  startedAt: number;
  /** When it entered its group (`enteredGroup`); its last activity when nothing pinned it. */
  since?: number;
}

const byId = (a: JobStart, b: JobStart) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Newest started first; the same start by id, so two jobs never swap. Running's order, and the Activity's. */
export function compareJobStart(a: JobStart, b: JobStart): number {
  return b.startedAt - a.startedAt || byId(a, b);
}

/** Two jobs of one group in that group's order (see the top of this file). */
export function compareInGroup(group: JobGroup, a: JobStart, b: JobStart): number {
  if (group === 'running') return compareJobStart(a, b);
  const sa = a.since ?? a.startedAt;
  const sb = b.since ?? b.startedAt;
  if (group === 'done') return sb - sa || byId(a, b);
  return sa - sb || byId(a, b);
}

/** `jobs` in the jobs' start order (`compareJobStart`), as a new array. `of` reads a job's id and start. */
export function inJobOrder<T>(jobs: readonly T[], of: (job: T) => JobStart): T[] {
  return [...jobs].sort((a, b) => compareJobStart(of(a), of(b)));
}

/** `jobs` of one group in its order (`compareInGroup`), as a new array. */
export function inGroupOrder<T>(group: JobGroup, jobs: readonly T[], of: (job: T) => JobStart): T[] {
  return [...jobs].sort((a, b) => compareInGroup(group, of(a), of(b)));
}

/** When each job entered its group, as `enteredGroup` pinned it. */
export type GroupEntries = Map<string, { group: JobGroup; since: number }>;

/**
 * When a job entered `group`: pinned in `entries` the first time it is seen there (at `at`, its last activity then), and
 * kept while it stays, whatever happens in it later. A move to another group pins it again.
 */
export function enteredGroup(entries: GroupEntries, id: string, group: JobGroup, at: number): number {
  const known = entries.get(id);
  if (known && known.group === group) return known.since;
  entries.set(id, { group, since: at });
  return at;
}
