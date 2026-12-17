import { githubHint } from './companionWork.ts';
import { describe, expect, it } from 'vitest';
import { lookHold } from './companionLook.ts';
import { doingLine, effectiveAct, wakeRuleNeeds, briefRule, briefStatusLine, briefStep, defaultWork, inQuietHours, newCompanionWork, nextBrief, QUIET_REASON, SUGGESTED_LIMITS, quietEnd, readWork, TOKENS_REASON, usageToday, WAKES_REASON, workFromLook, workHold, workStatus, type CompanionWork } from './companionWork.ts';

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime(); // December 2026: the 7th is a Monday.
const checkIn = (patch: Partial<CompanionWork> = {}): CompanionWork => ({ ...defaultWork('check-in'), ...patch });

describe('workFromLook (migration)', () => {
  it('turns an Off look into On demand, with the default brief kept for later', () => {
    const { work, duty } = workFromLook({ kind: 'off' });
    expect(work.mode).toBe('on-demand');
    expect(work.brief).toEqual({ kind: 'weekdays', time: '08:30' });
    expect(duty).toBeNull();
  });
  it('turns every N hours into Check in, with a duty every N hours', () => {
    const { work, duty } = workFromLook({ kind: 'every', hours: 4 });
    expect(work.mode).toBe('check-in');
    expect(duty).toEqual({ hours: 4 });
  });
  it('turns a look at a time into Check in, with the brief at that rule’s time', () => {
    expect(workFromLook({ kind: 'at', rule: { kind: 'weekly', days: [1, 3], time: '07:15' } }).work.brief).toEqual({ kind: 'weekly', days: [1, 3], time: '07:15' });
    expect(workFromLook({ kind: 'at', rule: { kind: 'daily', time: '09:00' } }).work).toMatchObject({ mode: 'check-in', brief: { kind: 'daily', time: '09:00' } });
    // A rule the day buttons can't make keeps its time, every day.
    expect(workFromLook({ kind: 'at', rule: { kind: 'monthly', day: 1, time: '10:00' } }).work.brief).toEqual({ kind: 'daily', time: '10:00' });
  });
});

describe('defaults', () => {
  it('starts a new companion with no limits, and keeps the suggested ones for when you switch one on', () => {
    for (const mode of ['on-demand', 'check-in', 'proactive'] as const) expect(defaultWork(mode).limits).toEqual({ quiet: null, wakes: null, tokens: null });
    expect(newCompanionWork('proactive').limits).toEqual({ quiet: null, wakes: null, tokens: null });
    expect(SUGGESTED_LIMITS).toEqual({ quiet: { from: '20:00', to: '07:00', weekends: false }, wakes: 6, tokens: 200_000 });
    // A look from before moves over with no limits too.
    expect(workFromLook({ kind: 'every', hours: 4 }).work.limits).toEqual({ quiet: null, wakes: null, tokens: null });
  });
});

describe('readWork', () => {
  it('is lenient: unknown fields fall back one at a time', () => {
    const work = readWork({ mode: 'proactive', brief: { kind: 'weekly', days: [5, 1, 1, 9], time: '08:00' }, events: { 'follow-up': { on: false, threshold: 999, act: 'do' }, 'question-unanswered': { act: 'do' } }, limits: { wakes: 0, tokens: 'lots', quiet: null } });
    expect(work?.mode).toBe('proactive');
    expect(work?.brief).toEqual({ kind: 'weekly', days: [1, 5], time: '08:00' });
    expect(work?.events['follow-up']).toEqual({ on: false, threshold: 168, act: 'do' });
    // Remind once has no Do it.
    expect(work?.events['question-unanswered'].act).toBe('tell');
    // A limit that isn't a number is no limit, never a hidden default.
    expect(work?.limits).toEqual({ quiet: null, wakes: 1, tokens: null });
  });
  it('keeps no limit as no limit, and reads limits that are missing as off', () => {
    expect(readWork({ mode: 'check-in', limits: { quiet: null, wakes: null, tokens: null } })?.limits).toEqual({ quiet: null, wakes: null, tokens: null });
    expect(readWork({ mode: 'check-in' })?.limits).toEqual({ quiet: null, wakes: null, tokens: null });
    expect(readWork({ mode: 'check-in', limits: { quiet: { from: '22:00', to: '06:00', weekends: true }, wakes: 3, tokens: 50_000 } })?.limits).toEqual({ quiet: { from: '22:00', to: '06:00', weekends: true }, wakes: 3, tokens: 50_000 });
  });
  it('is null for anything that isn’t a setting', () => {
    expect(readWork(null)).toBeNull();
    expect(readWork({ mode: 'sometimes' })).toBeNull();
  });
});

describe('briefRule', () => {
  it('makes every day, weekdays or some days', () => {
    expect(briefRule([0, 1, 2, 3, 4, 5, 6], '08:30').kind).toBe('daily');
    expect(briefRule([5, 4, 3, 2, 1], '08:30').kind).toBe('weekdays');
    expect(briefRule([1], '08:30')).toEqual({ kind: 'weekly', days: [1], time: '08:30' });
  });
});

describe('the next brief', () => {
  it('is the rule’s next time after the last brief, none On demand', () => {
    const work = checkIn();
    expect(nextBrief(work, at(10, 8, 31), at(1, 0), null)).toBe(at(11, 8, 30));
    // Friday's brief, then Monday's.
    expect(nextBrief(work, at(11, 8, 31), at(1, 0), null)).toBe(at(14, 8, 30));
    expect(nextBrief(defaultWork('on-demand'), null, at(1, 0), null)).toBeNull();
  });
  it('waits for quiet hours to end', () => {
    const work = checkIn({ brief: { kind: 'daily', time: '06:00' }, limits: { quiet: { from: '22:00', to: '07:00', weekends: false }, wakes: 6, tokens: 200_000 } });
    expect(nextBrief(work, at(10, 8), at(1, 0), null)).toBe(at(11, 7));
  });
  it('after a skip, is the time after the one skipped; a wait for quiet hours is no skip', () => {
    const work = checkIn();
    expect(nextBrief(work, at(9, 8, 31), at(1, 0), { at: at(10, 8, 30), reason: 'Do not disturb is on.' })).toBe(at(11, 8, 30));
    expect(nextBrief(work, at(9, 8, 31), at(1, 0), { at: at(10, 8, 30), reason: QUIET_REASON })).toBe(at(10, 8, 30));
  });
});

describe('briefStep', () => {
  const state = { last: at(9, 8, 30), since: at(1, 0), skip: null, held: null, running: false };
  it('runs once when due, and only the first one after the computer slept through several', () => {
    expect(briefStep(checkIn(), state, at(10, 8, 30)).kind).toBe('run');
    // Asleep from Wednesday to Friday: one brief runs, then the next is Monday's.
    expect(briefStep(checkIn(), state, at(11, 12)).kind).toBe('run');
    expect(nextBrief(checkIn(), at(11, 12), at(1, 0), null)).toBe(at(14, 8, 30));
  });
  it('skips under Do not disturb, and waits (to run late) under quiet hours', () => {
    expect(briefStep(checkIn(), { ...state, held: 'Do not disturb is on.' }, at(10, 8, 31))).toEqual({ kind: 'skip', due: at(10, 8, 30), reason: 'Do not disturb is on.' });
    expect(briefStep(checkIn(), { ...state, held: QUIET_REASON }, at(10, 8, 31))).toEqual({ kind: 'wait', due: at(10, 8, 30), reason: QUIET_REASON });
    // Once quiet hours end, the same brief runs.
    expect(briefStep(checkIn(), { ...state, skip: { at: at(10, 8, 30), reason: QUIET_REASON } }, at(10, 9)).kind).toBe('run');
  });
  it('does nothing On demand', () => {
    expect(briefStep(defaultWork('on-demand'), state, at(10, 9)).kind).toBe('none');
  });
});

describe('holds', () => {
  const limits = { quiet: { from: '20:00', to: '07:00', weekends: true }, wakes: 6, tokens: 200_000 };
  const free = { wakes: 0, tokens: 0 };
  it('keeps the look’s holds first: paused, Do not disturb, a usage limit', () => {
    const held = lookHold({ paused: false, dnd: true, limited: false, hasSession: true, running: false });
    expect(workHold({ held, limits, used: free, kind: 'brief', now: at(10, 10) })).toBe('Do not disturb is on.');
  });
  it('holds in quiet hours, across midnight and on weekends', () => {
    expect(inQuietHours(limits.quiet, at(10, 23))).toBe(true);
    expect(inQuietHours(limits.quiet, at(10, 6, 59))).toBe(true);
    expect(inQuietHours(limits.quiet, at(10, 7))).toBe(false);
    expect(inQuietHours(limits.quiet, at(12, 12))).toBe(true); // Saturday
    expect(workHold({ held: null, limits, used: free, kind: 'event', now: at(10, 23) })).toBe(QUIET_REASON);
    expect(quietEnd(limits.quiet, at(10, 23))).toBe(at(11, 7));
  });
  it('holds at the token cap for every kind, and at the wake-up cap for events and duties only', () => {
    expect(workHold({ held: null, limits, used: { wakes: 0, tokens: 200_000 }, kind: 'brief', now: at(10, 10) })).toBe(TOKENS_REASON);
    expect(workHold({ held: null, limits, used: { wakes: 6, tokens: 0 }, kind: 'event', now: at(10, 10) })).toBe(WAKES_REASON);
    expect(workHold({ held: null, limits, used: { wakes: 6, tokens: 0 }, kind: 'duty', now: at(10, 10) })).toBe(WAKES_REASON);
    expect(workHold({ held: null, limits, used: { wakes: 6, tokens: 0 }, kind: 'brief', now: at(10, 10) })).toBeNull();
  });
  it('never holds on a limit that is off: no quiet hours, no wake-up cap, no token cap', () => {
    const none = { quiet: null, wakes: null, tokens: null };
    const lots = { wakes: 500, tokens: 50_000_000 };
    expect(inQuietHours(none.quiet, at(10, 23))).toBe(false);
    expect(quietEnd(none.quiet, at(10, 23))).toBe(at(10, 23));
    for (const kind of ['brief', 'event', 'duty'] as const) expect(workHold({ held: null, limits: none, used: lots, kind, now: at(12, 23) })).toBeNull();
    // One limit off leaves the others on.
    expect(workHold({ held: null, limits: { ...none, wakes: 6 }, used: lots, kind: 'event', now: at(10, 10) })).toBe(WAKES_REASON);
    expect(workHold({ held: null, limits: { ...none, tokens: 200_000 }, used: lots, kind: 'brief', now: at(10, 10) })).toBe(TOKENS_REASON);
  });
  it('counts today’s wake-ups and tokens', () => {
    const runs = [
      { at: at(9, 23), kind: 'event' as const, tokens: 5_000 },
      { at: at(10, 8, 30), kind: 'brief' as const, tokens: 22_000 },
      { at: at(10, 9), kind: 'event' as const, tokens: 3_000 },
      { at: at(10, 10), kind: 'duty' as const, tokens: null },
      { at: at(10, 11), kind: 'try' as const, tokens: 9_000 },
    ];
    expect(usageToday(runs, at(10, 12))).toEqual({ wakes: 2, tokens: 34_000 });
  });
});

describe('lines', () => {
  it('says the mode and the next brief', () => {
    expect(workStatus(defaultWork('proactive'), at(11, 8, 30), at(10, 15))).toEqual({ mode: 'Proactive', next: 'next brief tomorrow 08:30' });
  });
  it('says how the last brief went, or why it was skipped', () => {
    expect(briefStatusLine({ last: { at: at(10, 8, 30), cards: 3, tokens: 22_000, error: null }, skip: null }, at(10, 12))).toBe('Last brief today 08:30 · 3 cards · 22k tokens');
    expect(briefStatusLine({ last: { at: at(9, 8, 30), cards: 3, tokens: 22_000, error: null }, skip: { at: at(10, 8, 30), reason: 'Do not disturb is on.' , waiting: false } }, at(10, 12))).toBe('Skipped today: Do not disturb was on.');
    expect(briefStatusLine({ last: null, skip: null }, at(10, 12))).toBe('No brief yet');
  });
});

describe('Wakes on: the Check in lock and the rule hint', () => {
  it('makes every event Tell me under Check in, whatever it is set to', () => {
    expect(effectiveAct('check-in', { act: 'do' })).toBe('tell');
    expect(effectiveAct('proactive', { act: 'do' })).toBe('do');
    expect(effectiveAct('proactive', { act: 'tell' })).toBe('tell');
    expect(effectiveAct('on-demand', { act: 'do' })).toBe('tell');
  });
  it('says what Do it does in short', () => {
    expect(doingLine('follow-up', {})).toBe('→ push to dev');
    expect(doingLine('beta-commits', { computer: 'mystic' })).toBe('→ release a beta on mystic');
    expect(doingLine('question-unanswered', {})).toBeNull();
  });
  it('names the rules Do it needs that are not on Allow in all projects', () => {
    expect(wakeRuleNeeds('follow-up', 'do', [])).toEqual(['message_session']);
    expect(wakeRuleNeeds('follow-up', 'do', [{ tool: 'message_session', projectRoot: null, choice: 'allow' }])).toEqual([]);
    // Allowed in one project only is not enough for an event about any of them.
    expect(wakeRuleNeeds('follow-up', 'do', [{ tool: 'message_session', projectRoot: '/app', choice: 'allow' }])).toEqual(['message_session']);
    expect(wakeRuleNeeds('automation-failed', 'do', [{ tool: 'check_trigger_now', projectRoot: null, choice: 'allow' }])).toEqual(['run_schedule_now']);
    expect(wakeRuleNeeds('follow-up', 'tell', [])).toEqual([]);
  });
});

describe('New companion’s last step', () => {
  it('starts on Check in with the brief on weekdays at 08:30', async () => {
    const { NEW_COMPANION_MODE, newCompanionWork } = await import('./companionWork.ts');
    expect(NEW_COMPANION_MODE).toBe('check-in');
    expect(newCompanionWork(NEW_COMPANION_MODE)).toMatchObject({ mode: 'check-in', brief: { kind: 'weekdays', time: '08:30' } });
    expect(newCompanionWork('proactive', { kind: 'weekly', days: [1, 3], time: '07:45' })).toMatchObject({ mode: 'proactive', brief: { kind: 'weekly', days: [1, 3], time: '07:45' } });
  });
});

describe('githubHint', () => {
  it('names the repositories first, with one command for each question, and never says to search everywhere', () => {
    const hint = githubHint({ repos: ['icefirestudios/pointfire-translator-express', 'estruyf/app'], readAll: false });
    expect(hint).toMatch(/^GitHub: use only these repositories: icefirestudios\/pointfire-translator-express, estruyf\/app\./);
    expect(hint).toContain('Every other repository is refused');
    for (const command of ['gh pr list --repo icefirestudios/pointfire-translator-express --state open', '--search "review-requested:@me"', 'gh issue list --repo icefirestudios/pointfire-translator-express --search "comments:0"']) expect(hint).toContain(command);
    expect(hint).not.toContain('gh search');
  });
  it('says there is nothing to check without a repository, and gives no command', () => {
    const hint = githubHint({ repos: [], readAll: false });
    expect(hint).toContain('None of your projects has a GitHub repository');
    expect(hint).toContain('Do not look in other repositories');
    expect(hint).not.toContain('--repo');
  });
  it('lets it read others under All I can access, and change only its own', () => {
    const hint = githubHint({ repos: ['estruyf/app'], readAll: true });
    expect(hint).toContain('You may read other repositories when the task needs them, but change nothing outside yours');
    expect(hint).not.toContain('is refused');
  });
});
