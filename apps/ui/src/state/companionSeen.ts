/*
 * What you have seen of a companion's jobs (#424, board 14): by job, the time of the newest item you saw in it. NEW on
 * a job's card, its echo at the bottom of the overview and the NEW dots in the job tray (board 17) all come from it. The engine
 * keeps it (`companion_seen`), so it is the same after a restart, in every window and on the phone. Pure, so tests
 * import it; `companionSeenStore.ts` applies it. Two kinds of keys are not jobs: `*` marks the first look done, and
 * `done:<job>` is when you closed a job with Done (`jobReview.ts`).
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
  /** When its newest message came; null for none yet. */
  lastAt: number | null;
}

/** The jobs with something you haven't seen, those that need you first, then the newest: the tray's NEW dots (`trayNews`). */
export function sinceYouLooked<J extends LookedJob>(jobs: readonly J[], seen: SeenMap): J[] {
  return jobs
    .filter((j) => j.lastAt !== null && j.lastAt > (seen[j.id] ?? 0))
    .sort((a, b) => Number(b.state === 'needs-you') - Number(a.state === 'needs-you') || Number(b.state === 'review') - Number(a.state === 'review') || Number(b.state === 'follow-up') - Number(a.state === 'follow-up') || b.lastAt! - a.lastAt!);
}

/**
 * The job tray's NEW dots (board 17): the jobs with something you haven't seen (`sinceYouLooked`), a dot on each card,
 * and the states that hold one, a dot on their button.
 */
export function trayNews<J extends LookedJob>(jobs: readonly J[], seen: SeenMap): { jobs: ReadonlySet<string>; states: ReadonlySet<J['state']> } {
  const fresh = sinceYouLooked(jobs, seen);
  return { jobs: new Set(fresh.map((j) => j.id)), states: new Set(fresh.map((j) => j.state)) };
}
