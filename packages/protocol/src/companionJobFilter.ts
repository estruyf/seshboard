/*
 * A companion's jobs (#424) as both apps show them, on the computer and the phone: where each stands, its words, and the
 * search in the job tray's Earlier (board 17). Pure and without zod, so both apps and their tests use it.
 */

/**
 * Where a job stands: waiting for you (a question, an approval, an error), finished and to review (not read yet), read
 * with work still pending (to follow up), working, or done.
 */
export type JobFilterState = 'needs-you' | 'review' | 'follow-up' | 'running' | 'done';

/** A job as the filter needs it: the session the companion started. */
export interface JobFilterItem {
  id: string;
  title: string;
  /** The project's name or folder, shown in the list and searched. */
  project: string;
  state: JobFilterState;
  /** When something last happened in it. */
  at: number;
  /** Read, but with work still pending (changes not committed or pushed, a next step): its state is `follow-up`. */
  followUp?: boolean;
  /** When the companion started it: Working's order (`compareInGroup`), so a chip stays put while its job works. */
  startedAt: number;
  /** When it entered its state (`enteredGroup`): the order of Needs you, To review, To follow up and Done. `at` when not given. */
  since?: number;
}

/** Whether every word of the query is in the job's title or project, ignoring case. */
export function jobMatches(job: Pick<JobFilterItem, 'title' | 'project'>, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = `${job.title} ${job.project}`.toLowerCase();
  return words.every((w) => text.includes(w));
}

/** A job's state in words, for its card and its thread's header. */
export const JOB_STATE_WORD: Record<JobFilterState, string> = { 'needs-you': 'Needs you', review: 'To review', 'follow-up': 'Follow up', running: 'Working', done: 'Done' };

/** The words for a session's status where they say more than its state (the computer says running, the phone working). */
const STATUS_WORD: Record<string, string> = { error: 'Failed', running: 'Working', working: 'Working', background: 'In background' };

/**
 * A job's status in words: Failed and In background say more than Needs you or Working. A finished job is To review
 * (unread, or read while it is open), or Follow up once read with work still pending.
 */
export function jobStatusWord(job: Pick<JobFilterItem, 'state'> & { status?: string | null }): string {
  if (job.state === 'review' || job.state === 'follow-up') return JOB_STATE_WORD[job.state];
  return (job.status && STATUS_WORD[job.status]) || JOB_STATE_WORD[job.state];
}
