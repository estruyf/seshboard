import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ScheduleRuleSchema } from './scheduleSchema.ts';
import { describe as describeRule, carryDone, ended, latestRunBetween, oneTimeDone, runsLeft, pastRuns, upcomingRuns, formatNext, formatPast, formatRun, nameFromPrompt, nextRuns, ordinal, ruleProblem, runsBetween, runTitle, speakNext, type ScheduleRule } from './schedules.ts';

// Local time is the computer's: these run in real zones with DST (Node picks up a TZ set at runtime, on macOS and
// Windows alike), and put back what was there.
const savedTz = process.env.TZ;
const useZone = (zone: string) => {
  process.env.TZ = zone;
};
afterAll(() => {
  if (savedTz === undefined) delete process.env.TZ;
  else process.env.TZ = savedTz;
});

/** A local time in the current zone. */
const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const clock = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
const runs = (rule: ScheduleRule, from: number, count = 3) => nextRuns(rule, from, count).map(clock);

describe('nextRuns (Europe/Brussels)', () => {
  beforeAll(() => useZone('Europe/Brussels'));

  it('runs every day at its time, strictly after now', () => {
    expect(runs({ kind: 'daily', time: '08:00' }, local(2026, 10, 19, 10))).toEqual(['2026-10-20 08:00', '2026-10-21 08:00', '2026-10-22 08:00']);
    // At the very minute it already ran: the next one is tomorrow.
    expect(runs({ kind: 'daily', time: '08:00' }, local(2026, 10, 19, 8), 1)).toEqual(['2026-10-20 08:00']);
    expect(runs({ kind: 'daily', time: '08:00' }, local(2026, 10, 19, 7, 59), 1)).toEqual(['2026-10-19 08:00']);
  });

  it('runs Monday to Friday: asked on a Friday evening, the next is Monday', () => {
    expect(runs({ kind: 'weekdays', time: '08:00' }, local(2026, 10, 23, 20), 2)).toEqual(['2026-10-26 08:00', '2026-10-27 08:00']);
  });

  it('runs on the picked days of the week', () => {
    expect(runs({ kind: 'weekly', days: [1, 4], time: '09:30' }, local(2026, 10, 19, 12))).toEqual(['2026-10-22 09:30', '2026-10-26 09:30', '2026-10-29 09:30']);
  });

  it('runs day 31 on the last day of shorter months', () => {
    expect(runs({ kind: 'monthly', day: 31, time: '10:00' }, local(2026, 11, 1), 4)).toEqual(['2026-11-30 10:00', '2026-12-31 10:00', '2027-01-31 10:00', '2027-02-28 10:00']);
  });

  it('runs Feb 29 on Feb 28 in other years', () => {
    expect(runs({ kind: 'monthly', day: 29, time: '10:00' }, local(2027, 2, 1), 2)).toEqual(['2027-02-28 10:00', '2027-03-29 10:00']);
    expect(runs({ kind: 'monthly', day: 29, time: '10:00' }, local(2028, 2, 1), 1)).toEqual(['2028-02-29 10:00']);
  });

  it('runs a time DST skips at the first valid time after it', () => {
    // 29 March 2026: 02:00 jumps to 03:00, so 02:30 doesn't exist that day.
    const [onTheDay, after] = nextRuns({ kind: 'daily', time: '02:30' }, local(2026, 3, 28, 12), 2);
    expect(clock(onTheDay!)).toBe('2026-03-29 03:00');
    expect(onTheDay!.toISOString()).toBe('2026-03-29T01:00:00.000Z');
    expect(clock(after!)).toBe('2026-03-30 02:30');
  });

  it('runs a time DST repeats once, at the first one', () => {
    // 25 October 2026: 03:00 goes back to 02:00, so 02:30 happens at 00:30 and again at 01:30 UTC.
    const [first, next] = nextRuns({ kind: 'daily', time: '02:30' }, local(2026, 10, 24, 12), 2);
    expect(first!.toISOString()).toBe('2026-10-25T00:30:00.000Z');
    expect(clock(next!)).toBe('2026-10-26 02:30');
    // Between the two: the second 02:30 is not another run.
    const [between] = nextRuns({ kind: 'daily', time: '02:30' }, Date.parse('2026-10-25T01:00:00Z'), 1);
    expect(clock(between!)).toBe('2026-10-26 02:30');
  });

  it('keeps the time on the clock across a DST change', () => {
    expect(runs({ kind: 'daily', time: '08:00' }, local(2026, 10, 24, 12), 3)).toEqual(['2026-10-25 08:00', '2026-10-26 08:00', '2026-10-27 08:00']);
  });

  it('lists the runs that were due between two moments', () => {
    const due = runsBetween({ kind: 'weekdays', time: '08:45' }, local(2026, 10, 16, 9), local(2026, 10, 21, 9)).map(clock);
    expect(due).toEqual(['2026-10-19 08:45', '2026-10-20 08:45', '2026-10-21 08:45']);
    expect(runsBetween({ kind: 'daily', time: '08:45' }, local(2026, 10, 19, 9), local(2026, 10, 19, 10))).toEqual([]);
  });
});

describe('nextRuns (America/New_York)', () => {
  beforeAll(() => useZone('America/New_York'));

  it('handles its own DST days', () => {
    // 8 March 2026: 02:00 jumps to 03:00. 1 November 2026: 02:00 goes back to 01:00.
    expect(runs({ kind: 'daily', time: '02:15' }, local(2026, 3, 7, 12), 2)).toEqual(['2026-03-08 03:00', '2026-03-09 02:15']);
    const [first] = nextRuns({ kind: 'daily', time: '01:30' }, local(2026, 10, 31, 12), 1);
    expect(first!.toISOString()).toBe('2026-11-01T05:30:00.000Z');
    expect(runs({ kind: 'daily', time: '01:30' }, local(2026, 10, 31, 12), 2)).toEqual(['2026-11-01 01:30', '2026-11-02 01:30']);
  });

  it('follows a time zone change: the same rule gives the zone’s own clock time', () => {
    const [run] = nextRuns({ kind: 'daily', time: '08:00' }, Date.parse('2026-10-19T00:00:00Z'), 1);
    expect(run!.toISOString()).toBe('2026-10-19T12:00:00.000Z');
    useZone('Europe/Brussels');
    const [moved] = nextRuns({ kind: 'daily', time: '08:00' }, Date.parse('2026-10-19T00:00:00Z'), 1);
    expect(moved!.toISOString()).toBe('2026-10-19T06:00:00.000Z');
  });
});

describe('rules', () => {
  beforeAll(() => useZone('Europe/Brussels'));

  it('refuses a week without days, and bad days and times', () => {
    expect(ruleProblem({ kind: 'weekly', days: [], time: '08:00' })).toBe('Pick at least one day.');
    expect(nextRuns({ kind: 'weekly', days: [], time: '08:00' }, Date.now(), 3)).toEqual([]);
    expect(ruleProblem({ kind: 'monthly', day: 32, time: '08:00' })).not.toBeNull();
    expect(ruleProblem({ kind: 'monthly', day: 0, time: '08:00' })).not.toBeNull();
    expect(ruleProblem({ kind: 'daily', time: '24:00' })).toBe('Pick a time.');
    expect(ruleProblem({ kind: 'daily', time: '8:00' })).toBe('Pick a time.');
    expect(ruleProblem({ kind: 'weekly', days: [1], time: '08:00' })).toBeNull();
  });

  it('says the rule in words', () => {
    expect(describeRule({ kind: 'daily', time: '08:00' })).toBe('Every day at 08:00');
    expect(describeRule({ kind: 'weekdays', time: '08:00' })).toBe('Weekdays at 08:00');
    expect(describeRule({ kind: 'weekly', days: [4, 1], time: '09:30' })).toBe('Mondays and Thursdays at 09:30');
    expect(describeRule({ kind: 'weekly', days: [1], time: '09:30' })).toBe('Mondays at 09:30');
    expect(describeRule({ kind: 'weekly', days: [0, 1, 3, 5], time: '09:30' })).toBe('Mondays, Wednesdays, Fridays and Sundays at 09:30');
    expect(describeRule({ kind: 'weekly', days: [1, 2, 3, 4, 5], time: '09:30' })).toBe('Weekdays at 09:30');
    expect(describeRule({ kind: 'weekly', days: [0, 1, 2, 3, 4, 5, 6], time: '09:30' })).toBe('Every day at 09:30');
    expect(describeRule({ kind: 'monthly', day: 1, time: '10:00' })).toBe('On the 1st at 10:00');
    expect(describeRule({ kind: 'monthly', day: 31, time: '10:00' })).toBe('On the 31st at 10:00');
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '31st']);
  });

  it('says when the next run is', () => {
    const now = local(2026, 10, 19, 10);
    expect(formatNext(local(2026, 10, 19, 18), now)).toBe('Today 18:00');
    expect(formatNext(local(2026, 10, 20, 8), now)).toBe('Tomorrow 08:00');
    expect(formatNext(local(2026, 10, 22, 8), now)).toBe('Thu 08:00');
    expect(formatNext(local(2026, 10, 26, 9, 30), now)).toBe('Mon 26 Oct 09:30');
    expect(formatRun(local(2026, 10, 20, 8))).toBe('Tue 20 Oct 08:00');
    expect(formatPast(local(2026, 10, 19, 8, 45), now)).toBe('Mon 08:45');
    expect(formatPast(local(2026, 10, 1, 10), now)).toBe('Thu 1 Oct 10:00');
    expect(speakNext(local(2026, 10, 20, 8), now)).toBe('tomorrow at 08:00');
    expect(speakNext(local(2026, 10, 26, 9, 30), now)).toBe('Monday 26 October at 09:30');
  });

  it('titles a run and names a schedule from its prompt', () => {
    expect(runTitle('Review open pull requests', local(2026, 10, 19, 8))).toBe('Review open pull requests · Mon 19 Oct');
    expect(nameFromPrompt('\n  Review open pull requests  \nand more')).toBe('Review open pull requests');
    expect(nameFromPrompt('word '.repeat(40)).endsWith('…')).toBe(true);
    expect(nameFromPrompt('word '.repeat(40)).length).toBeLessThanOrEqual(81);
  });
});

describe('a one-time rule', () => {
  beforeAll(() => useZone('Europe/Brussels'));

  it('runs once, on its date, and never again', () => {
    const rule: ScheduleRule = { kind: 'once', date: '2026-10-21', time: '09:30' };
    expect(runs(rule, local(2026, 10, 19, 10))).toEqual(['2026-10-21 09:30']);
    expect(runs(rule, local(2026, 10, 21, 9, 30))).toEqual([]);
    expect(runsBetween(rule, local(2026, 10, 19), local(2026, 10, 30)).map(clock)).toEqual(['2026-10-21 09:30']);
  });

  it('is described in words and needs a real date', () => {
    expect(describeRule({ kind: 'once', date: '2026-10-21', time: '09:30' })).toBe('Once on Wed 21 Oct at 09:30');
    expect(ruleProblem({ kind: 'once', date: '2026-02-30', time: '09:30' })).toBe('Pick a date.');
    expect(ruleProblem({ kind: 'once', date: '2026-10-21', time: '09:30' })).toBeNull();
  });
});

describe('more repeat options (Europe/Brussels)', () => {
  beforeAll(() => useZone('Europe/Brussels'));
  // Sunday 6 December 2026, 10:00.
  const NOW = local(2026, 12, 6, 10);

  it('runs every 2 weeks from the week of its start date, never before it', () => {
    expect(runs({ kind: 'weekly', days: [4], every: 2, from: '2026-12-07', time: '15:00' }, NOW)).toEqual(['2026-12-10 15:00', '2026-12-24 15:00', '2027-01-07 15:00']);
    // A start on a Friday skips that week's Thursday, and counts its weeks from that week's Monday.
    expect(runs({ kind: 'weekly', days: [4], every: 2, from: '2026-12-11', time: '15:00' }, NOW)).toEqual(['2026-12-24 15:00', '2027-01-07 15:00', '2027-01-21 15:00']);
    // A start date further away than the two-year walk still finds its runs.
    expect(runs({ kind: 'weekly', days: [1], every: 1, from: '2029-01-01', time: '09:00' }, NOW, 1)).toEqual(['2029-01-01 09:00']);
  });

  it('runs on the last day, and on the nth or last weekday or working day of the month', () => {
    expect(runs({ kind: 'monthly', day: -1, time: '16:00' }, local(2027, 1, 31, 17))).toEqual(['2027-02-28 16:00', '2027-03-31 16:00', '2027-04-30 16:00']);
    expect(runs({ kind: 'monthlyNth', nth: -1, weekday: 5, time: '10:00' }, NOW, 2)).toEqual(['2026-12-25 10:00', '2027-01-29 10:00']);
    expect(runs({ kind: 'monthlyNth', nth: 1, weekday: 'workday', time: '09:00' }, NOW, 2)).toEqual(['2027-01-01 09:00', '2027-02-01 09:00']);
    expect(runs({ kind: 'monthlyNth', nth: 1, weekday: 1, time: '09:00' }, NOW, 1)).toEqual(['2026-12-07 09:00']);
    expect(runs({ kind: 'monthlyNth', nth: -1, weekday: 'workday', time: '09:00' }, local(2027, 1, 1), 1)).toEqual(['2027-01-29 09:00']);
  });

  it('stops on its end date, or after its runs happened', () => {
    expect(runs({ kind: 'daily', time: '08:00', ends: { kind: 'date', date: '2026-12-08' } }, NOW, 5)).toEqual(['2026-12-07 08:00', '2026-12-08 08:00']);
    // A run at 23:59 on the end date still runs.
    expect(runs({ kind: 'daily', time: '23:59', ends: { kind: 'date', date: '2026-12-07' } }, NOW, 5)).toEqual(['2026-12-06 23:59', '2026-12-07 23:59']);
    const three: ScheduleRule = { kind: 'daily', time: '08:00', ends: { kind: 'after', runs: 3 } };
    expect(runs(three, NOW, 5)).toEqual(['2026-12-07 08:00', '2026-12-08 08:00', '2026-12-09 08:00']);
    expect(runsLeft(three)).toBe(3);
    // Two happened: one left, from wherever it is asked (a paused week doesn't use any up).
    const oneLeft: ScheduleRule = { ...three, ends: { kind: 'after', runs: 3, done: 2 } };
    expect(runs(oneLeft, local(2026, 12, 20), 5)).toEqual(['2026-12-20 08:00']);
    expect(runsBetween(oneLeft, NOW, local(2027, 1, 1))).toHaveLength(1);
    expect(runsLeft(oneLeft)).toBe(1);
    expect(runsLeft({ kind: 'daily', time: '08:00' })).toBeNull();
    // All happened (or more, after the number was lowered): it ended.
    const all: ScheduleRule = { ...three, ends: { kind: 'after', runs: 3, done: 4 } };
    expect(runs(all, NOW, 5)).toEqual([]);
    expect(runsLeft(all)).toBe(0);
    expect(ended(all, NOW)).toBe(true);
    expect(ended(oneLeft, NOW)).toBe(false);
    expect(ended({ kind: 'daily', time: '08:00', ends: { kind: 'date', date: '2026-12-05' } }, NOW)).toBe(true);
    // Ended is not a one-time schedule that is done: the lists keep it.
    expect(oneTimeDone(all, NOW)).toBe(false);
    expect(ended({ kind: 'once', date: '2026-10-19', time: '08:00' }, NOW)).toBe(false);
  });

  it('doesn\'t use one of the runs left for a run you skipped', () => {
    const oneLeft: ScheduleRule = { kind: 'daily', time: '08:00', ends: { kind: 'after', runs: 3, done: 2 } };
    const skipped = [new Date(local(2026, 12, 7, 8)).toISOString()];
    expect(runs(oneLeft, NOW, 5)).toEqual(['2026-12-07 08:00']);
    expect(nextRuns(oneLeft, NOW, 5, skipped).map(clock)).toEqual(['2026-12-07 08:00', '2026-12-08 08:00']);
    expect(runsBetween(oneLeft, NOW, local(2026, 12, 20), 1_000, skipped).map(clock)).toEqual(['2026-12-07 08:00', '2026-12-08 08:00']);
    const item = { id: 'a', rule: oneLeft, paused: false, draft: { cwd: '/x' }, runs: [], skippedRuns: skipped, lastRun: null } as unknown as Parameters<typeof upcomingRuns>[0][number];
    expect(upcomingRuns([item], NOW, 7).map((r) => [clock(new Date(r.at)), r.skipped])).toEqual([['2026-12-07 08:00', true], ['2026-12-08 08:00', false]]);
    // Ended stays ended.
    expect(nextRuns({ ...oneLeft, ends: { kind: 'after', runs: 3, done: 3 } }, NOW, 5, skipped)).toEqual([]);
  });

  it('gives the scheduler the latest due run while an after end has runs left', () => {
    const oneLeft: ScheduleRule = { kind: 'daily', time: '08:00', ends: { kind: 'after', runs: 3, done: 2 } };
    expect(latestRunBetween(oneLeft, local(2026, 12, 1), NOW)?.getDate()).toBe(6);
    expect(latestRunBetween({ ...oneLeft, ends: { kind: 'after', runs: 3, done: 3 } }, local(2026, 12, 1), NOW)).toBeNull();
    expect(latestRunBetween({ kind: 'daily', time: '08:00', ends: { kind: 'date', date: '2026-12-03' } }, local(2026, 12, 1), NOW)?.getDate()).toBe(3);
  });

  it('keeps the stored count of an after end through any change, and never takes the caller\'s', () => {
    const saved: ScheduleRule = { kind: 'daily', time: '08:00', ends: { kind: 'after', runs: 3, done: 2 } };
    expect(carryDone({ kind: 'daily', time: '09:00', ends: { kind: 'after', runs: 5 } }, saved).ends).toEqual({ kind: 'after', runs: 5, done: 2 });
    expect(carryDone({ kind: 'daily', time: '08:00', ends: { kind: 'after', runs: 3, done: 0 } }, saved).ends).toEqual({ kind: 'after', runs: 3, done: 2 });
    // A new end starts at 0, whatever was sent.
    expect(carryDone({ kind: 'daily', time: '08:00', ends: { kind: 'after', runs: 3, done: 3 } }, null).ends).toEqual({ kind: 'after', runs: 3 });
    expect(carryDone({ kind: 'daily', time: '08:00', ends: { kind: 'after', runs: 3, done: 3 } }, { kind: 'daily', time: '08:00' }).ends).toEqual({ kind: 'after', runs: 3 });
  });

  it('refuses a bad end date, an every outside 1 to 4 and a bad start date', () => {
    expect(ruleProblem({ kind: 'daily', time: '08:00', ends: { kind: 'date', date: '2026-02-30' } })).toBe('Pick the date it ends.');
    expect(ruleProblem({ kind: 'weekly', days: [1], every: 5, from: '2026-12-07', time: '08:00' })).toBe('Pick every 1 to 4 weeks.');
    expect(ruleProblem({ kind: 'weekly', days: [1], every: 0, from: '2026-12-07', time: '08:00' })).toBe('Pick every 1 to 4 weeks.');
    expect(ruleProblem({ kind: 'weekly', days: [1], from: '2026-13-01', time: '08:00' })).toBe('Pick the date it starts from.');
    expect(ruleProblem({ kind: 'weekly', days: [1], every: 2, time: '08:00' })).toBe('Pick the date it starts from.');
  });

  it('keeps every 2 weeks on the clock across DST', () => {
    // Brussels springs forward on 28 March 2027 and falls back on 31 October 2027.
    const rule: ScheduleRule = { kind: 'weekly', days: [1], every: 2, from: '2027-03-15', time: '09:00' };
    expect(runs(rule, local(2027, 3, 14), 3)).toEqual(['2027-03-15 09:00', '2027-03-29 09:00', '2027-04-12 09:00']);
    expect(runs(rule, local(2027, 10, 20), 2)).toEqual(['2027-10-25 09:00', '2027-11-08 09:00']);
  });

  it('says the new rules in words, and refuses what can\'t run', () => {
    expect(describeRule({ kind: 'weekly', days: [1, 4], every: 2, from: '2026-12-07', time: '15:00' })).toBe('Every 2 weeks on Mondays and Thursdays at 15:00');
    expect(describeRule({ kind: 'monthly', day: -1, time: '16:00' })).toBe('On the last day at 16:00');
    expect(describeRule({ kind: 'monthlyNth', nth: -1, weekday: 5, time: '10:00' })).toBe('On the last Friday at 10:00');
    expect(describeRule({ kind: 'monthlyNth', nth: 1, weekday: 'workday', time: '09:00' })).toBe('On the first working day at 09:00');
    expect(describeRule({ kind: 'daily', time: '08:00', ends: { kind: 'after', runs: 6 } })).toBe('Every day at 08:00, 6 times');
    expect(describeRule({ kind: 'weekdays', time: '08:00', ends: { kind: 'date', date: '2027-06-30' } })).toBe('Weekdays at 08:00, until Wed 30 Jun');
    expect(ruleProblem({ kind: 'weekly', days: [1], every: 2, time: '09:00' })).toBe('Pick the date it starts from.');
    expect(ruleProblem({ kind: 'monthly', day: 0, time: '09:00' })).toBe('Pick a day from 1 to 31.');
    expect(ruleProblem({ kind: 'monthlyNth', nth: 5, weekday: 1, time: '09:00' })).toBe('Pick the first to fourth, or the last.');
    expect(ruleProblem({ kind: 'once', date: '2026-12-08', time: '09:00', ends: { kind: 'after', runs: 2 } })).toBe('A one-time schedule has no end.');
    expect(ScheduleRuleSchema.safeParse({ kind: 'monthlyNth', nth: -1, weekday: 'workday', time: '09:00', ends: { kind: 'after', runs: 6 } }).success).toBe(true);
    expect(ScheduleRuleSchema.safeParse({ kind: 'monthlyNth', nth: 5, weekday: 1, time: '09:00' }).success).toBe(false);
  });
});

describe('repeat during the day (Europe/Brussels)', () => {
  beforeAll(() => useZone('Europe/Brussels'));
  // Sunday 6 December 2026, 10:00.
  const NOW = local(2026, 12, 6, 10);
  const inbox: ScheduleRule = { kind: 'weekdays', time: '09:00', repeatDuring: { everyMinutes: 120, until: '17:00' } };

  it('runs at its time, then every so often up to and with its until time, on the days it runs', () => {
    expect(runs(inbox, NOW, 6)).toEqual(['2026-12-07 09:00', '2026-12-07 11:00', '2026-12-07 13:00', '2026-12-07 15:00', '2026-12-07 17:00', '2026-12-08 09:00']);
    expect(runs(inbox, local(2026, 12, 7, 12), 2)).toEqual(['2026-12-07 13:00', '2026-12-07 15:00']);
    expect(runsBetween(inbox, local(2026, 12, 7, 10), local(2026, 12, 7, 16)).map(clock)).toEqual(['2026-12-07 11:00', '2026-12-07 13:00', '2026-12-07 15:00']);
  });

  it('runs once when two of its times fall in the hour DST skips', () => {
    // 29 March 2026: 02:00 to 03:00 doesn't exist in Brussels.
    const night: ScheduleRule = { kind: 'daily', time: '01:30', repeatDuring: { everyMinutes: 30, until: '03:30' } };
    expect(runs(night, local(2026, 3, 29, 0), 5)).toEqual(['2026-03-29 01:30', '2026-03-29 03:00', '2026-03-29 03:30', '2026-03-30 01:30', '2026-03-30 02:00']);
  });

  it('runs each time once on the day DST falls back, the first time a clock time happens twice', () => {
    // 25 October 2026: 02:00 to 03:00 happens twice in Brussels.
    const night: ScheduleRule = { kind: 'daily', time: '01:30', repeatDuring: { everyMinutes: 30, until: '03:30' } };
    const at = nextRuns(night, local(2026, 10, 25, 0), 5);
    expect(at.map(clock)).toEqual(['2026-10-25 01:30', '2026-10-25 02:00', '2026-10-25 02:30', '2026-10-25 03:00', '2026-10-25 03:30']);
    expect(at.map((d) => d.getTime() - at[0]!.getTime())).toEqual([0, 30, 60, 150, 180].map((m) => m * 60_000));
  });

  it('stops on its end date with runs during the day, and stops before an until the step skips over', () => {
    expect(runs({ kind: 'daily', time: '09:00', repeatDuring: { everyMinutes: 240, until: '21:00' }, ends: { kind: 'date', date: '2026-12-07' } }, NOW, 10)).toEqual(['2026-12-06 13:00', '2026-12-06 17:00', '2026-12-06 21:00', '2026-12-07 09:00', '2026-12-07 13:00', '2026-12-07 17:00', '2026-12-07 21:00']);
    expect(runs({ kind: 'daily', time: '09:00', repeatDuring: { everyMinutes: 90, until: '12:00' } }, local(2026, 12, 7), 4)).toEqual(['2026-12-07 09:00', '2026-12-07 10:30', '2026-12-07 12:00', '2026-12-08 09:00']);
    expect(runs({ kind: 'daily', time: '09:00', repeatDuring: { everyMinutes: 120, until: '12:00' } }, local(2026, 12, 7), 3)).toEqual(['2026-12-07 09:00', '2026-12-07 11:00', '2026-12-08 09:00']);
  });

  it('shows every run of a 15-minute repeat in Upcoming, and finds the latest after a long sleep', () => {
    const quarter: ScheduleRule = { kind: 'daily', time: '00:00', repeatDuring: { everyMinutes: 15, until: '23:45' } };
    const item = { id: 'q', rule: quarter, paused: false, draft: { cwd: '/x' }, runs: [], skippedRuns: [], lastRun: null } as unknown as Parameters<typeof upcomingRuns>[0][number];
    const from = local(2026, 12, 7);
    // From midnight to the end of the seventh day after: eight days of 96, the first at midnight not counted.
    expect(upcomingRuns([item], from, 7)).toHaveLength(8 * 96 - 1);
    // Two months asleep: well past a thousand runs.
    expect(latestRunBetween(quarter, local(2026, 10, 1), local(2026, 12, 6, 10, 7))?.getTime()).toBe(local(2026, 12, 6, 10));
  });

  it('counts each run of the day toward an end after a number of runs', () => {
    expect(runs({ ...inbox, ends: { kind: 'after', runs: 3 } }, NOW, 10)).toEqual(['2026-12-07 09:00', '2026-12-07 11:00', '2026-12-07 13:00']);
    expect(runsLeft({ ...inbox, ends: { kind: 'after', runs: 3, done: 1 } })).toBe(2);
  });

  it('says it in words, needs an until time after the first run, and keeps an after count when it changes', () => {
    expect(describeRule(inbox)).toBe('Weekdays at 09:00, every 2 hours until 17:00');
    expect(describeRule({ kind: 'daily', time: '09:00', repeatDuring: { everyMinutes: 60, until: '12:00' }, ends: { kind: 'after', runs: 6 } })).toBe('Every day at 09:00, every hour until 12:00, 6 times');
    expect(describeRule({ kind: 'daily', time: '09:00', repeatDuring: { everyMinutes: 30, until: '10:00' } })).toBe('Every day at 09:00, every 30 minutes until 10:00');
    expect(ruleProblem({ ...inbox, repeatDuring: { everyMinutes: 120, until: '08:00' } })).toBe('Pick an until time after the first run.');
    expect(ruleProblem({ ...inbox, repeatDuring: { everyMinutes: 5, until: '17:00' } })).toBe('Pick every 15 minutes to 6 hours.');
    expect(ruleProblem({ kind: 'once', date: '2026-12-08', time: '09:00', repeatDuring: { everyMinutes: 60, until: '12:00' } })).toBe('A one-time schedule runs once.');
    const saved: ScheduleRule = { ...inbox, ends: { kind: 'after', runs: 3, done: 1 } };
    expect(carryDone({ ...inbox, repeatDuring: { everyMinutes: 60, until: '17:00' }, ends: { kind: 'after', runs: 3 } }, saved).ends).toEqual({ kind: 'after', runs: 3, done: 1 });
    expect(ScheduleRuleSchema.safeParse(inbox).success).toBe(true);
  });
});

describe('upcomingRuns and pastRuns (Europe/Brussels)', () => {
  beforeAll(() => useZone('Europe/Brussels'));
  type Item = Parameters<typeof upcomingRuns>[0][number];
  const item = (id: string, rule: ScheduleRule, over: Partial<Item> = {}): Item => ({ id, rule, paused: false, draft: { cwd: `/work/${id}` } as Item['draft'], runs: [], skippedRuns: [], lastRun: null, ...over });
  const times = (list: { scheduleId: string; at: number }[]) => list.map((r) => `${r.scheduleId} ${clock(new Date(r.at))}`);

  it('lists the runs still to come to the end of the 7th day, in order, without paused schedules', () => {
    const list = upcomingRuns([item('a', { kind: 'weekdays', time: '08:00' }), item('b', { kind: 'weekly', days: [1], time: '07:00' }), item('p', { kind: 'daily', time: '06:00' }, { paused: true })], local(2026, 10, 19, 7, 30), 7);
    // Monday 07:00 has passed: only what is still to come.
    expect(times(list)).toEqual(['a 2026-10-19 08:00', 'a 2026-10-20 08:00', 'a 2026-10-21 08:00', 'a 2026-10-22 08:00', 'a 2026-10-23 08:00', 'b 2026-10-26 07:00', 'a 2026-10-26 08:00']);
    expect(list.every((r) => !r.skipped)).toBe(true);
    expect(list[0]!.cwd).toBe('/work/a');
  });

  it('follows the clocks across DST and a month end', () => {
    // 25 October 2026 the clocks go back; 31 October is a month end.
    const list = upcomingRuns([item('a', { kind: 'daily', time: '02:30' }), item('m', { kind: 'monthly', day: 31, time: '10:00' })], local(2026, 10, 24, 12), 7);
    expect(times(list).filter((t) => t.startsWith('a')).slice(0, 3)).toEqual(['a 2026-10-25 02:30', 'a 2026-10-26 02:30', 'a 2026-10-27 02:30']);
    expect(times(list).filter((t) => t.startsWith('m'))).toEqual(['m 2026-10-31 10:00']);
    // November has 30 days: the 31st runs on the 30th.
    expect(times(upcomingRuns([item('m', { kind: 'monthly', day: 31, time: '10:00' })], local(2026, 11, 25), 7))).toEqual(['m 2026-11-30 10:00']);
    // Spring: 02:30 doesn't exist on 29 March, it runs at 03:00.
    expect(times(upcomingRuns([item('a', { kind: 'daily', time: '02:30' })], local(2026, 3, 29, 1), 0))).toEqual(['a 2026-03-29 03:00']);
  });

  it('marks the runs you skipped, and leaves out a one-time run that has passed', () => {
    const skip = new Date(local(2026, 10, 20, 8)).toISOString();
    expect(upcomingRuns([item('a', { kind: 'daily', time: '08:00' }, { skippedRuns: [skip] })], local(2026, 10, 19, 9), 2).map((r) => r.skipped)).toEqual([true, false]);
    expect(upcomingRuns([item('o', { kind: 'once', date: '2026-10-19', time: '08:00' })], local(2026, 10, 19, 9), 7)).toEqual([]);
    expect(oneTimeDone({ kind: 'once', date: '2026-10-19', time: '08:00' }, local(2026, 10, 19, 9))).toBe(true);
    expect(oneTimeDone({ kind: 'once', date: '2026-10-19', time: '08:00' }, local(2026, 10, 19, 7))).toBe(false);
    expect(oneTimeDone({ kind: 'daily', time: '08:00' }, local(2026, 10, 19, 9))).toBe(false);
  });

  it('lists the runs of the last days, newest first, with each result, paused and one-time schedules too', () => {
    const run = (m: number, d: number, h: number, result: 'started' | 'queued' | 'skipped' | 'missed' | 'failed', reason: string | null = null) => ({ at: local(2026, m, d, h), result, sessionId: result === 'started' ? 's1' : null, itemId: null, reason });
    const schedules = [
      item('daily', { kind: 'daily', time: '08:00' }, { runs: [run(10, 19, 8, 'started'), run(10, 18, 8, 'skipped', 'the last run was still working'), run(10, 17, 8, 'missed'), run(10, 11, 8, 'started')] }),
      item('paused', { kind: 'daily', time: '09:00' }, { paused: true, runs: [run(10, 16, 9, 'queued'), run(10, 15, 9, 'skipped', 'Skipped by you')] }),
      // Recorded before schedules kept their runs: only the last run.
      item('once', { kind: 'once', date: '2026-10-19', time: '07:00' }, { lastRun: run(10, 19, 7, 'failed', 'Folder not found') }),
    ];
    const list = pastRuns(schedules, local(2026, 10, 19, 12), 7);
    expect(list.map((r) => [r.scheduleId, clock(new Date(r.at)), r.run.result, r.run.reason])).toEqual([
      ['daily', '2026-10-19 08:00', 'started', null],
      ['once', '2026-10-19 07:00', 'failed', 'Folder not found'],
      ['daily', '2026-10-18 08:00', 'skipped', 'the last run was still working'],
      ['daily', '2026-10-17 08:00', 'missed', null],
      ['paused', '2026-10-16 09:00', 'queued', null],
      ['paused', '2026-10-15 09:00', 'skipped', 'Skipped by you'],
    ]);
  });
});
