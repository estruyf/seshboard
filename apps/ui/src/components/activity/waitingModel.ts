import { ATTENTION_STATES, type AttentionState, type AttentionWait } from '@seshboard/protocol/client';

/**
 * Activity › Waiting: how long agents waited for you, and when you checked in. A mirror, not a score: the words stay
 * neutral. Pure, so the totals, the median, the hours and the rhythm are tested without a window.
 */

const HOUR = 60 * 60_000;

/** A wait cut to the range (and to now, while it still goes on). Null when none of it is in the range. */
export function clipWait(wait: Pick<AttentionWait, 'startedAt' | 'endedAt'>, from: number, to: number, now: number): { start: number; end: number } | null {
  const start = Math.max(wait.startedAt, from);
  const end = Math.min(wait.endedAt ?? now, to, now);
  return end > start ? { start, end } : null;
}

export interface WaitingStats {
  /** All waits added up, in ms. */
  totalMs: number;
  /** How many waits had time in the range. */
  waits: number;
  checkIns: number;
  /** The average time between check-ins, in ms; null with fewer than two. */
  checkInEveryMs: number | null;
  /** The median wait, in ms; null without waits. */
  medianMs: number | null;
  longest: { ms: number; title: string | null; sessionId: string; state: AttentionState } | null;
}

/** The four numbers on top of Activity › Waiting. */
export function waitingStats(waits: readonly AttentionWait[], checkIns: readonly number[], from: number, to: number, now: number): WaitingStats {
  const lengths: Array<{ ms: number; wait: AttentionWait }> = [];
  for (const wait of waits) {
    const clipped = clipWait(wait, from, to, now);
    if (clipped) lengths.push({ ms: clipped.end - clipped.start, wait });
  }
  const sorted = lengths.map((l) => l.ms).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length === 0 ? null : sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  const longest = lengths.reduce<{ ms: number; wait: AttentionWait } | null>((best, l) => (!best || l.ms > best.ms ? l : best), null);
  const inRange = checkIns.filter((at) => at >= from && at < to).sort((a, b) => a - b);
  return {
    totalMs: sorted.reduce((sum, ms) => sum + ms, 0),
    waits: lengths.length,
    checkIns: inRange.length,
    checkInEveryMs: inRange.length >= 2 ? (inRange[inRange.length - 1]! - inRange[0]!) / (inRange.length - 1) : null,
    medianMs: median,
    longest: longest ? { ms: longest.ms, title: longest.wait.title, sessionId: longest.wait.sessionId, state: longest.wait.state } : null,
  };
}

/** One hour of the day in the chart: how long sessions waited in each state then, and how many check-ins it had. */
export interface HourBucket {
  /** 0–23, local time. */
  hour: number;
  byState: Record<AttentionState, number>;
  totalMs: number;
  checkIns: number;
}

const emptyStates = (): Record<AttentionState, number> => ({ question: 0, permission: 0, review: 0, error: 0 });

/**
 * The waiting per hour of the day (local time; over several days, the hours added up): a wait across two hours is split
 * between them. From the first to the last hour with a wait or a check-in; empty without either.
 */
export function waitsPerHour(waits: readonly AttentionWait[], checkIns: readonly number[], from: number, to: number, now: number): HourBucket[] {
  const hours: HourBucket[] = Array.from({ length: 24 }, (_, hour) => ({ hour, byState: emptyStates(), totalMs: 0, checkIns: 0 }));
  for (const wait of waits) {
    const clipped = clipWait(wait, from, to, now);
    if (!clipped) continue;
    let at = clipped.start;
    while (at < clipped.end) {
      const date = new Date(at);
      const nextHour = new Date(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours() + 1).getTime();
      const until = Math.min(nextHour, clipped.end);
      const bucket = hours[date.getHours()]!;
      bucket.byState[wait.state] += until - at;
      bucket.totalMs += until - at;
      at = until;
    }
  }
  for (const at of checkIns) if (at >= from && at < to) hours[new Date(at).getHours()]!.checkIns++;
  const used = hours.filter((h) => h.totalMs > 0 || h.checkIns > 0);
  if (used.length === 0) return [];
  return hours.slice(used[0]!.hour, used[used.length - 1]!.hour + 1);
}

/** "9:00", "13:30": a check-in time to the half hour. */
const halfHour = (minutes: number) => `${Math.floor(minutes / 60)}:${minutes % 60 === 0 ? '00' : '30'}`;

/**
 * Your rhythm: the two or three times of day (to the half hour) you checked in most, in the order of the day. Times
 * with a single check-in only count when nothing comes up more often.
 */
export function checkInRhythm(checkIns: readonly number[]): string[] {
  const counts = new Map<number, number>();
  for (const at of checkIns) {
    const date = new Date(at);
    const minutes = Math.round((date.getHours() * 60 + date.getMinutes()) / 30) * 30;
    const slot = minutes % (24 * 60);
    counts.set(slot, (counts.get(slot) ?? 0) + 1);
  }
  const ranked = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const repeated = ranked.filter(([, count]) => count > 1);
  return (repeated.length >= 2 ? repeated : ranked)
    .slice(0, 3)
    .map(([slot]) => slot)
    .sort((a, b) => a - b)
    .map(halfHour);
}

/** The longest waits in the range, longest first, at most `count`. */
export function longestWaits(waits: readonly AttentionWait[], from: number, to: number, now: number, count = 4): Array<{ wait: AttentionWait; ms: number }> {
  return waits
    .flatMap((wait) => {
      const clipped = clipWait(wait, from, to, now);
      return clipped ? [{ wait, ms: clipped.end - clipped.start }] : [];
    })
    .sort((a, b) => b.ms - a.ms)
    .slice(0, count);
}

/** The chart's summary for a screen reader: "Waiting per hour, 8:00 to 18:00. Most around 12:00 and 15:00." */
export function hoursSummary(hours: readonly HourBucket[]): string {
  if (hours.length === 0) return 'No waiting in this span.';
  const top = [...hours].sort((a, b) => b.totalMs - a.totalMs).filter((h) => h.totalMs > 0).slice(0, 2).map((h) => `${h.hour}:00`);
  const checks = hours.reduce((sum, h) => sum + h.checkIns, 0);
  return `Waiting per hour, ${hours[0]!.hour}:00 to ${hours[hours.length - 1]!.hour + 1}:00.${top.length ? ` Most waiting around ${top.join(' and ')}.` : ''} ${checks} ${checks === 1 ? 'check-in' : 'check-ins'}.`;
}

export { ATTENTION_STATES };
export const HOUR_MS = HOUR;
