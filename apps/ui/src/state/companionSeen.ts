import { doneAtOf, readAtOf } from '@seshboard/protocol/client';

/*
 * What you have seen of a companion's jobs (#424, board 14): by job, the time of the newest item you saw in it. NEW on
 * a job's card and the NEW dots in the job tray (board 17) both come from it. The engine
 * keeps it (`companion_seen`), so it is the same after a restart, in every window and on the phone. Pure, so tests
 * import it; `companionSeenStore.ts` applies it. Three kinds of keys are not jobs: `*` marks the first look done,
 * `read:<job>` is when you last read it, and `done:<job>` when you closed a job with Done (`jobReview.ts`).
 */

export type SeenMap = Readonly<Record<string, number>>;

/** How long a card must stay at least half in view, in the focused window, before it counts as seen: its glow. */
export const SEEN_DWELL_MS = 2_000;

/** The map with `job` seen up to `at` (never back in time). Unchanged when it was seen up to then already. */
export function markSeen(seen: SeenMap, job: string, at: number): SeenMap {
  if ((seen[job] ?? 0) >= at) return seen;
  return { ...seen, [job]: at };
}

/** Where a job's card is: how much of it is in view (0 to 1), and since when it has been half in view (null: it isn't). */
export interface CardView {
  job: string;
  ratio: number;
  halfSince: number | null;
}

/** Since when a card has been at least half in view, and the newest message it showed then (`JobCardRow.cardAt`). */
export interface HalfView {
  since: number;
  at: number | null;
}

/**
 * A card's half-in-view wait after a look: none while it isn't half in view; a new one when it comes into view or a new
 * message lands on it while it is, so what came in gets its own `SEEN_DWELL_MS` and never counts as seen at once.
 */
export function trackHalf(prev: HalfView | undefined, half: boolean, at: number | null, now: number): HalfView | undefined {
  if (!half) return undefined;
  if (!prev || prev.at !== at) return { since: now, at };
  return prev;
}

/**
 * The jobs that count as seen now: the one whose thread is open, and those whose card has been at least half in view
 * for `SEEN_DWELL_MS` while the window is focused. A job whose card glows still shows NEW until then.
 */
export function seenNow(view: { openThread: string | null; cards: readonly CardView[]; focused: boolean; now: number }): string[] {
  const jobs = view.openThread ? [view.openThread] : [];
  if (!view.focused) return jobs;
  for (const card of view.cards) {
    if (card.job === view.openThread || card.ratio < 0.5 || card.halfSince === null) continue;
    if (view.now - card.halfSince >= SEEN_DWELL_MS) jobs.push(card.job);
  }
  return jobs;
}

/** The map after marking `jobs` seen up to their newest item (`lastAt`); the same map when nothing changes. */
export function applySeen(seen: SeenMap, jobs: readonly string[], lastAt: ReadonlyMap<string, number | null>): SeenMap {
  let next = seen;
  for (const job of jobs) {
    const at = lastAt.get(job);
    if (at !== null && at !== undefined) next = markSeen(next, job, at);
  }
  return next;
}

/**
 * The map for a companion you have never looked at with this feature: every job seen up to its newest item, so an old
 * chat doesn't open with every job new.
 */
export function baselineSeen(lastAt: ReadonlyMap<string, number | null>): SeenMap {
  const out: Record<string, number> = {};
  for (const [job, at] of lastAt) out[job] = at ?? 0;
  return out;
}

/** A job as the tray's NEW dots need it. */
export interface LookedJob {
  id: string;
  /** Waiting for you, to review, to follow up, working, or done (`jobStateOf`). */
  state: 'needs-you' | 'review' | 'follow-up' | 'running' | 'done';
  /** When its newest news came (a report from its session, `JobCardRow.newsAt`); null for none yet. */
  lastAt: number | null;
  /** When its session was marked Done (`markedDoneAt`), or null: what came before is no news any more. */
  doneAt?: number | null;
  /** Up to when you read its session anywhere (`readThrough`), or null: what came before is no news any more. */
  readAt?: number | null;
}

/**
 * Up to when a job counts as seen: you saw it (its thread open, its card in view), read its session anywhere, or closed
 * it with Done. Its NEW in the tray lasts until one of these.
 */
export const seenUpTo = (job: Pick<LookedJob, 'id' | 'doneAt' | 'readAt'>, seen: SeenMap): number =>
  Math.max(seen[job.id] ?? 0, readAtOf(seen, job.id) ?? 0, doneAtOf(seen, job.id) ?? 0, job.doneAt ?? 0, job.readAt ?? 0);

/** The seen map with each job seen up to `seenUpTo`: what the overview's cards go by, so they say NEW as the tray does. */
export function seenThrough(seen: SeenMap, jobs: Iterable<Pick<LookedJob, 'id' | 'doneAt' | 'readAt'>>): SeenMap {
  let out: Record<string, number> | null = null;
  for (const job of jobs) {
    const at = seenUpTo(job, seen);
    if (at > (seen[job.id] ?? 0)) (out ??= { ...seen })[job.id] = at;
  }
  return out ?? seen;
}

/** The jobs with something you haven't seen, those that need you first, then the newest: the tray's NEW dots (`trayNews`). */
export function sinceYouLooked<J extends LookedJob>(jobs: readonly J[], seen: SeenMap): J[] {
  return jobs
    .filter((j) => j.lastAt !== null && j.lastAt > seenUpTo(j, seen))
    .sort((a, b) => Number(b.state === 'needs-you') - Number(a.state === 'needs-you') || Number(b.state === 'review') - Number(a.state === 'review') || Number(b.state === 'follow-up') - Number(a.state === 'follow-up') || b.lastAt! - a.lastAt!);
}

/**
 * The job tray's NEW (board 17): the jobs with something you haven't seen (`sinceYouLooked`), NEW on each card, and the
 * states that hold one, a dot on their button. It is where a job's progress shows: the overview has no row for it.
 */
export function trayNews<J extends LookedJob>(jobs: readonly J[], seen: SeenMap): { jobs: ReadonlySet<string>; states: ReadonlySet<J['state']> } {
  const fresh = sinceYouLooked(jobs, seen);
  return { jobs: new Set(fresh.map((j) => j.id)), states: new Set(fresh.map((j) => j.state)) };
}
