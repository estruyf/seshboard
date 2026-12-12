import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { lookSkipLine, lookStep, nextLook, type LookSchedule } from './companionLook.ts';

// Local time is the computer's: these run in a real zone with DST, and put back what was there.
const savedTz = process.env.TZ;
beforeAll(() => {
  process.env.TZ = 'Europe/Brussels';
});
afterAll(() => {
  if (savedTz === undefined) delete process.env.TZ;
  else process.env.TZ = savedTz;
});

/** A local time in the current zone (month from 1). */
const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const clock = (at: number | null) => {
  if (at === null) return null;
  const d = new Date(at);
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
  return `${day} ${String(d.getDate()).padStart(2, '0')}/${d.getMonth() + 1} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const at = (days: number[], time = '16:00'): LookSchedule => ({ kind: 'at', rule: { kind: 'weekly', days, time } });

describe('nextLook at a time (Europe/Brussels)', () => {
  // The week of Mon 7 Dec 2026 to Sun 13 Dec 2026.
  it('is today when the time is still ahead, on each day of the week (Sun is 0)', () => {
    for (let weekday = 0; weekday < 7; weekday++) {
      // Sun 13 Dec, Mon 7 Dec, …, Sat 12 Dec.
      const date = weekday === 0 ? 13 : 6 + weekday;
      const since = local(2026, 12, date, 15, 30);
      expect(clock(nextLook(at([weekday]), null, since))).toBe(clock(local(2026, 12, date, 16)));
    }
  });

  it('is the next ticked day once today’s time has passed', () => {
    // MrTime's schedule: Tue, Wed and Fri at 16:00.
    const rule = at([2, 3, 5]);
    expect(clock(nextLook(rule, null, local(2026, 12, 11, 15, 30)))).toBe('Fri 11/12 16:00');
    expect(clock(nextLook(rule, null, local(2026, 12, 11, 16, 30)))).toBe('Tue 15/12 16:00');
    // A look that ran at 16:00 on Friday: the next is Tuesday's.
    expect(clock(nextLook(rule, local(2026, 12, 11, 16, 1), local(2026, 12, 11, 15, 30)))).toBe('Tue 15/12 16:00');
    expect(clock(nextLook(rule, local(2026, 12, 15, 16, 2), 0))).toBe('Wed 16/12 16:00');
    expect(clock(nextLook(rule, local(2026, 12, 16, 16, 2), 0))).toBe('Fri 18/12 16:00');
  });

  it('runs at the exact minute once, and the minute after it is next week’s', () => {
    expect(clock(nextLook(at([5]), null, local(2026, 12, 11, 15, 59)))).toBe('Fri 11/12 16:00');
    expect(clock(nextLook(at([5]), local(2026, 12, 11, 16), 0))).toBe('Fri 18/12 16:00');
  });

  it('wraps from Saturday to Sunday and from Sunday to the next week', () => {
    expect(clock(nextLook(at([0]), null, local(2026, 12, 12, 20)))).toBe('Sun 13/12 16:00');
    expect(clock(nextLook(at([0]), null, local(2026, 12, 13, 20)))).toBe('Sun 20/12 16:00');
    expect(clock(nextLook(at([1]), null, local(2026, 12, 13, 23, 59)))).toBe('Mon 14/12 16:00');
  });

  it('keeps its local time over a DST change', () => {
    // Clocks go back on Sun 25 Oct 2026 and forward on Sun 28 Mar 2027.
    expect(clock(nextLook(at([2, 3, 5]), null, local(2026, 10, 23, 17)))).toBe('Tue 27/10 16:00');
    expect(clock(nextLook(at([0], '16:00'), null, local(2026, 10, 24, 17)))).toBe('Sun 25/10 16:00');
    expect(clock(nextLook(at([2]), null, local(2027, 3, 26, 17)))).toBe('Tue 30/3 16:00');
    // 02:30 doesn't exist on the day clocks go forward: it runs at the jump, 03:00, that day.
    expect(clock(nextLook(at([0], '02:30'), null, local(2027, 3, 27, 12)))).toBe('Sun 28/3 03:00');
  });

  it('handles every day and weekdays as well as picked days', () => {
    expect(clock(nextLook({ kind: 'at', rule: { kind: 'daily', time: '16:00' } }, null, local(2026, 12, 11, 16, 30)))).toBe('Sat 12/12 16:00');
    expect(clock(nextLook({ kind: 'at', rule: { kind: 'weekdays', time: '16:00' } }, null, local(2026, 12, 11, 16, 30)))).toBe('Mon 14/12 16:00');
  });

  it('counts from a skipped time, so a look skipped at 16:00 is next due at the following ticked day', () => {
    const rule = at([2, 3, 5]);
    expect(clock(nextLook(rule, null, local(2026, 12, 11, 15, 30), local(2026, 12, 11, 16)))).toBe('Tue 15/12 16:00');
    // A skip before the last look changes nothing.
    expect(clock(nextLook(rule, local(2026, 12, 15, 16, 1), 0, local(2026, 12, 11, 16)))).toBe('Wed 16/12 16:00');
    // An every-few-hours look waits instead: a skip doesn't move it.
    expect(nextLook({ kind: 'every', hours: 4 }, 1_000, 0, 999_999_999)).toBe(1_000 + 4 * 3_600_000);
  });
});

describe('lookStep', () => {
  // Built in each test, not when the file loads: beforeAll sets the zone only after that.
  let free: { last: null; since: number; skippedAt: number | null; held: string | null; running: boolean };
  beforeEach(() => {
    free = { last: null, since: local(2026, 12, 11, 15, 30), skippedAt: null, held: null, running: false };
  });

  it('runs a due look, and does nothing before it is due or while one runs', () => {
    expect(lookStep(at([5]), free, local(2026, 12, 11, 15, 59))).toEqual({ kind: 'none' });
    expect(lookStep(at([5]), free, local(2026, 12, 11, 16))).toEqual({ kind: 'run' });
    expect(lookStep(at([5]), { ...free, running: true, held: 'A look is running.' }, local(2026, 12, 11, 16))).toEqual({ kind: 'none' });
    expect(lookStep({ kind: 'off' }, free, local(2030, 1, 1))).toEqual({ kind: 'none' });
  });

  it('skips a held look at a time, with the reason, and waits with a held look every few hours', () => {
    const due = local(2026, 12, 11, 16);
    expect(lookStep(at([5]), { ...free, held: 'Do not disturb is on.' }, due + 60_000)).toEqual({ kind: 'skip', due, reason: 'Do not disturb is on.' });
    expect(lookStep({ kind: 'every', hours: 1 }, { ...free, held: 'It is paused.' }, free.since + 2 * 3_600_000)).toEqual({ kind: 'wait', due: free.since + 3_600_000, reason: 'It is paused.' });
    // Once skipped, the next minute's check has nothing to do until Friday next week.
    expect(lookStep(at([5]), { ...free, skippedAt: due, held: 'Do not disturb is on.' }, due + 120_000)).toEqual({ kind: 'none' });
  });

  it('says why in one line', () => {
    const format = (t: number) => clock(t)!;
    expect(lookSkipLine({ at: local(2026, 12, 11, 16), reason: 'Do not disturb is on.', waiting: false }, format)).toBe('Skipped Fri 11/12 16:00: Do not disturb is on.');
    expect(lookSkipLine({ at: local(2026, 12, 11, 16), reason: 'It is paused.', waiting: true }, format)).toBe('Waiting since Fri 11/12 16:00: It is paused.');
  });
});
