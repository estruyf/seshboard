/*
 * A value that changes often for a moment, such as what a session does now ("Running npm test…", then "Reading
 * file.ts…", each for a few ms): shown only once it holds. Pure, so tests import it; `useSteadyValue` is the hook.
 */

/** How long a new value must hold before it shows (ms). */
export const STEADY_MS = 1_500;

/**
 * What to show now: `shown` until `next` has held for `hold` ms since `nextSince`, then `next`. Null stands for "no
 * value" and shows at once, as does the first value after it, so a line appears and goes without delay.
 */
export function steadyPick<T>(shown: T | null, next: T | null, nextSince: number, now: number, hold = STEADY_MS): T | null {
  if (next === null || shown === null) return next;
  return now - nextSince >= hold ? next : shown;
}
