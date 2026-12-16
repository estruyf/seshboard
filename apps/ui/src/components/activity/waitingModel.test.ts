import { describe, expect, it } from 'vitest';
import { isCheckIn, type AttentionState, type AttentionWait } from '@seshboard/protocol/client';
import { checkInRhythm, clipWait, hoursSummary, longestWaits, waitingStats, waitsPerHour } from './waitingModel.ts';

const MIN = 60_000;
/** A local time on one day: 4 December 2026. */
const at = (h: number, m = 0) => new Date(2026, 11, 4, h, m).getTime();
const DAY_FROM = at(0);
const DAY_TO = at(24);
let id = 0;
const wait = (state: AttentionState, start: number, end: number | null, title: string | null = 'A session'): AttentionWait => ({ id: ++id, sessionId: `s${id}`, state, startedAt: start, endedAt: end, title });

describe('waitingStats', () => {
  const waits = [wait('question', at(9), at(9, 31), 'Intranet'), wait('permission', at(12), at(13, 5), 'Release notes'), wait('review', at(15), at(15, 7)), wait('error', at(16), at(16, 12))];
  it('adds up the waits, and finds the median and the longest', () => {
    const stats = waitingStats(waits, [at(9, 30), at(13, 6), at(16, 15)], DAY_FROM, DAY_TO, at(20));
    expect(stats.totalMs).toBe((31 + 65 + 7 + 12) * MIN);
    expect(stats.waits).toBe(4);
    // 7, 12, 31, 65: the median is between 12 and 31.
    expect(stats.medianMs).toBe(21.5 * MIN);
    expect(stats.longest).toMatchObject({ ms: 65 * MIN, title: 'Release notes', state: 'permission' });
    expect(stats.checkIns).toBe(3);
    // 9:30 to 16:15 in two gaps.
    expect(stats.checkInEveryMs).toBe(((16 * 60 + 15 - (9 * 60 + 30)) / 2) * MIN);
  });
  it('counts a wait that still goes on up to now, and only the part in the range', () => {
    const stats = waitingStats([wait('question', at(23, 50), null), wait('error', at(-1), at(0, 10))], [], DAY_FROM, DAY_TO, at(24, 30));
    expect(stats.totalMs).toBe(20 * MIN);
    expect(stats.medianMs).toBe(10 * MIN);
  });
  it('has nothing to say without waits or check-ins', () => {
    expect(waitingStats([], [], DAY_FROM, DAY_TO, at(12))).toEqual({ totalMs: 0, waits: 0, checkIns: 0, checkInEveryMs: null, medianMs: null, longest: null });
  });
  it('clips to the range', () => {
    expect(clipWait({ startedAt: at(1), endedAt: at(2) }, at(3), at(4), at(5))).toBeNull();
  });
});

describe('waitsPerHour', () => {
  it('splits a wait across two hours between them, by state', () => {
    const hours = waitsPerHour([wait('question', at(9, 40), at(10, 20)), wait('error', at(10, 0), at(10, 5))], [at(9, 50), at(11, 15)], DAY_FROM, DAY_TO, at(20));
    expect(hours.map((h) => h.hour)).toEqual([9, 10, 11]);
    expect(hours[0]!.byState.question).toBe(20 * MIN);
    expect(hours[1]!.byState).toEqual({ question: 20 * MIN, permission: 0, review: 0, error: 5 * MIN });
    expect(hours[1]!.totalMs).toBe(25 * MIN);
    expect(hours.map((h) => h.checkIns)).toEqual([1, 0, 1]);
    expect(hoursSummary(hours)).toBe('Waiting per hour, 9:00 to 12:00. Most waiting around 10:00 and 9:00. 2 check-ins.');
  });
  it('is empty without waits or check-ins', () => {
    expect(waitsPerHour([], [], DAY_FROM, DAY_TO, at(12))).toEqual([]);
    expect(hoursSummary([])).toBe('No waiting in this span.');
  });
});

describe('checkInRhythm', () => {
  it('names the times you check in most, to the half hour, in the order of the day', () => {
    const days = [0, 1, 2].map((d) => (h: number, m: number) => at(h, m) + d * 24 * 60 * MIN);
    const checkIns = days.flatMap((t) => [t(9, 2), t(13, 28), t(16, 1)]);
    expect(checkInRhythm([...checkIns, at(11, 0)])).toEqual(['9:00', '13:30', '16:00']);
  });
  it('uses single check-ins when nothing repeats', () => {
    expect(checkInRhythm([at(10, 10), at(14, 50)])).toEqual(['10:00', '15:00']);
    expect(checkInRhythm([])).toEqual([]);
  });
});

describe('longestWaits', () => {
  it('lists the four longest, longest first', () => {
    const list = longestWaits([wait('question', at(9), at(9, 31)), wait('permission', at(12), at(13, 5)), wait('review', at(15), at(15, 18)), wait('error', at(16), at(16, 26)), wait('review', at(17), at(17, 1))], DAY_FROM, DAY_TO, at(20));
    expect(list.map((l) => l.ms / MIN)).toEqual([65, 31, 26, 18]);
  });
});

describe('check-ins', () => {
  it('count once in five minutes', () => {
    expect(isCheckIn(null, at(9))).toBe(true);
    expect(isCheckIn(at(9), at(9, 4))).toBe(false);
    expect(isCheckIn(at(9), at(9, 5))).toBe(true);
  });
});
