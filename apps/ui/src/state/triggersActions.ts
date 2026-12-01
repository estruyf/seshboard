import { projectOf, type AutomationSwitch, type Contract, type ParamsOf, type ResultOf, type Trigger, type TriggerLookResult } from '@seshboard/protocol/client';
import { engineConnection } from '../engine/connection.ts';
import { basename } from '../lib/format.ts';
import { useProjects } from './projectsStore.ts';
import { useSchedules } from './schedulesStore.ts';
import { toast } from './toastStore.ts';
import {
  asksOnTurnOn,
  offAmong,
  offUntilFor,
  projectSwitch,
  quietToastText,
  resumeFor,
  splitUndoResume,
  turnedElsewhereLine,
  SCHEDULES_ELSEWHERE_LINE,
  underAny,
  underPlace,
  undoOff,
  undoResumeNote,
  untilClock,
  QUIET_ALL,
  type OffAsk,
  type OffChoice,
  type PlaceRef,
  type SwitchState,
} from './triggerSwitches.ts';
import {
  clearQuiet,
  fillLook,
  makeQuiet,
  setProjectOff,
  setSchedulesRequest,
  setTurnOn,
  useTriggersFlow,
  type OffPlace,
  type ProjectOffAnswer,
  type TurnOnAnswer,
  type TurnOnSubject,
} from './triggersFlowStore.ts';
import { checkedNowLine, priorityOf, PRIORITIES } from './triggers.ts';
import { setTriggerPaused, setTriggerPriority, useTriggers } from './triggersStore.ts';

// What the Triggers view, the rail, the palette and Upcoming do with the switches: turning them off (with Undo), turning
// them on (asking what happens with what came in meanwhile), and resuming triggers that sit under a switch that is off.
// The engine decides what runs; these only ask, call it and say what happened.

const clientNow = () => {
  const state = engineConnection.getSnapshot();
  if (state.status !== 'connected') throw new Error('Not connected to the engine');
  return state.client;
};

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** What failed, in a toast: the menu or dialog has closed by then. */
const failed = (what: string) => (error: unknown) => void toast(`Couldn't ${what}: ${reason(error)}`);

/** A project's name for a folder: its own name, else the folder's. */
export const projectNameOf = (root: string): string => useProjects.getState().projects.get(root)?.name ?? basename(root);

/** The switches above the triggers, as the store holds them now. */
export const switchState = (): SwitchState => {
  const { settings, projectSwitches } = useTriggers.getState();
  return { global: settings.switch, projects: projectSwitches };
};

export type SwitchScope = { kind: 'all' } | { kind: 'project'; root: string };

/** Whether a triggers switch is on now, as the store has it (the engine's changes reach it as they happen). */
const switchIsOn = (scope: SwitchScope): boolean => (scope.kind === 'all' ? useTriggers.getState().settings.switch.on : projectSwitch(switchState(), scope.root).on);

const quietKey = (scope: SwitchScope) => (scope.kind === 'all' ? QUIET_ALL : scope.root);

/** Turns a triggers switch on or off in the engine, and keeps the store in step with its answer. */
async function callSetSwitch(scope: SwitchScope, on: boolean, extra: { offUntil?: number | null; onResume?: 'start' | 'skip' } = {}): Promise<AutomationSwitch> {
  const { switch: sw } = await clientNow().call('triggers.setSwitch', { scope, on, ...extra });
  useTriggers.setState((s) =>
    scope.kind === 'all'
      ? { settings: { ...s.settings, switch: sw } }
      : { projectSwitches: [...s.projectSwitches.filter((p) => p.root !== scope.root), ...(sw.on ? [] : [{ root: scope.root, switch: sw }])] },
  );
  if (on) clearQuiet(quietKey(scope));
  return sw;
}

/** Changes Triggers settings (the switch has its own call). */
export async function saveTriggerSettings(settings: ParamsOf<Contract, 'triggers.saveSettings'>['settings']): Promise<void> {
  const { settings: saved } = await clientNow().call('triggers.saveSettings', { settings });
  useTriggers.setState({ settings: saved });
}

// --- Off ---------------------------------------------------------------------------------------------------------------

/** A turn-off that went through: when it ends by itself, and how to put the switch back exactly as it was. */
interface TurnedOff {
  until: number | null;
  undo(): Promise<void>;
}

/** Turns a triggers switch off; null when it failed (and said so). */
async function switchTriggersOff(scope: SwitchScope, choice: OffChoice, now: number): Promise<TurnedOff | null> {
  const state = switchState();
  const before = scope.kind === 'all' ? state.global : projectSwitch(state, scope.root);
  const until = offUntilFor(choice, now);
  try {
    await callSetSwitch(scope, false, { offUntil: until });
  } catch (error) {
    failed('turn them off')(error);
    return null;
  }
  return {
    until,
    undo: async () => {
      const back = undoOff(before);
      await callSetSwitch(scope, back.on, back.on ? { onResume: back.onResume } : { offUntil: back.offUntil });
    },
  };
}

/** Turns all triggers, or a project's, off for a while (or until you turn them on); Undo puts the switch back as it was. */
export async function turnTriggersOff(scope: SwitchScope, choice: OffChoice): Promise<void> {
  const now = Date.now();
  const off = await switchTriggersOff(scope, choice, now);
  if (!off) return;
  const what = scope.kind === 'all' ? 'All triggers are off' : `Triggers of ${projectNameOf(scope.root)} are off`;
  toast(off.until === null ? what : `${what} until ${untilClock(off.until, now)}`, {
    undo: () => void off.undo().catch(failed('put it back')),
    data: { 'data-triggers-off-toast': true },
  });
}

// --- On ----------------------------------------------------------------------------------------------------------------

/** The sum of looks, for a dialog about several triggers: null when none answered, a floor when some did not. */
async function look(calls: Array<() => Promise<TriggerLookResult>>): Promise<TriggerLookResult | null> {
  const settled = await Promise.allSettled(calls.map((call) => call()));
  const found = settled.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  if (found.length === 0) return null;
  return {
    offForMs: found[0]!.offForMs,
    issues: found.reduce((n, l) => n + l.issues, 0),
    prs: found.reduce((n, l) => n + l.prs, 0),
    runs: found.reduce((n, l) => n + l.runs, 0),
    waiting: found.reduce((n, l) => n + l.waiting, 0),
    complete: found.length === calls.length && found.every((l) => l.complete),
  };
}

/** Looks at most this many triggers for a bulk Resume's counts; more would be a lot of gh calls for a dialog. */
const LOOK_LIMIT = 12;

/**
 * Shows the turn-on dialog at once and fills in the counts when the look answers (and leaves them out when it fails).
 * Resolves with the answer, or null when the dialog was closed. One dialog at a time.
 */
function askTurnOn(subject: TurnOnSubject, offForMs: number | null, calls: Array<() => Promise<TriggerLookResult>>): Promise<TurnOnAnswer | null> {
  if (useTriggersFlow.getState().turnOn) return Promise.resolve(null);
  return new Promise((resolve) => {
    const request = {
      subject,
      offForMs,
      look: null,
      resolve: (answer: TurnOnAnswer | null) => {
        setTurnOn(null);
        resolve(answer);
      },
    };
    setTurnOn(request);
    if (calls.length > 0 && calls.length <= LOOK_LIMIT) void look(calls).then((found) => fillLook(request, found));
  });
}

/** What happened with a turn-on: whether it went on, and what the answer was for what came in (undefined: nobody was asked). */
export interface TurnedOn {
  on: boolean;
  choice?: 'start' | 'skip';
}

/**
 * Turns all triggers, or a project's, on. With Ask in Triggers settings it asks first what happens with what came in
 * while they were off ("Don't ask again" saves the answer); otherwise the setting answers.
 */
export async function turnTriggersOn(scope: SwitchScope): Promise<TurnedOn> {
  const state = switchState();
  const sw = scope.kind === 'all' ? state.global : projectSwitch(state, scope.root);
  const settings = useTriggers.getState().settings;
  let choice = resumeFor(settings.whenOnAgain);
  if (asksOnTurnOn(settings.whenOnAgain)) {
    const subject: TurnOnSubject = scope.kind === 'all' ? { kind: 'all' } : { kind: 'project', root: scope.root, name: projectNameOf(scope.root) };
    const offForMs = sw.offSince === null ? null : Math.max(0, Date.now() - sw.offSince);
    const answer = await askTurnOn(subject, offForMs, [() => clientNow().call('triggers.look', { scope })]);
    if (!answer) return { on: false };
    // The phone or the menu bar turned it on while this was open: nothing to answer, and nothing to send.
    if (switchIsOn(scope)) {
      toast(turnedElsewhereLine(settings.whenOnAgain), { data: { 'data-triggers-on-elsewhere': true } });
      return { on: true };
    }
    choice = answer.choice;
    if (answer.remember) void saveTriggerSettings({ whenOnAgain: answer.choice }).catch(failed('save that'));
  }
  try {
    await callSetSwitch(scope, true, choice ? { onResume: choice } : {});
    return { on: true, choice };
  } catch (error) {
    failed('turn them on')(error);
    return { on: false };
  }
}

// --- Resume ------------------------------------------------------------------------------------------------------------

/** The places a bulk Resume would sit under, with their names. */
const placesOf = (asks: OffAsk[]): OffPlace[] => asks.map((a) => (a.kind === 'all' ? a : { ...a, name: projectNameOf(a.root) }));

const refOf = (place: OffAsk | OffPlace): PlaceRef => (place.kind === 'all' ? { kind: 'all' } : { kind: 'project', root: place.root });

function askProjectOff(places: OffPlace[], triggers: Trigger[]): Promise<ProjectOffAnswer | null> {
  if (useTriggersFlow.getState().projectOff) return Promise.resolve(null);
  return new Promise((resolve) =>
    setProjectOff({
      places,
      triggers,
      resolve: (answer) => {
        setProjectOff(null);
        resolve(answer);
      },
    }),
  );
}

/**
 * Turns several switches on with one question (not one each): what happens with what came in meanwhile is asked once and
 * the one answer goes to every switch. Closing the question changes nothing.
 */
export async function turnTriggersOnMany(scopes: readonly SwitchScope[]): Promise<boolean> {
  if (scopes.length === 1) return (await turnTriggersOn(scopes[0]!)).on;
  const settings = useTriggers.getState().settings;
  let choice = resumeFor(settings.whenOnAgain);
  if (asksOnTurnOn(settings.whenOnAgain)) {
    const names = scopes.map((scope) => (scope.kind === 'all' ? 'all triggers' : projectNameOf(scope.root)));
    const answer = await askTurnOn(
      { kind: 'places', names },
      null,
      scopes.map((scope) => () => clientNow().call('triggers.look', { scope })),
    );
    if (!answer) return false;
    choice = answer.choice;
    if (answer.remember) void saveTriggerSettings({ whenOnAgain: answer.choice }).catch(failed('save that'));
  }
  for (const scope of scopes) {
    try {
      await callSetSwitch(scope, true, choice ? { onResume: choice } : {});
    } catch (error) {
      failed('turn them on')(error);
      return false;
    }
  }
  return true;
}

/**
 * The toast after "Only this trigger", and for each turn-on while that place is quiet: they run once their switch is on.
 * It counts the triggers resumed under the switches it names, not every one resumed. With an `undo`, and when every
 * trigger resumed is one it names, it is the only toast of the resume: it carries an Undo button as well (and returns true), so
 * one resume does not stack two toasts.
 */
function quietToast(places: readonly PlaceRef[], resumed: readonly Trigger[], undo?: () => void): boolean {
  const under = underAny(places, resumed);
  if (under.length === 0) return false;
  const [first] = places;
  const single = places.length === 1 ? first! : null;
  const folded = undo !== undefined && under.length === resumed.length;
  const text = single
    ? quietToastText(single.kind === 'all' ? { kind: 'all' } : { kind: 'project', name: projectNameOf(single.root) }, underPlace(single, resumed).length)
    : `${under.length === 1 ? 'It runs' : 'They run'} when their projects' triggers are on`;
  toast(text, {
    actions: [
      {
        label: 'Turn them on',
        onSelect: () => void turnTriggersOnMany(places.map((p): SwitchScope => (p.kind === 'all' ? { kind: 'all' } : { kind: 'project', root: p.root }))),
        data: { 'data-triggers-quiet-turn-on': true },
      },
      // A card has no Undo link of its own, so the Undo is a button beside Turn them on.
      ...(folded ? [{ label: 'Undo', onSelect: undo!, data: { 'data-toast-undo': true } as const }] : []),
    ],
    durationMs: 8_000,
    data: { 'data-triggers-quiet-toast': true },
  });
  return folded;
}

/** `announce`: the action was Pause all, Resume all or a bulk one, so it says what it did, with an Undo (any count). */
export interface BulkOptions {
  announce?: boolean;
}

/**
 * Resumes triggers (one, or the selected ones). One that sits under a switch that is off asks first: turn that switch
 * on too, or only these triggers (then that place stays quiet for ten minutes and a toast says when they run). Then,
 * with Ask in Triggers settings, one question for what came in while they were paused, and its one answer goes to every
 * switch and trigger this turns on. Nothing changes until both are answered: closing either leaves everything as it was.
 */
export async function resumeTriggers(triggers: readonly Trigger[], options: BulkOptions = {}): Promise<void> {
  const paused = triggers.filter((t) => t.paused);
  if (paused.length === 0) return;
  const { asks, quiet } = offAmong(paused, switchState(), useTriggersFlow.getState().quiet, Date.now());
  let turnOn: OffAsk[] = [];
  let waiting: OffAsk[] = [...quiet];
  if (asks.length > 0) {
    const answer = await askProjectOff(placesOf(asks), paused);
    if (!answer) return;
    if (answer === 'turn-on') turnOn = asks;
    else waiting = [...waiting, ...asks];
  }
  const settings = useTriggers.getState().settings;
  let choice = resumeFor(settings.whenOnAgain);
  if (asksOnTurnOn(settings.whenOnAgain)) {
    const answer = await askTurnOn(
      { kind: 'triggers', triggers: paused },
      null,
      paused.map((t) => () => clientNow().call('triggers.look', { scope: { kind: 'trigger', id: t.id } })),
    );
    if (!answer) return;
    choice = answer.choice;
    if (answer.remember) void saveTriggerSettings({ whenOnAgain: answer.choice }).catch(failed('save that'));
  }
  // Both questions are answered: now it changes. What this turns on or makes quiet is kept, for the Undo.
  const quietKeys: string[] = [];
  const switchedOn: Array<{ scope: SwitchScope; before: AutomationSwitch }> = [];
  for (const place of asks) {
    if (turnOn.includes(place)) continue;
    const key = place.kind === 'all' ? QUIET_ALL : place.root;
    makeQuiet(key);
    quietKeys.push(key);
  }
  for (const place of turnOn) {
    const scope: SwitchScope = place.kind === 'all' ? { kind: 'all' } : { kind: 'project', root: place.root };
    // Turned on from another device while the questions were open: its answer was settings' to give.
    if (switchIsOn(scope)) continue;
    const state = switchState();
    const before = scope.kind === 'all' ? state.global : projectSwitch(state, scope.root);
    try {
      await callSetSwitch(scope, true, choice ? { onResume: choice } : {});
      switchedOn.push({ scope, before });
    } catch (error) {
      return failed('turn them on')(error);
    }
  }
  const results = await Promise.allSettled(paused.map((t) => setTriggerPaused(t, false, choice)));
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length > 0) failed(paused.length === 1 ? 'resume it' : `resume ${failures.length} of ${paused.length}`)(failures[0]);
  const resumed = paused.filter((_, i) => results[i]!.status === 'fulfilled');
  if (resumed.length === 0) return;
  // Undo pauses again what you had paused; one Seshboard paused stays resumed (its next check pauses it again if the problem is still there).
  const { again, kept } = splitUndoResume(resumed);
  const undo = () =>
    void (async () => {
      await Promise.allSettled(again.map((t) => setTriggerPaused(t, true)));
      // The switches this turned on go back as they were, and the quiet window it started ends.
      for (const { scope, before } of switchedOn) {
        const back = undoOff(before);
        await callSetSwitch(scope, back.on, back.on ? { onResume: back.onResume } : { offUntil: back.offUntil }).catch(failed('put the switch back'));
      }
      for (const key of quietKeys) clearQuiet(key);
      const note = undoResumeNote(again.length, kept.length);
      if (note) toast(note);
    })();
  // Under a quiet window the one toast of "Runs when … are on" carries the Undo too; otherwise Resumed says what happened.
  const folded = quietToast(waiting.map(refOf), resumed, options.announce ? undo : undefined);
  if (options.announce && !folded) toast(resumed.length === 1 ? `Resumed ${resumed[0]!.name}` : `Resumed ${resumed.length} triggers`, { undo, data: { 'data-triggers-resumed-toast': true } });
}

/** Pauses triggers (one, or the selected ones); with `announce`, any count says so with an Undo that resumes them. */
export async function pauseTriggers(triggers: readonly Trigger[], options: BulkOptions = {}): Promise<void> {
  const running = triggers.filter((t) => !t.paused);
  if (running.length === 0) return;
  const results = await Promise.allSettled(running.map((t) => setTriggerPaused(t, true)));
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length > 0) failed(running.length === 1 ? 'pause it' : `pause ${failures.length} of ${running.length}`)(failures[0]);
  const done = running.filter((_, i) => results[i]!.status === 'fulfilled');
  // Undo resumes the way Resume does: Triggers settings decide what happens with what came in (and ask when they say Ask),
  // and a switch that is off asks too. It works on the triggers as they are then (one resumed meanwhile has nothing to undo).
  const ids = new Set(done.map((t) => t.id));
  const resumeAgain = () => resumeTriggers(useTriggers.getState().triggers.filter((t) => ids.has(t.id) && t.paused)).catch(failed(done.length === 1 ? 'resume it' : 'resume them'));
  if (options.announce && done.length > 0) toast(done.length === 1 ? `Paused ${done[0]!.name}` : `Paused ${done.length} triggers`, { undo: () => void resumeAgain(), data: { 'data-triggers-paused-toast': true } });
}

/** Changes a trigger's priority (the ⋯ menu's Priority ›), with an Undo that puts the old one back. */
export async function changePriority(trigger: Trigger, priority: Trigger['priority']): Promise<void> {
  const was = priorityOf(trigger);
  if (was === priority) return;
  await setTriggerPriority(trigger, priority);
  const label = (p: Trigger['priority']) => PRIORITIES.find((x) => x.value === p)?.label ?? p;
  toast(`${trigger.name} is now ${label(priority).toLowerCase()} priority`, { undo: () => void setTriggerPriority({ ...trigger, priority }, was).catch(failed('put it back')), data: { 'data-trigger-priority-toast': true } });
}

/** Checks the selected triggers now: one toast for all of them, saying what the checks found. */
export async function checkTriggersNow(triggers: readonly Trigger[]): Promise<void> {
  const list = triggers.filter((t) => !t.paused && !useTriggers.getState().checking.has(t.id));
  if (list.length === 0) return;
  const mark = (on: boolean) =>
    useTriggers.setState((s) => {
      const checking = new Set(s.checking);
      for (const t of list) on ? checking.add(t.id) : checking.delete(t.id);
      return { checking };
    });
  mark(true);
  try {
    const client = clientNow();
    const results = await Promise.allSettled(list.map((t) => client.call('triggers.checkNow', { id: t.id })));
    if (list.length === 1) {
      const r = results[0]!;
      if (r.status === 'fulfilled') {
        const line = checkedNowLine(r.value.trigger, r.value.found, Date.now());
        toast(line.text, { tone: line.ok ? 'ok' : undefined, data: { 'data-trigger-checked-toast': true } });
      } else failed(`check ${list[0]!.name}`)(r.reason);
      return;
    }
    const ok = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const found = ok.reduce((n, r) => n + r.found, 0);
    const bad = list.length - ok.length;
    toast(`Checked ${ok.length} triggers. ${found === 0 ? 'Nothing new.' : `${found} new ${found === 1 ? 'event' : 'events'}.`}${bad ? ` ${bad} failed.` : ''}`, { tone: bad ? undefined : 'ok', data: { 'data-trigger-checked-toast': true } });
  } finally {
    mark(false);
  }
}

/** Deletes triggers without asking; one Undo puts them all back with their events. */
export async function deleteTriggers(triggers: readonly Trigger[]): Promise<void> {
  const client = clientNow();
  const results = await Promise.allSettled(triggers.map((t) => client.call('triggers.delete', { id: t.id })));
  const gone = triggers.flatMap((trigger, i) => {
    const r = results[i]!;
    return r.status === 'fulfilled' ? [{ trigger, events: r.value.events }] : [];
  });
  const bad = results.length - gone.length;
  if (bad > 0) failed(`delete ${bad === 1 ? 'one' : bad}`)((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason);
  if (gone.length === 0) return;
  toast(gone.length === 1 ? `Deleted ${gone[0]!.trigger.name}` : `Deleted ${gone.length} triggers`, {
    undo: () => void Promise.allSettled(gone.map((g) => client.call('triggers.restore', { trigger: g.trigger, events: g.events }))),
    data: { 'data-trigger-deleted-toast': true },
  });
}

// --- Schedules ---------------------------------------------------------------------------------------------------------

async function callSetSchedulesSwitch(on: boolean, extra: { offUntil?: number | null; run?: string[] } = {}): Promise<void> {
  const { switch: sw } = await clientNow().call('schedules.setSwitch', { on, ...extra });
  useSchedules.setState({ switch: sw });
}

/** Turns the schedules switch off; null when it failed (and said so). */
async function switchSchedulesOff(choice: OffChoice, now: number): Promise<TurnedOff | null> {
  const before = useSchedules.getState().switch;
  const until = offUntilFor(choice, now);
  try {
    await callSetSchedulesSwitch(false, { offUntil: until });
  } catch (error) {
    failed('turn schedules off')(error);
    return null;
  }
  return { until, undo: () => (before.on ? callSetSchedulesSwitch(true) : callSetSchedulesSwitch(false, { offUntil: before.offUntil })) };
}

/** Turns all schedules off for a while (or until you turn them on); each schedule's own pause stays. Undo puts the switch back as it was. */
export async function turnSchedulesOff(choice: OffChoice): Promise<void> {
  const now = Date.now();
  const off = await switchSchedulesOff(choice, now);
  if (!off) return;
  toast(off.until === null ? 'All schedules are off' : `All schedules are off until ${untilClock(off.until, now)}`, {
    undo: () => void off.undo().catch(failed('put it back')),
    data: { 'data-schedules-off-toast': true },
  });
}

/**
 * Turns all schedules on. What came due meanwhile is listed in a dialog, each schedule once, ticked where its Missed
 * setting is Run it; Run selected runs those, Skip all runs none. Closing the dialog leaves them off.
 */
export async function turnSchedulesOn(): Promise<boolean> {
  let found: ResultOf<Contract, 'schedules.dueWhileOff'> | null = null;
  try {
    found = await clientNow().call('schedules.dueWhileOff', {});
  } catch {
    // Nobody could say what came due: each schedule follows its own Missed setting, as after Seshboard was closed.
  }
  let run: string[] | undefined;
  if (found && found.due.length > 0) {
    const answer = await new Promise<string[] | null>((resolve) => {
      setSchedulesRequest({
        offSince: found.offSince,
        due: found.due.map((d) => ({ scheduleId: d.scheduleId, name: d.name, project: projectNameOf(projectOf(d.cwd)), firstDueAt: d.firstDueAt, count: d.count, runByDefault: d.runByDefault })),
        resolve: (ids) => {
          setSchedulesRequest(null);
          resolve(ids);
        },
      });
    });
    if (answer === null) return false;
    if (useSchedules.getState().switch.on) {
      toast(SCHEDULES_ELSEWHERE_LINE, { data: { 'data-schedules-on-elsewhere': true } });
      return true;
    }
    run = answer;
  }
  try {
    await callSetSchedulesSwitch(true, run ? { run } : {});
    return true;
  } catch (error) {
    failed('turn schedules on')(error);
    return false;
  }
}

/**
 * Both switches off at once (the palette's Turn all automation off). Only a switch that is on changes (one already off
 * for a while keeps its time), and one Undo puts each back as it was.
 */
export async function turnAllAutomationOff(): Promise<void> {
  const now = Date.now();
  const triggersOn = useTriggers.getState().settings.switch.on;
  const schedulesOn = useSchedules.getState().switch.on;
  const done = (await Promise.all([triggersOn ? switchTriggersOff({ kind: 'all' }, 'manual', now) : null, schedulesOn ? switchSchedulesOff('manual', now) : null])).filter((d): d is TurnedOff => d !== null);
  if (done.length === 0) return;
  const what = triggersOn && schedulesOn ? 'All triggers and schedules are off' : triggersOn ? 'All triggers are off' : 'All schedules are off';
  toast(what, { undo: () => void Promise.all(done.map((d) => d.undo())).catch(failed('put them back')), data: { 'data-automation-off-toast': true } });
}
