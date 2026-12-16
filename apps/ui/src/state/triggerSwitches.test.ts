import { describe, expect, it } from 'vitest';
import type { AutomationSwitch, Trigger, TriggerLookResult } from '@seshboard/protocol/client';
import {
  capPatch,
  clampHighSlots,
  highSlotsMax,
  asksOnTurnOn,
  backOnLine,
  countTriggers,
  defaultRuns,
  dueLine,
  dueClock,
  durationWords,
  endQuiet,
  heldBy,
  isQuiet,
  lookLine,
  needsYouReason,
  offAmong,
  offUntilFor,
  projectOffCopy,
  QUIET_ALL,
  QUIET_MS,
  quietToastText,
  railState,
  railTip,
  resumeFor,
  runState,
  schedulesOffTitle,
  placesTitle,
  afterPauseDefaultWords,
  afterPauseDetail,
  hoursDetail,
  DEFAULT_TRIGGER_SETTINGS,
  effectiveAfterPause,
  ownAfterPause,
  ownChoiceLine,
  questionDecides,
  runAfter,
  resumeToastText,
  splitUndoResume,
  startQuiet,
  turnedElsewhereLine,
  SCHEDULES_ELSEWHERE_LINE,
  undoOff,
  undoResumeNote,
  underAny,
  underPlace,
  summaryParts,
  summaryText,
  SWITCH_ON,
  turnOnTitle,
  untilClock,
  whyNotRunning,
  type SwitchState,
} from './triggerSwitches.ts';

const ACME = '/dev/acme';
const DOCS = '/dev/docs';
const trigger = (over: Partial<Trigger> = {}): Trigger =>
  ({ id: 't1', projectRoot: ACME, name: 'CI fails on main', paused: false, pausedReason: null, failures: 0, lastError: null, blockedUntil: null, lastCheckedAt: null, ...over }) as Trigger;
const off = (over: Partial<AutomationSwitch> = {}): AutomationSwitch => ({ on: false, offSince: 1000, offUntil: null, ...over });
const on: SwitchState = { global: SWITCH_ON, projects: [] };
const allOff: SwitchState = { global: off(), projects: [] };
const docsOff: SwitchState = { global: SWITCH_ON, projects: [{ root: DOCS, switch: off() }] };
// 2026-12-01 11:00 local.
const NOW = new Date(2026, 11, 1, 11, 0, 0).getTime();

describe('why a trigger does not run', () => {
  it('says nothing while it runs', () => {
    expect(runState(trigger(), on)).toBe('running');
    expect(whyNotRunning(trigger(), on)).toBeNull();
  });

  it('names the switch that is off, all triggers before the project', () => {
    expect(whyNotRunning(trigger(), allOff)).toBe('Off: all triggers are off');
    expect(whyNotRunning(trigger({ projectRoot: DOCS }), docsOff)).toBe('Off: triggers of this project are off');
    expect(whyNotRunning(trigger({ projectRoot: DOCS }), { global: off(), projects: docsOff.projects })).toBe('Off: all triggers are off');
    expect(heldBy(docsOff, ACME)).toBeNull();
    expect(heldBy(docsOff, DOCS)).toEqual({ kind: 'project', root: DOCS });
  });

  it('says a paused trigger is paused, whatever the switches above say, and who paused it', () => {
    expect(whyNotRunning(trigger({ paused: true }), allOff)).toBe('Paused');
    expect(whyNotRunning(trigger({ paused: true, pausedReason: 'gh is signed out.' }), on)).toBe('Paused by Seshboard: gh is signed out');
    // An import's note is not Seshboard stopping it.
    expect(whyNotRunning(trigger({ paused: true, pausedReason: 'Imported from a backup' }), on)).toBe('Paused: Imported from a backup');
  });
});

describe('what needs you', () => {
  it('is a trigger Seshboard paused, one whose checks fail, and one GitHub slowed down', () => {
    expect(needsYouReason(trigger(), NOW)).toBeNull();
    expect(needsYouReason(trigger({ paused: true }), NOW)).toBeNull();
    expect(needsYouReason(trigger({ paused: true, pausedReason: 'gh is signed out' }), NOW)).toBe('Paused by Seshboard: gh is signed out');
    expect(needsYouReason(trigger({ failures: 1, lastError: 'gh: not found.' }), NOW)).toBe('The last check failed: gh: not found');
    expect(needsYouReason(trigger({ failures: 3 }), NOW)).toBe('The last 3 checks failed');
    expect(needsYouReason(trigger({ blockedUntil: NOW + 1 }), NOW)).toBe('GitHub asked to slow down');
    expect(needsYouReason(trigger({ blockedUntil: NOW - 1 }), NOW)).toBeNull();
  });
});

describe('the summary and the rail', () => {
  const list = [trigger({ id: 'a' }), trigger({ id: 'b' }), trigger({ id: 'c', paused: true }), trigger({ id: 'd', paused: true, pausedReason: 'gh is signed out' }), trigger({ id: 'e', projectRoot: DOCS })];

  it('counts what runs, what is paused, what a switch holds and what needs you', () => {
    expect(countTriggers(list, docsOff, NOW)).toEqual({ total: 5, on: 2, paused: 2, pausedByYou: 1, pausedBySeshboard: 1, off: 1, needsYou: 1 });
    expect(countTriggers([], on, NOW)).toEqual({ total: 0, on: 0, paused: 0, pausedByYou: 0, pausedBySeshboard: 0, off: 0, needsYou: 0 });
    // An import's pause waits for you, like your own.
    expect(countTriggers([trigger({ paused: true, pausedReason: 'Imported. Check it, then resume.' })], on, NOW)).toMatchObject({ pausedByYou: 1, pausedBySeshboard: 0 });
  });

  it('writes the line under the title', () => {
    const counts = countTriggers(list, on, NOW);
    expect(summaryText(summaryParts(counts, SWITCH_ON))).toBe('3 on · 2 paused · 1 needs you');
    expect(summaryParts(counts, SWITCH_ON).at(-1)).toEqual({ text: '1 needs you', tone: 'warn' });
    expect(summaryText(summaryParts(countTriggers(list, docsOff, NOW), SWITCH_ON))).toBe('2 on · 2 paused · 1 off · 1 needs you');
    expect(summaryText(summaryParts({ ...counts, needsYou: 3 }, SWITCH_ON))).toBe('3 on · 2 paused · 3 need you');
    // When they are back on is said once, beside the switch, not here too.
    expect(summaryText(summaryParts(counts, off({ offUntil: new Date(2026, 11, 1, 14, 0).getTime() })))).toBe('All off');
    expect(summaryText(summaryParts(countTriggers([], on, NOW), SWITCH_ON))).toBe('No triggers yet');
  });

  it('marks the rail off while all triggers are off, and with a dot while one needs you', () => {
    expect(railState(countTriggers(list, on, NOW), SWITCH_ON)).toEqual({ off: false, attention: true });
    expect(railState(countTriggers([trigger()], on, NOW), off())).toEqual({ off: true, attention: false });
  });

  it('words the rail tooltip', () => {
    expect(railTip(countTriggers(list, on, NOW), SWITCH_ON, NOW)).toBe('Triggers on · 3 on, 2 paused · 1 needs you');
    expect(railTip(countTriggers([trigger()], on, NOW), SWITCH_ON, NOW)).toBe('Triggers on · 1 on');
    expect(railTip(countTriggers([], on, NOW), SWITCH_ON, NOW)).toBe('Triggers on · none yet');
    expect(railTip(countTriggers(list, allOff, NOW), allOff.global, NOW)).toBe('Triggers off');
    expect(railTip(countTriggers(list, allOff, NOW), off({ offUntil: new Date(2026, 11, 1, 14, 0).getTime() }), NOW)).toBe('Triggers off until 14:00');
  });
});

describe('off for a while', () => {
  it('turns on again an hour later, or the next morning, or never', () => {
    expect(offUntilFor('hour', NOW)).toBe(NOW + 3_600_000);
    expect(offUntilFor('manual', NOW)).toBeNull();
    expect(offUntilFor('tomorrow', NOW)).toBe(new Date(2026, 11, 2, 8, 0).getTime());
    // In the small hours "tomorrow morning" is the one coming up.
    expect(offUntilFor('tomorrow', new Date(2026, 11, 2, 2, 0).getTime())).toBe(new Date(2026, 11, 2, 8, 0).getTime());
    expect(offUntilFor('tomorrow', new Date(2026, 11, 2, 7, 0).getTime())).toBe(new Date(2026, 11, 3, 8, 0).getTime());
  });

  it('says when it comes back on', () => {
    expect(untilClock(new Date(2026, 11, 1, 14, 5).getTime(), NOW)).toBe('14:05');
    expect(untilClock(new Date(2026, 11, 2, 8, 0).getTime(), NOW)).toBe('tomorrow 08:00');
    expect(backOnLine(new Date(2026, 11, 1, 14, 0).getTime(), NOW)).toBe('back on at 14:00');
    expect(backOnLine(new Date(2026, 11, 2, 8, 0).getTime(), NOW)).toBe('back on tomorrow 08:00');
    expect(backOnLine(null, NOW)).toBe('until you turn them on');
  });

  it('says how long in words', () => {
    expect(durationWords(30_000)).toBe('a minute');
    expect(durationWords(12 * 60_000)).toBe('12 minutes');
    expect(durationWords(3 * 3_600_000)).toBe('3 hours');
    expect(durationWords(90 * 60_000)).toBe('2 hours');
    expect(durationWords(3 * 86_400_000)).toBe('3 days');
  });
});

describe('turning on again', () => {
  const look = (over: Partial<TriggerLookResult> = {}): TriggerLookResult => ({ offForMs: 1, issues: 0, prs: 0, runs: 0, waiting: 0, complete: true, ...over });

  it('titles the dialog by what went on and how long it was off', () => {
    expect(turnOnTitle({ kind: 'all' }, 3 * 3_600_000)).toBe('Triggers were off for 3 hours');
    expect(turnOnTitle({ kind: 'project', name: 'docs-site' }, 20 * 60_000)).toBe('Triggers of docs-site were off for 20 minutes');
    expect(turnOnTitle({ kind: 'trigger', name: 'CI fails' }, null)).toBe('CI fails was paused');
  });

  it('says what a look found, or nothing while it has not answered', () => {
    expect(lookLine(null)).toBeNull();
    expect(lookLine(look({ issues: 6, runs: 2 }))).toBe('About 6 new issues and 2 failed runs came in meanwhile.');
    expect(lookLine(look({ issues: 1, prs: 2, runs: 3 }))).toBe('About 1 new issue, 2 new review requests and 3 failed runs came in meanwhile.');
    expect(lookLine(look({ issues: 4, complete: false }))).toBe('At least 4 new issues came in meanwhile.');
    expect(lookLine(look())).toBe('Nothing new came in meanwhile.');
    expect(lookLine(look({ issues: 1, waiting: 3 }))).toBe('About 1 new issue came in meanwhile. 3 events were already waiting.');
  });

  it('asks only with Ask in the settings', () => {
    expect(asksOnTurnOn('ask')).toBe(true);
    expect(asksOnTurnOn('start')).toBe(false);
    expect(asksOnTurnOn('skip')).toBe(false);
    expect(resumeFor('start')).toBe('start');
    expect(resumeFor('skip')).toBe('skip');
    expect(resumeFor('ask')).toBeUndefined();
  });
});

describe('Only this trigger: ten quiet minutes', () => {
  it('is quiet for ten minutes, and each answer starts them again', () => {
    let windows = startQuiet(new Map(), DOCS, NOW);
    expect(isQuiet(windows, DOCS, NOW + QUIET_MS - 1)).toBe(true);
    expect(isQuiet(windows, DOCS, NOW + QUIET_MS)).toBe(false);
    expect(isQuiet(windows, ACME, NOW)).toBe(false);
    windows = startQuiet(windows, DOCS, NOW + 9 * 60_000);
    expect(isQuiet(windows, DOCS, NOW + QUIET_MS + 1)).toBe(true);
  });

  it('holds the global switch apart, and ends when the place is turned on', () => {
    const windows = startQuiet(new Map(), QUIET_ALL, NOW);
    expect(isQuiet(windows, QUIET_ALL, NOW + 1)).toBe(true);
    expect(isQuiet(windows, DOCS, NOW + 1)).toBe(false);
    expect(isQuiet(endQuiet(windows, QUIET_ALL), QUIET_ALL, NOW + 1)).toBe(false);
  });

  it('forgets what ran out', () => {
    const windows = startQuiet(startQuiet(new Map(), DOCS, NOW), ACME, NOW + QUIET_MS + 5);
    expect([...windows.keys()]).toEqual([ACME]);
  });
});

describe('what a turn-on asks about', () => {
  const t = (root: string) => ({ projectRoot: root });

  it('asks about nothing while every switch above is on', () => {
    expect(offAmong([t(ACME)], on, new Map(), NOW)).toEqual({ asks: [], quiet: [] });
  });

  it('lists the global switch and each project that is off among the selected, with how many', () => {
    const both: SwitchState = {
      global: off(),
      projects: [
        { root: DOCS, switch: off() },
        { root: '/dev/pay', switch: off() },
      ],
    };
    // Global off counts every one of them; each project counts only its own triggers.
    expect(offAmong([t(ACME), t(DOCS), t(DOCS), t('/dev/pay')], both, new Map(), NOW).asks).toEqual([{ kind: 'all', count: 4 }, { kind: 'project', root: DOCS, count: 2 }, { kind: 'project', root: '/dev/pay', count: 1 }]);
    expect(offAmong([t(ACME), t(DOCS), t(DOCS)], docsOff, new Map(), NOW).asks).toEqual([{ kind: 'project', root: DOCS, count: 2 }]);
    expect(offAmong([t(DOCS)], docsOff, new Map(), NOW).asks).toEqual([{ kind: 'project', root: DOCS, count: 1 }]);
  });

  it('leaves out a place that is quiet, and says so', () => {
    const quiet = startQuiet(new Map(), DOCS, NOW);
    expect(offAmong([t(DOCS), t(ACME)], docsOff, quiet, NOW + 1)).toEqual({ asks: [], quiet: [{ kind: 'project', root: DOCS, count: 1 }] });
    expect(offAmong([t(DOCS)], docsOff, quiet, NOW + QUIET_MS).asks).toHaveLength(1);
    const globalQuiet = startQuiet(new Map(), QUIET_ALL, NOW);
    expect(offAmong([t(ACME)], allOff, globalQuiet, NOW + 1)).toEqual({ asks: [], quiet: [{ kind: 'all', count: 1 }] });
  });

  it('words the dialog and the toast', () => {
    expect(projectOffCopy({ kind: 'project', name: 'docs-site' }, ['Docs issues'])).toEqual({
      title: 'Triggers of docs-site are off',
      body: '“Docs issues” will only run once they are on.',
      turnOn: "Turn on docs-site's triggers too",
      only: 'Only this trigger',
    });
    expect(projectOffCopy({ kind: 'all' }, ['a', 'b']).body).toBe('2 of these will only run once they are on.');
    expect(projectOffCopy({ kind: 'all' }, ['a', 'b']).only).toBe('Only these triggers');
    expect(quietToastText({ kind: 'project', name: 'docs-site' })).toBe("Runs when docs-site's triggers are on");
    expect(quietToastText({ kind: 'all' }, 2)).toBe('Run when all triggers are on');
  });
});

describe('the schedules dialog', () => {
  it('titles the time it was off', () => {
    expect(schedulesOffTitle(new Date(2026, 11, 1, 9, 0).getTime(), NOW)).toBe('Schedules were off from 09:00 to 11:00');
    expect(schedulesOffTitle(null, NOW)).toBe('Schedules were off');
  });

  it('says when each came due, and ticks the ones that run by default', () => {
    expect(dueLine({ count: 1, firstDueAt: new Date(2026, 11, 1, 9, 0).getTime() }, 'acme-store', NOW)).toBe('acme-store · due 09:00');
    expect(dueLine({ count: 3, firstDueAt: 0 }, 'payments-api', NOW)).toBe('payments-api · due 3 times, runs once');
    expect(
      defaultRuns([
        { scheduleId: 'a', runByDefault: true },
        { scheduleId: 'b', runByDefault: false },
      ]),
    ).toEqual(['a']);
  });
});

describe('which triggers are under a switch', () => {
  const list = [{ projectRoot: ACME }, { projectRoot: DOCS }, { projectRoot: DOCS }];

  it('is all of them for all triggers, and the project\'s own for a project', () => {
    expect(underPlace({ kind: 'all' }, list)).toHaveLength(3);
    expect(underPlace({ kind: 'project', root: DOCS }, list)).toHaveLength(2);
    expect(underPlace({ kind: 'project', root: '/dev/none' }, list)).toHaveLength(0);
  });

  it('lists the triggers under any of several switches once', () => {
    expect(underAny([{ kind: 'project', root: DOCS }, { kind: 'project', root: ACME }], list)).toHaveLength(3);
    expect(underAny([{ kind: 'project', root: DOCS }], list)).toHaveLength(2);
    expect(underAny([{ kind: 'all' }, { kind: 'project', root: DOCS }], list)).toHaveLength(3);
  });
});

describe('undoing a turn-off', () => {
  it('turns it on again when it was on', () => {
    // As if it never went off: a trigger's own Skip doesn't overrule the Undo.
    expect(undoOff(SWITCH_ON)).toEqual({ on: true, onResume: 'start', undo: true });
  });

  it('puts back "off until 14:00" when it was off already (Change… to another time)', () => {
    const until = new Date(2026, 11, 1, 14, 0).getTime();
    expect(undoOff({ on: false, offSince: 5, offUntil: until })).toEqual({ on: false, offUntil: until });
    expect(undoOff({ on: false, offSince: 5, offUntil: null })).toEqual({ on: false, offUntil: null });
  });
});

describe('when a schedule came due', () => {
  it('shows the day when it is not today', () => {
    expect(dueClock(new Date(2026, 11, 1, 9, 0).getTime(), NOW)).toBe('09:00');
    expect(dueClock(new Date(2026, 10, 30, 9, 0).getTime(), NOW)).toBe('yesterday 09:00');
    const monday = new Date(2026, 10, 27, 9, 0);
    expect(dueClock(monday.getTime(), NOW)).toBe(`${monday.toLocaleDateString(undefined, { weekday: 'short' })} 09:00`);
    expect(dueLine({ count: 1, firstDueAt: new Date(2026, 10, 30, 9, 0).getTime() }, 'acme-store', NOW)).toBe('acme-store \u00b7 due yesterday 09:00');
  });
});

describe('undoing a resume', () => {
  const imported = trigger({ id: 'd', paused: true, pausedReason: 'Imported. Check it, then resume.' });

  it('pauses again the triggers you paused, and leaves the ones Seshboard or an import paused resumed', () => {
    const list = [trigger({ id: 'a', paused: true }), trigger({ id: 'b', paused: true, pausedReason: 'gh is signed out' }), trigger({ id: 'c', paused: true }), imported];
    const { again, kept } = splitUndoResume(list);
    expect(again.map((t) => t.id)).toEqual(['a', 'c']);
    expect(kept.map((t) => t.id)).toEqual(['b', 'd']);
  });

  it('says in the toast that Undo only pauses again after Skip', () => {
    expect(resumeToastText([{ name: 'CI on main' }], false)).toBe('Resumed CI on main');
    expect(resumeToastText([{ name: 'CI on main' }], true)).toBe('Resumed CI on main. Undo pauses it again. What was skipped stays skipped.');
    expect(resumeToastText([{ name: 'a' }, { name: 'b' }], true)).toBe('Resumed 2 triggers. Undo pauses them again. What was skipped stays skipped.');
  });

  it('says so only when something stays on', () => {
    const seshboard = trigger({ paused: true, pausedReason: 'gh is signed out' });
    expect(undoResumeNote(2, [seshboard])).toBe('2 paused again. 1 paused by Seshboard stays on.');
    expect(undoResumeNote(0, [imported])).toBe('1 imported stays on.');
    expect(undoResumeNote(1, [seshboard, imported])).toBe('1 paused again. 1 paused by Seshboard and 1 imported stay on.');
    expect(undoResumeNote(3, [])).toBeNull();
  });
});

describe("a trigger's own choice after a pause", () => {
  const own = (afterPause: 'default' | 'start' | 'skip') => ({ afterPause });

  it('wins over the answer and the setting; on the default the answer, else the setting, where Ask starts', () => {
    expect(ownAfterPause(own('default'))).toBeNull();
    expect(ownAfterPause({})).toBeNull();
    expect(effectiveAfterPause(own('skip'), 'start', 'start')).toBe('skip');
    expect(effectiveAfterPause(own('start'), 'skip', 'skip')).toBe('start');
    expect(effectiveAfterPause(own('default'), 'skip', 'start')).toBe('skip');
    expect(effectiveAfterPause(own('default'), undefined, 'ask')).toBe('start');
    expect(effectiveAfterPause(own('default'), undefined, 'skip')).toBe('skip');
  });

  it('reaches what runs once the switches are on, by the engine\'s rule', () => {
    const a = trigger({ id: 'a' });
    const d = trigger({ id: 'd', projectRoot: DOCS });
    const p = trigger({ id: 'p', paused: true });
    const docsOffOnly: SwitchState = { global: SWITCH_ON, projects: [{ root: DOCS, switch: off() }] };
    const ids = (list: Trigger[]) => list.map((t) => t.id);
    // All triggers going on: not one under a project that stays off, nor a paused one.
    expect(ids(runAfter([a, d, p], { global: off(), projects: docsOffOnly.projects }, [{ kind: 'all' }]))).toEqual(['a']);
    // A project going on while all triggers stay off: nothing runs.
    expect(ids(runAfter([a, d], { global: off(), projects: docsOffOnly.projects }, [{ kind: 'project', root: DOCS }]))).toEqual([]);
    expect(ids(runAfter([a, d], docsOffOnly, [{ kind: 'project', root: DOCS }]))).toEqual(['a', 'd']);
    // A paused trigger being resumed runs too.
    expect(ids(runAfter([a, p], docsOffOnly, [], new Set(['p'])))).toEqual(['a', 'p']);
  });

  it('asks only when the answer decides for some trigger', () => {
    expect(questionDecides([own('skip'), own('start')])).toBe(false);
    expect(questionDecides([own('skip'), own('default')])).toBe(true);
    expect(questionDecides([])).toBe(false);
  });

  it('words it for the dialog, the editor and the card', () => {
    expect(ownChoiceLine(0)).toBeNull();
    expect(ownChoiceLine(1)).toBe('1 trigger follows its own choice.');
    expect(ownChoiceLine(2)).toBe('2 triggers follow their own choice.');
    expect(afterPauseDefaultWords('start')).toBe('start what came in');
    expect(afterPauseDefaultWords('skip')).toBe('skip it');
    expect(afterPauseDefaultWords('ask')).toBe('ask when they go on again (start it when nobody can answer)');
    expect(afterPauseDetail(own('skip'))).toBe('After a pause: skips');
    expect(afterPauseDetail(own('start'))).toBe('After a pause: starts what came in');
    expect(afterPauseDetail(own('default'))).toBeNull();
    expect(hoursDetail({ activeHours: { days: [1, 2, 3, 4, 5], from: '09:00', to: '18:00' } })).toBe('Active Mon to Fri, 09:00 to 18:00');
    expect(hoursDetail({ activeHours: null })).toBeNull();
  });

  it('starts new settings on Start oldest first', () => {
    expect(DEFAULT_TRIGGER_SETTINGS.whenOnAgain).toBe('start');
  });
});

describe('one question for several switches', () => {
  it('names them in its title', () => {
    expect(placesTitle(false, ['acme'])).toBe('Triggers of acme were off');
    expect(placesTitle(false, ['acme', 'docs', 'web'])).toBe('Triggers of acme, docs and web were off');
    expect(placesTitle(true, ['acme'])).toBe('All triggers and the triggers of acme were off');
    expect(placesTitle(true, [])).toBe('Triggers were off');
  });
});

describe('a switch turned on from another device while its dialog is open', () => {
  it('says what happened with what came in, as Triggers settings decided it', () => {
    // Ask starts where nobody answered: nothing is skipped unless someone asked.
    expect(turnedElsewhereLine('ask')).toBe('Turned on from another device. What came in starts, oldest first.');
    expect(turnedElsewhereLine('skip')).toBe('Turned on from another device. What came in was skipped.');
    expect(turnedElsewhereLine('start')).toBe('Turned on from another device. What came in starts, oldest first.');
    expect(SCHEDULES_ELSEWHERE_LINE).toBe('Turned on from another device. Each schedule followed its own Missed setting.');
  });
});

describe('slots kept for High', () => {
  it('may be the cap minus one, so Normal and Low keep a slot', () => {
    expect(highSlotsMax(6)).toBe(5);
    expect(highSlotsMax(1)).toBe(0);
    expect(highSlotsMax(null)).toBe(0);
  });

  it('is brought down with the cap, and left alone without one', () => {
    expect(clampHighSlots(5, 3)).toBe(2);
    expect(clampHighSlots(2, 6)).toBe(2);
    expect(clampHighSlots(4, null)).toBe(4);
  });

  it('is saved with the cap only when it no longer fits', () => {
    expect(capPatch(3, 5)).toEqual({ maxAtOnce: 3, highSlots: 2 });
    expect(capPatch(1, 1)).toEqual({ maxAtOnce: 1, highSlots: 0 });
    expect(capPatch(6, 2)).toEqual({ maxAtOnce: 6 });
    expect(capPatch(null, 4)).toEqual({ maxAtOnce: null });
  });
});
