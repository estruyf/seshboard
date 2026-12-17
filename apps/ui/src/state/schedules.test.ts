import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { nextRuns, runsOnOptions, type ScheduleComputers, type Schedule, type ScheduleLastRun, type ScheduleRule } from '@seshboard/protocol/client';
import { askText, goneLine, oldComputers, ONLY_HERE, runningHere, runsOnLine, formOf, formProblem, inOneHour, lastRunLine, newForm, nextRunLine, ruleOf, scheduleLabel, runsNote, toggleDay, untilAfter } from './schedules.ts';

const savedTz = process.env.TZ;
beforeAll(() => {
  process.env.TZ = 'Europe/Brussels';
});
afterAll(() => {
  if (savedTz === undefined) delete process.env.TZ;
  else process.env.TZ = savedTz;
});

const local = (m: number, d: number, h = 0, min = 0) => new Date(2026, m - 1, d, h, min).getTime();
// Monday 19 October 2026, 10:00.
const NOW = local(10, 19, 10);
const schedule = (over: Partial<Schedule> = {}): Schedule => ({
  id: 'a',
  name: 'Review open pull requests',
  runsOn: null,
  draft: { cwd: '/work/web', prompt: 'Review them', attachments: [], typed: null, context: [], model: null, effort: null, permissionMode: 'default', workspace: 'current', baseRef: 'fresh', branch: null, profileId: null, autoStart: false },
  rule: { kind: 'weekdays', time: '08:00' },
  missed: 'run',
  paused: false,
  pausedReason: null,
  lastRun: null,
  runs: [],
  skippedRuns: [],
  createdAt: 0,
  updatedAt: 0,
  ...over,
});
const last = (over: Partial<ScheduleLastRun>): ScheduleLastRun => ({ at: local(10, 19, 8), result: 'started', sessionId: 's1', itemId: null, reason: null, ...over });

describe('schedule rows', () => {
  it('say how the last run went, for every result', () => {
    expect(lastRunLine(schedule(), NOW)).toBeNull();
    expect(lastRunLine(schedule({ lastRun: last({}) }), NOW)).toEqual({ text: 'Last: Mon 19 Oct', tone: 'muted', sessionId: 's1', check: true });
    expect(lastRunLine(schedule({ lastRun: last({ result: 'queued', sessionId: null, reason: 'at the focus limit' }) }), NOW)).toEqual({ text: 'Queued Mon 08:00: at the focus limit', tone: 'muted' });
    expect(lastRunLine(schedule({ lastRun: last({ result: 'skipped', at: local(10, 19, 9, 30), reason: 'the last run was still working' }) }), NOW)).toEqual({
      text: 'Skipped Mon 09:30: the last run was still working',
      tone: 'caution',
      sessionId: 's1',
    });
    expect(lastRunLine(schedule({ lastRun: last({ result: 'missed', at: local(10, 19, 8, 45), sessionId: null }) }), NOW)).toEqual({ text: 'Missed Mon 08:45', tone: 'caution' });
    expect(lastRunLine(schedule({ lastRun: last({ result: 'failed', sessionId: null, reason: 'Folder not found' }) }), NOW)).toEqual({ text: 'Folder not found', tone: 'caution' });
    expect(lastRunLine(schedule({ lastRun: last({ result: 'failed', sessionId: null, reason: 'Worktrees need a git repository' }) }), NOW)!.text).toBe("Didn't start Mon 08:00: Worktrees need a git repository");
  });

  it('say when the next run is, or that it is paused', () => {
    expect(nextRunLine(schedule(), NOW)).toEqual({ text: 'Next: Tomorrow 08:00', tone: 'muted' });
    expect(nextRunLine(schedule({ rule: { kind: 'weekly', days: [1], time: '09:30' } }), NOW)).toEqual({ text: 'Next: Mon 26 Oct 09:30', tone: 'muted' });
    expect(nextRunLine(schedule({ paused: true }), NOW)).toEqual({ text: 'Paused', tone: 'caution' });
    expect(nextRunLine(schedule({ paused: true, pausedReason: 'Project removed' }), NOW)!.text).toBe('Paused · Project removed');
    expect(nextRunLine(schedule({ rule: { kind: 'daily', time: '08:00', ends: { kind: 'after', runs: 3, done: 3 } } }), NOW)).toEqual({ text: 'Ended', tone: 'muted' });
    expect(nextRunLine(schedule({ rule: { kind: 'daily', time: '08:00', ends: { kind: 'date', date: '2026-10-18' } } }), NOW)).toEqual({ text: 'Ended', tone: 'muted' });
  });

  it('read out the whole row', () => {
    expect(scheduleLabel(schedule({ lastRun: last({}) }), NOW)).toBe('Review open pull requests, weekdays at 08:00, next tomorrow at 08:00, last run Monday 19 October finished');
    expect(scheduleLabel(schedule({ lastRun: last({}) }), NOW, 'working')).toMatch(/last run Monday 19 October working$/);
    expect(scheduleLabel(schedule({ paused: true, pausedReason: 'Folder not found' }), NOW)).toBe('Review open pull requests, weekdays at 08:00, paused, folder not found');
    expect(scheduleLabel(schedule({ lastRun: last({ result: 'missed' }) }), NOW)).toMatch(/last run Monday 19 October missed$/);
  });
});

describe('the schedule dialog', () => {
  it('starts on Monday to Friday at 08:00 with today as the week day and month day', () => {
    expect(newForm('Standup', NOW)).toEqual({ name: 'Standup', repeat: 'weekdays', days: [1], every: 1, from: '2026-10-19', keepFrom: false, monthMode: 'day', monthDay: '19', nth: 1, weekday: 'workday', date: '2026-10-19', time: '08:00', during: false, duringEvery: 120, duringUntil: '17:00', ends: 'never', endDate: '2026-11-19', endRuns: 10, missed: 'run' });
  });

  it('makes the new rules from its fields, and reads them back', () => {
    const form = { ...newForm('Report', NOW), time: '10:00' };
    expect(ruleOf({ ...form, repeat: 'weekly', days: [4], every: 2, from: '2026-10-22' })).toEqual({ kind: 'weekly', days: [4], every: 2, from: '2026-10-22', time: '10:00' });
    expect(ruleOf({ ...form, repeat: 'monthly', monthMode: 'last' })).toEqual({ kind: 'monthly', day: -1, time: '10:00' });
    const nth = ruleOf({ ...form, repeat: 'monthly', monthMode: 'nth', nth: -1, weekday: 5, ends: 'after', endRuns: 6 });
    expect(nth).toEqual({ kind: 'monthlyNth', nth: -1, weekday: 5, time: '10:00', ends: { kind: 'after', runs: 6 } });
    expect(ruleOf({ ...form, repeat: 'daily', ends: 'date', endDate: '2027-06-30' })).toEqual({ kind: 'daily', time: '10:00', ends: { kind: 'date', date: '2027-06-30' } });
    const inbox = ruleOf({ ...form, repeat: 'weekdays', time: '09:00', during: true, duringEvery: 60, duringUntil: '12:00' });
    expect(inbox).toEqual({ kind: 'weekdays', time: '09:00', repeatDuring: { everyMinutes: 60, until: '12:00' } });
    expect(formOf({ name: 'Inbox', rule: inbox, missed: 'run' } as unknown as Parameters<typeof formOf>[0], NOW)).toMatchObject({ during: true, duringEvery: 60, duringUntil: '12:00' });
    // Once never ends, and runs once.
    expect(ruleOf({ ...form, repeat: 'once', during: true })).toEqual({ kind: 'once', date: form.date, time: '10:00' });
    expect(ruleOf({ ...form, repeat: 'once', ends: 'after' })).toEqual({ kind: 'once', date: form.date, time: '10:00' });
    const back = formOf({ name: 'Report', rule: nth, missed: 'run' } as unknown as Parameters<typeof formOf>[0], NOW);
    expect(back).toMatchObject({ repeat: 'monthly', monthMode: 'nth', nth: -1, weekday: 5, ends: 'after', endRuns: 6 });
    expect(formProblem({ ...form, repeat: 'daily', ends: 'date', endDate: '2026-10-18' }, NOW)).toBe('It ends before its next run.');
    // An until time at or before the first run can't be saved.
    expect(formProblem({ ...form, repeat: 'daily', time: '17:00', during: true, duringUntil: '17:00' }, NOW)).toBe('Pick an until time after the first run.');
    expect(formProblem({ ...form, repeat: 'daily', time: '18:00', during: true, duringUntil: '17:00' }, NOW)).toBe('Pick an until time after the first run.');
  });

  it('saves an ended schedule whose end date stays, and says when a lower number ends it at once', () => {
    const rule: ScheduleRule = { kind: 'daily', time: '08:00', ends: { kind: 'date', date: '2026-10-18' } };
    const form = formOf(schedule({ rule }), NOW);
    expect(formProblem({ ...form, name: 'Renamed' }, NOW, rule)).toBeNull();
    expect(formProblem({ ...form, endDate: '2026-10-17' }, NOW, rule)).toBe('It ends before its next run.');
    expect(runsNote({ kind: 'daily', time: '08:00', ends: { kind: 'after', runs: 6, done: 2 } })).toBe('4 left');
    expect(runsNote({ kind: 'daily', time: '08:00', ends: { kind: 'after', runs: 2, done: 2 } })).toBe('It has already run 2 times, so it ends now.');
    expect(runsNote({ kind: 'daily', time: '08:00', ends: { kind: 'after', runs: 1, done: 1 } })).toBe('It has already run once, so it ends now.');
    expect(runsNote({ kind: 'daily', time: '08:00', ends: { kind: 'after', runs: 6 } })).toBeNull();
  });

  it('moves the until time past the first run when Repeat during the day is ticked', () => {
    expect(untilAfter('09:00', '17:00')).toBe('17:00');
    expect(untilAfter('18:00', '17:00')).toBe('20:00');
    expect(untilAfter('17:00', '17:00')).toBe('19:00');
    expect(untilAfter('22:30', '17:00')).toBe('23:59');
    expect(untilAfter('23:50', '17:00')).toBe('23:59');
  });

  it('keeps a weekly rule\'s start date through an edit, also at every week', () => {
    const rule: ScheduleRule = { kind: 'weekly', days: [1], from: '2027-03-01', time: '08:00' };
    const form = formOf(schedule({ rule }), NOW);
    expect(form.keepFrom).toBe(true);
    expect(ruleOf(form)).toEqual(rule);
    expect(ruleOf({ ...form, every: 2 })).toEqual({ ...rule, every: 2 });
    // A new every-week schedule still has none.
    expect(ruleOf({ ...newForm('x', NOW), repeat: 'weekly' })).not.toHaveProperty('from');
  });

  it('makes the rule from its fields, and keeps them for another repeat', () => {
    const form = { ...newForm('Standup', NOW), days: [4, 1], monthDay: '31', time: '09:30' };
    expect(ruleOf({ ...form, repeat: 'weekly' })).toEqual({ kind: 'weekly', days: [1, 4], time: '09:30' });
    expect(ruleOf({ ...form, repeat: 'monthly' })).toEqual({ kind: 'monthly', day: 31, time: '09:30' });
    expect(ruleOf({ ...form, repeat: 'daily' })).toEqual({ kind: 'daily', time: '09:30' });
    expect(formOf(schedule({ rule: { kind: 'monthly', day: 1, time: '10:00' }, missed: 'skip' }), NOW)).toMatchObject({ repeat: 'monthly', monthDay: '1', time: '10:00', missed: 'skip', days: [1] });
  });

  it('makes a one-time rule an hour from now', () => {
    const form = { ...newForm('Standup', NOW), repeat: 'once' as const, ...inOneHour(NOW) };
    const rule = ruleOf(form);
    expect(rule).toMatchObject({ kind: 'once', date: form.date, time: form.time });
    expect(nextRuns(rule, NOW, 3)).toHaveLength(1);
    expect(nextRunLine(schedule({ rule }), NOW)?.text).toMatch(/^Next: /);
    expect(nextRunLine(schedule({ rule }), nextRuns(rule, NOW, 1)[0]!.getTime() + 1)).toEqual({ text: 'Done', tone: 'muted' });
    expect(formOf(schedule({ rule }), NOW)).toMatchObject({ repeat: 'once', date: form.date, time: form.time });
  });

  it('says what is missing before it saves', () => {
    const form = newForm('Standup', NOW);
    expect(formProblem(form, NOW)).toBeNull();
    expect(formProblem({ ...form, name: '  ' }, NOW)).toBe('Give it a name.');
    expect(formProblem({ ...form, repeat: 'weekly', days: [] }, NOW)).toBe('Pick at least one day.');
    expect(formProblem({ ...form, repeat: 'monthly', monthDay: '32' }, NOW)).toBe('Pick a day from 1 to 31.');
    expect(formProblem({ ...form, repeat: 'monthly', monthDay: 'x' }, NOW)).toBe('Pick a day from 1 to 31.');
    expect(formProblem({ ...form, time: '' }, NOW)).toBe('Pick a time.');
    // Once: a date and time still to come.
    const once = { ...form, repeat: 'once' as const, ...inOneHour(NOW) };
    expect(formProblem(once, NOW)).toBeNull();
    expect(formProblem({ ...once, date: '2020-01-01' }, NOW)).toBe('Pick a time that is still to come.');
    expect(formProblem({ ...once, date: '' }, NOW)).toBe('Pick a date.');
    expect(toggleDay([1, 4], 4)).toEqual([1]);
    expect(toggleDay([1], 3)).toEqual([1, 3]);
  });
});

describe('where a schedule runs', () => {
  const mac = { kind: 'device' as const, id: 'mac', name: 'MacBook' };
  const pc = { kind: 'device' as const, id: 'pc', name: 'old name' };
  const computers = (over: Partial<ScheduleComputers> = {}): ScheduleComputers => ({ ...ONLY_HERE, self: { id: 'mac', name: 'MacBook' }, synced: true, pulledAt: NOW, others: [{ id: 'pc', name: 'involv-elio', lastSyncedAt: NOW - 60_000, old: false }], folders: ['/work/web'], ...over });

  it('says which other computer runs it, in place of the next run, and by its name now', () => {
    const theirs = schedule({ runsOn: pc });
    const c = computers({ elsewhere: ['a'] });
    expect(nextRunLine(theirs, NOW, c)).toEqual({ text: 'Runs on involv-elio', tone: 'muted' });
    expect(scheduleLabel(theirs, NOW, null, c)).toContain('runs on involv-elio');
    expect(scheduleLabel(theirs, NOW, null, c)).not.toContain('next ');
    expect(runningHere([theirs], c)).toEqual([]);
    expect(nextRunLine({ ...theirs, paused: true }, NOW, c)?.text).toBe('Paused');
    expect(runsOnLine(schedule({ runsOn: mac }), computers())).toBeNull();
    expect(runsOnLine(schedule({ runsOn: { kind: 'every' } }), computers())).toBe('Runs on every computer');
    expect(runsOnLine(schedule({ runsOn: mac }), computers({ elsewhere: ['a'], moving: ['a'] }))).toBe('Runs on MacBook from the next sync');
  });

  it('says so when its computer was not seen for days and missed runs', () => {
    const theirs = schedule({ runsOn: pc, rule: { kind: 'daily', time: '08:00' } });
    const away = (hours: number, more: Partial<ScheduleComputers> = {}) => computers({ elsewhere: ['a'], others: [{ id: 'pc', name: 'mystic', lastSyncedAt: NOW - hours * 3_600_000, old: false }], ...more });
    expect(goneLine(theirs, away(72), NOW)).toBe('Runs on mystic, which was last seen 3 days ago');
    // Nothing was due since, or this computer is the one that is offline.
    expect(goneLine(theirs, away(1.5), NOW)).toBeNull();
    expect(goneLine(theirs, away(72, { pulledAt: NOW - 72 * 3_600_000 }), NOW)).toBeNull();
    expect(goneLine({ ...theirs, paused: true }, away(72), NOW)).toBeNull();
    expect(goneLine(theirs, computers({ others: [] }), NOW)).toBe('Runs on old name, which is no longer in the sync');
  });

  it('asks once for all that are not clear', () => {
    expect(askText(computers({ ask: { ids: ['a', 'b', 'c'], twice: 4 } }), ['A', 'B', 'C'])).toEqual({ title: 'These 3 schedules run on 2 computers. Where should they run?', detail: 'A, B, C. They ran more than once at the same time 4 times.' });
    expect(askText(computers({ ask: { ids: ['a'], twice: 0 } }), ['A'])).toEqual({ title: '“A” runs on 2 computers. Where should it run?', detail: '' });
    expect(askText(computers(), [])).toBeNull();
    // Synced here again, and waiting for the answer.
    const waits = computers({ ask: { ids: ['a'], twice: 0 }, elsewhere: ['a'] });
    expect(askText(waits, ['A'])).toEqual({ title: 'Where should “A” run?', detail: 'It doesn’t run on this computer until you pick one.' });
    expect(nextRunLine(schedule({ id: 'a', runsOn: null }), NOW, waits)).toEqual({ text: 'Not run here until you pick a computer', tone: 'muted' });
    expect(askText(computers({ ask: { ids: ['a', 'b'], twice: 3 }, elsewhere: ['b'] }), ['A', 'B'])).toEqual({ title: 'Where should these 2 schedules run?', detail: 'A, B. Some don’t run on this computer until you pick one.' });
    const old = computers({ others: [{ id: 'pc', name: 'involv-elio', lastSyncedAt: NOW, old: true }] });
    expect(oldComputers([schedule({ runsOn: mac })], old)).toEqual(['involv-elio']);
    expect(oldComputers([], old)).toEqual([]);
  });

  it('offers the computers that sync its project, and none without one', () => {
    expect(runsOnOptions(computers(), '/work/web').map((o) => o.label)).toEqual(['MacBook (this computer)', 'involv-elio', 'Every computer']);
    expect(runsOnOptions(computers(), '/work/other')).toEqual([]);
    expect(runsOnOptions(computers({ synced: false }), '/work/web')).toEqual([]);
    expect(runsOnOptions(computers(), '/work/web', null)[0]).toMatchObject({ value: 'keep', runsOn: null });
    // One that left the sync is still where it runs, until you move it.
    expect(runsOnOptions(computers({ others: [] }), '/work/web', pc).map((o) => o.value)).toEqual(['mac', 'pc', 'every']);
  });
});
