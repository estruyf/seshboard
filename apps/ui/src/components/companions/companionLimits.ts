import { SUGGESTED_LIMITS, tokenWords, type QuietHours, type WorkLimits } from '@seshboard/protocol/client';

/*
 * A companion's Limits row (Settings › Companions): each limit has a box, and an unticked box is no limit (null). The
 * row remembers the last value of each, so switching a limit off and on again brings it back; a limit never set starts
 * at the suggested one (`SUGGESTED_LIMITS`). Pure, so it is tested without a window.
 */

export type LimitKey = keyof WorkLimits;

/** The value each limit shows, and comes back with when it is switched on. */
export interface LimitValues {
  quiet: QuietHours;
  wakes: number;
  tokens: number;
}

/** What each limit shows: its value when it is on, else the one remembered from before, else the suggested one. */
export function limitValues(limits: WorkLimits, remembered: LimitValues | null = null): LimitValues {
  const base = remembered ?? SUGGESTED_LIMITS;
  return { quiet: limits.quiet ?? base.quiet, wakes: limits.wakes ?? base.wakes, tokens: limits.tokens ?? base.tokens };
}

/** The limits with one switched on (at its shown value) or off (no limit). */
export function switchLimit(limits: WorkLimits, key: LimitKey, on: boolean, values: LimitValues): WorkLimits {
  return { ...limits, [key]: on ? values[key] : null };
}

/** "used today: 3" or "used today: 22k", shown whether the limit is on or off. */
export function usedToday(key: 'wakes' | 'tokens', used: { wakes: number; tokens: number }): string {
  return `used today: ${key === 'wakes' ? used.wakes : tokenWords(used.tokens).replace(' tokens', '')}`;
}
