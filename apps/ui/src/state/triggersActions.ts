import { create } from 'zustand';
import { projectOf, type AutomationSwitch, type Contract, type ParamsOf, type ResultOf, type Trigger, type TriggerLookResult, type TriggerSettings } from '@seshboard/protocol/client';
import { engineConnection } from '../engine/connection.ts';
import { basename } from '../lib/format.ts';
import { createPatchQueue } from './patchQueue.ts';
import { useProjects } from './projectsStore.ts';
import { useSchedules } from './schedulesStore.ts';
import { toast } from './toastStore.ts';
import {
  asksOnTurnOn,
  effectiveAfterPause,
  heldBy,
  ownAfterPause,
  questionDecides,
  runAfter,
  offAmong,
  offUntilFor,
  projectSwitch,
  quietToastText,
  resumeFor,
  resumeToastText,
  skippedUndoNote,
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
  setSchedulesBusy,
  setSchedulesRequest,
  setTurnOn,
  useTriggersFlow,
  type OffPlace,
  type ProjectOffAnswer,
  type TurnOnAnswer,
  type TurnOnSubject,
} from './triggersFlowStore.ts';
import { priorityUndoPlan, UNDO_CHANGED_LINE, UNDO_GONE_LINE } from './triggersHistory.ts';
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
  return { global: settings.switch, projects: projectSwitches, hours: settings.activeHours };
};

export type SwitchScope = { kind: 'all' } | { kind: 'project'; root: string };

/** Whether a triggers switch is on now, as the store has it (the engine's changes reach it as they happen). */
const switchIsOn = (scope: SwitchScope): boolean => (scope.kind === 'all' ? useTriggers.getState().settings.switch.on : projectSwitch(switchState(), scope.root).on);

const quietKey = (scope: SwitchScope) => (scope.kind === 'all' ? QUIET_ALL : scope.root);

/** Turns a triggers switch on or off in the engine, and keeps the store in step with its answer. */
async function callSetSwitch(scope: SwitchScope, on: boolean, extra: { offUntil?: number | null; onResume?: 'start' | 'skip'; undo?: boolean } = {}): Promise<AutomationSwitch> {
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

type SettingsPatch = Parameters<typeof saveTriggerSettings>[0];

/** The changes to Triggers settings not yet answered, shown at once by Settings › Triggers. */
export const useTriggerSettingsLocal = create<{ local: SettingsPatch }>()(() => ({ local: {} }));

/**
 * One queue for every change to Triggers settings, from Settings › Triggers and from a dialog's "Don't ask again": the saves
 * go out in order, so one never overwrites a change made a moment before it.
 */
const settingsQueue = createPatchQueue<SettingsPatch>(
  (patch) => saveTriggerSettings(patch),
  (local) => useTriggerSettingsLocal.setState({ local }),
  failed('save that'),
);

/** Saves a change to Triggers settings after the ones before it. */
export const queueTriggerSettings = (patch: SettingsPatch): void => settingsQueue.push(patch);

/** Triggers settings with the changes not yet answered, to build a field that is saved whole. */
export const latestTriggerSettings = (): TriggerSettings => ({ ...useTriggers.getState().settings, ...settingsQueue.local() }) as TriggerSettings;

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
      await callSetSwitch(scope, back.on, back.on ? { onResume: back.onResume, undo: back.undo } : { offUntil: back.offUntil });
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
 * `ownChoice`: how many of the triggers it reaches follow their own choice, which the answer doesn't change. Resolves
 * with the answer, or null when the dialog was closed. One dialog at a time.
 */
function askTurnOn(subject: TurnOnSubject, offForMs: number | null, calls: Array<() => Promise<TriggerLookResult>>, ownChoice = 0): Promise<TurnOnAnswer | null> {
  if (useTriggersFlow.getState().turnOn) return Promise.resolve(null);
  return new Promise((resolve) => {
    const request = {
      subject,
      offForMs,
      ownChoice,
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

/** The triggers under `scopes` that run once they are on: what the question's answer reaches (the engine's rule). */
function reachedBy(scopes: readonly SwitchScope[]): Trigger[] {
  return underAny(scopes, runAfter(useTriggers.getState().triggers, switchState(), scopes));
}

const ownCount = (triggers: readonly Trigger[]) => triggers.filter((t) => ownAfterPause(t) !== null).length;

/** What happened with a turn-on: whether it went on, and what the answer was for what came in (undefined: nobody was asked). */
export interface TurnedOn {
  on: boolean;
  choice?: 'start' | 'skip';
}

/**
 * Turns all triggers, or a project's, on. With Ask in Triggers settings it asks first what happens with what came in
 * while they were off ("Don't ask again" saves the answer); otherwise the setting answers. The answer is only for the
 * triggers on the default: when every trigger it reaches has its own choice, nothing is asked.
 */
export async function turnTriggersOn(scope: SwitchScope): Promise<TurnedOn> {
  const state = switchState();
  const sw = scope.kind === 'all' ? state.global : projectSwitch(state, scope.root);
  const settings = useTriggers.getState().settings;
  let choice = resumeFor(settings.whenOnAgain);
  const reached = reachedBy([scope]);
  if (asksOnTurnOn(settings.whenOnAgain) && questionDecides(reached)) {
    const subject: TurnOnSubject = scope.kind === 'all' ? { kind: 'all' } : { kind: 'project', root: scope.root, name: projectNameOf(scope.root) };
    const offForMs = sw.offSince === null ? null : Math.max(0, Date.now() - sw.offSince);
    const answer = await askTurnOn(subject, offForMs, [() => clientNow().call('triggers.look', { scope })], ownCount(reached));
    if (!answer) return { on: false };
    // The phone or the menu bar turned it on while this was open: nothing to answer, and nothing to send.
    if (switchIsOn(scope)) {
      toast(turnedElsewhereLine(settings.whenOnAgain), { data: { 'data-triggers-on-elsewhere': true } });
      return { on: true };
    }
    choice = answer.choice;
    if (answer.remember) queueTriggerSettings({ whenOnAgain: answer.choice });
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
  const reached = reachedBy(scopes);
  if (asksOnTurnOn(settings.whenOnAgain) && questionDecides(reached)) {
    const all = scopes.some((scope) => scope.kind === 'all');
    const names = scopes.flatMap((scope) => (scope.kind === 'project' ? [projectNameOf(scope.root)] : []));
    const answer = await askTurnOn(
      { kind: 'places', all, names },
      null,
      scopes.map((scope) => () => clientNow().call('triggers.look', { scope })),
      ownCount(reached),
    );
    if (!answer) return false;
    choice = answer.choice;
    if (answer.remember) queueTriggerSettings({ whenOnAgain: answer.choice });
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
function quietToast(places: readonly PlaceRef[], resumed: readonly Trigger[], undo?: () => void, undoNote?: string | null): boolean {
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
    // Folded, it is the one toast of the Resume: what Undo can't bring back is said here too.
    ...(folded && undoNote ? { body: undoNote } : {}),
    durationMs: 8_000,
    data: { 'data-triggers-quiet-toast': true },
  });
  return folded;
}

/** `announce`: the action was Pause all, Resume all or a bulk one, so it says what it did, with an Undo (any count). */
export interface BulkOptions {
  announce?: boolean;
}

const scopeOf = (place: PlaceRef): SwitchScope => (place.kind === 'all' ? { kind: 'all' } : { kind: 'project', root: place.root });

/**
 * A switch's own turn-on question, for a place a Resume turns on too: "Triggers of acme were off for 3 hours". Its counts
 * are the switch's look (the triggers under it that run) and each paused trigger the Resume puts under it.
 */
function askPlaceTurnOn(place: OffAsk, resumed: readonly Trigger[], ownChoice: number): Promise<TurnOnAnswer | null> {
  const state = switchState();
  const sw = place.kind === 'all' ? state.global : projectSwitch(state, place.root);
  const subject: TurnOnSubject = place.kind === 'all' ? { kind: 'all' } : { kind: 'project', root: place.root, name: projectNameOf(place.root) };
  const offForMs = sw.offSince === null ? null : Math.max(0, Date.now() - sw.offSince);
  const scope = scopeOf(place);
  return askTurnOn(
    subject,
    offForMs,
    [() => clientNow().call('triggers.look', { scope }), ...resumed.map((t) => () => clientNow().call('triggers.look', { scope: { kind: 'trigger', id: t.id } }))],
    ownChoice,
  );
}

/**
 * Resumes triggers (one, or the selected ones). One that sits under a switch that is off asks first: turn that switch
 * on too, or only these triggers (then that place stays quiet for ten minutes and a toast says when they run). With Ask in
 * Triggers settings, each switch it turns on then asks its own question, about what came in while that switch was off,
 * and the triggers under it follow that answer (the nearest switch's: a project's before all triggers'). The triggers
 * under no such switch get one question for what came in while they were paused. Nothing changes until every question is
 * answered: closing any leaves everything as it was. Resolves with whether it went ahead.
 */
export async function resumeTriggers(triggers: readonly Trigger[], options: BulkOptions = {}): Promise<boolean> {
  const paused = triggers.filter((t) => t.paused);
  if (paused.length === 0) return false;
  const { asks, quiet } = offAmong(paused, switchState(), useTriggersFlow.getState().quiet, Date.now());
  let turnOn: OffAsk[] = [];
  let waiting: OffAsk[] = [...quiet];
  if (asks.length > 0) {
    const answer = await askProjectOff(placesOf(asks), paused);
    if (!answer) return false;
    if (answer === 'turn-on') turnOn = asks;
    else waiting = [...waiting, ...asks];
  }
  const settings = useTriggers.getState().settings;
  const fallback = resumeFor(settings.whenOnAgain);
  const asking = asksOnTurnOn(settings.whenOnAgain);
  let remember: 'start' | 'skip' | null = null;
  const placeOf = (trigger: Trigger): OffAsk | undefined => turnOn.find((p) => p.kind === 'project' && p.root === trigger.projectRoot) ?? turnOn.find((p) => p.kind === 'all');
  // Each switch turned on asks for itself, one after the other; its answer goes to the switch and the triggers under it
  // that are on the default. One whose triggers all have their own choice has nothing to ask.
  const placeChoice = new Map<OffAsk, 'start' | 'skip' | undefined>();
  // What runs once every switch this turns on is on and these are resumed, by the engine's rule; each place answers for
  // the ones nearest to it.
  const after = runAfter(useTriggers.getState().triggers, switchState(), turnOn.map(refOf), new Set(paused.map((t) => t.id)));
  for (const place of turnOn) {
    const reached = after.filter((t) => placeOf(t) === place);
    const resumedHere = paused.filter((t) => placeOf(t) === place);
    if (!asking || !questionDecides(reached)) {
      placeChoice.set(place, fallback);
      continue;
    }
    const answer = await askPlaceTurnOn(place, resumedHere, ownCount(reached));
    if (!answer) {
      // Turned on from another device while its question was open: settings answered for it (the dialog said so).
      if (switchIsOn(scopeOf(place))) {
        placeChoice.set(place, fallback);
        continue;
      }
      return false;
    }
    placeChoice.set(place, answer.choice);
    if (answer.remember) remember = answer.choice;
  }
  const rest = paused.filter((t) => !placeOf(t));
  let restChoice = fallback;
  if (asking && questionDecides(rest)) {
    const answer = await askTurnOn(
      { kind: 'triggers', triggers: rest },
      null,
      rest.map((t) => () => clientNow().call('triggers.look', { scope: { kind: 'trigger', id: t.id } })),
      ownCount(rest),
    );
    if (!answer) return false;
    restChoice = answer.choice;
    if (answer.remember) remember = answer.choice;
  }
  const choiceOf = (trigger: Trigger): 'start' | 'skip' | undefined => {
    const place = placeOf(trigger);
    return place ? placeChoice.get(place) : restChoice;
  };
  // Every question is answered: now it changes.
  if (remember) queueTriggerSettings({ whenOnAgain: remember });
  // What this makes quiet is kept, for the Undo.
  const quietKeys: string[] = [];
  for (const place of asks) {
    if (turnOn.includes(place)) continue;
    const key = place.kind === 'all' ? QUIET_ALL : place.root;
    makeQuiet(key);
    quietKeys.push(key);
  }
  const switchedOn: Array<{ scope: SwitchScope; before: AutomationSwitch }> = [];
  for (const place of turnOn) {
    const scope = scopeOf(place);
    // Turned on from another device while the questions were open: its answer was settings' to give.
    if (switchIsOn(scope)) continue;
    const state = switchState();
    const before = place.kind === 'all' ? state.global : projectSwitch(state, place.root);
    const choice = placeChoice.get(place);
    try {
      await callSetSwitch(scope, true, choice ? { onResume: choice } : {});
      switchedOn.push({ scope, before });
    } catch (error) {
      failed('turn them on')(error);
      return true;
    }
  }
  const results = await Promise.allSettled(paused.map((t) => setTriggerPaused(t, false, choiceOf(t))));
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length > 0) failed(paused.length === 1 ? 'resume it' : `resume ${failures.length} of ${paused.length}`)(failures[0]);
  const resumed = paused.filter((_, i) => results[i]!.status === 'fulfilled');
  if (resumed.length === 0) return true;
  // Undo pauses again what you had paused, and turns off again the switches this turned on (as they were), and ends
  // the quiet window it started. One that Seshboard or an import paused stays resumed: a pause from here can't put its
  // reason back.
  const { again, kept } = splitUndoResume(resumed);
  const undo = () =>
    void Promise.allSettled([...again.map((t) => setTriggerPaused(t, true)), ...switchedOn.map((s) => putSwitchBack(s.scope, s.before))]).then((undone) => {
      for (const key of quietKeys) clearQuiet(key);
      const bad = undone.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
      if (bad.length > 0) return failed('undo all of it')(bad[0]);
      const note = undoResumeNote(again.length, kept);
      if (note) toast(note);
    });
  // Only when something was really skipped: by its own choice, the answer, or the setting.
  const skipped = resumed.some((t) => effectiveAfterPause(t, choiceOf(t), settings.whenOnAgain) === 'skip');
  // Under a quiet window the one toast of "Runs when … are on" carries the Undo too (and what it can't bring back);
  // otherwise Resumed says what happened.
  const folded = quietToast(waiting.map(refOf), resumed, options.announce ? undo : undefined, skipped ? skippedUndoNote(resumed.length) : null);
  if (options.announce && !folded) toast(resumeToastText(resumed, skipped), { undo, data: { 'data-triggers-resumed-toast': true } });
  return true;
}

/** Puts a switch a Resume turned on back as it was: off until the same time, or until you turn it on. */
async function putSwitchBack(scope: SwitchScope, before: AutomationSwitch): Promise<void> {
  // An off for a while that has ended meanwhile would be on by now anyway.
  if (before.offUntil !== null && before.offUntil <= Date.now()) return;
  await callSetSwitch(scope, false, { offUntil: before.offUntil });
}

/** Pauses triggers (one, or the selected ones); with `announce`, any count says so with an Undo that resumes them. */
export async function pauseTriggers(triggers: readonly Trigger[], options: BulkOptions = {}): Promise<void> {
  const running = triggers.filter((t) => !t.paused);
  if (running.length === 0) return;
  const results = await Promise.allSettled(running.map((t) => setTriggerPaused(t, true)));
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length > 0) failed(running.length === 1 ? 'pause it' : `pause ${failures.length} of ${running.length}`)(failures[0]);
  const done = running.filter((_, i) => results[i]!.status === 'fulfilled');
  // Undo is as if they were never paused: what came in since starts, whatever their own After a pause says. It works on
  // the triggers as they are then: one resumed meanwhile has nothing to undo.
  const ids = new Set(done.map((t) => t.id));
  const undo = () => {
    const still = useTriggers.getState().triggers.filter((t) => ids.has(t.id) && t.paused);
    void Promise.allSettled(still.map((t) => setTriggerPaused(t, false, 'start', { undo: true })));
  };
  if (options.announce && done.length > 0) toast(done.length === 1 ? `Paused ${done[0]!.name}` : `Paused ${done.length} triggers`, { undo, data: { 'data-triggers-paused-toast': true } });
}

/**
 * Changes a trigger's priority (the ⋯ menu's Priority ›), with an Undo that puts the old one back. Undo reads the trigger
 * when it is clicked: one deleted, or whose priority changed again since, is left alone and the toast says why.
 */
export async function changePriority(trigger: Trigger, priority: Trigger['priority']): Promise<void> {
  const was = priorityOf(trigger);
  if (was === priority) return;
  await setTriggerPriority(trigger, priority);
  const label = (p: Trigger['priority']) => PRIORITIES.find((x) => x.value === p)?.label ?? p;
  const undo = () => {
    const live = useTriggers.getState().triggers.find((t) => t.id === trigger.id);
    const plan = priorityUndoPlan(live, priority);
    if (plan === 'gone') return void toast(UNDO_GONE_LINE, { data: { 'data-trigger-undo-gone-toast': true } });
    if (plan === 'changed') return void toast(UNDO_CHANGED_LINE, { data: { 'data-trigger-undo-changed-toast': true } });
    void setTriggerPriority(live!, was).catch(failed('put it back'));
  };
  toast(`${trigger.name} is now ${label(priority).toLowerCase()} priority`, { undo, data: { 'data-trigger-priority-toast': true } });
}

/**
 * Checks the selected triggers now: one toast for all of them, saying what the checks found. Of several, the ones a switch
 * above holds off are left out (the engine would refuse them), and the toast says so; one alone goes to the engine, which
 * says why it can't.
 */
export async function checkTriggersNow(triggers: readonly Trigger[]): Promise<void> {
  const candidates = triggers.filter((t) => !t.paused && !useTriggers.getState().checking.has(t.id));
  const state = switchState();
  const held = candidates.length > 1 ? candidates.filter((t) => heldBy(state, t.projectRoot) !== null) : [];
  const list = candidates.filter((t) => !held.includes(t));
  const leftOut = held.length ? ` ${held.length} left out: their triggers are off.` : '';
  if (list.length === 0) {
    if (held.length) toast(`Nothing checked. ${held.length === 1 ? 'Its' : 'Their'} triggers are off.`, { data: { 'data-trigger-checked-toast': true } });
    return;
  }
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
        toast(`${line.text}${leftOut}`, { tone: line.ok && !leftOut ? 'ok' : undefined, data: { 'data-trigger-checked-toast': true } });
      } else failed(`check ${list[0]!.name}`)(r.reason);
      return;
    }
    const ok = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const found = ok.reduce((n, r) => n + r.found, 0);
    const bad = list.length - ok.length;
    toast(`Checked ${ok.length} ${ok.length === 1 ? 'trigger' : 'triggers'}. ${found === 0 ? 'Nothing new.' : `${found} new ${found === 1 ? 'event' : 'events'}.`}${bad ? ` ${bad} failed.` : ''}${leftOut}`, { tone: bad || leftOut ? undefined : 'ok', data: { 'data-trigger-checked-toast': true } });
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
    return r.status === 'fulfilled' ? [{ trigger, events: r.value.events, queuedPrompts: r.value.queuedPrompts }] : [];
  });
  const bad = results.length - gone.length;
  if (bad > 0) failed(`delete ${bad === 1 ? 'one' : bad}`)((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason);
  if (gone.length === 0) return;
  toast(gone.length === 1 ? `Deleted ${gone[0]!.trigger.name}` : `Deleted ${gone.length} triggers`, {
    // Queued events come back with the prompt they were queued with.
    undo: () => void Promise.allSettled(gone.map((g) => client.call('triggers.restore', { trigger: g.trigger, events: g.events, ...(g.queuedPrompts ? { queuedPrompts: g.queuedPrompts } : {}) }))),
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
  // One at a time: a second click (or the palette) while the first asks or turns them on does nothing.
  const flow = useTriggersFlow.getState();
  if (flow.schedules || flow.schedulesBusy) return false;
  try {
    return await askAndTurnSchedulesOn();
  } finally {
    setSchedulesBusy(false);
  }
}

/** The work of `turnSchedulesOn`: busy while it asks the engine, not while its dialog waits for you. */

async function askAndTurnSchedulesOn(): Promise<boolean> {
  let found: ResultOf<Contract, 'schedules.dueWhileOff'> | null = null;
  setSchedulesBusy(true);
  try {
    found = await clientNow().call('schedules.dueWhileOff', {});
  } catch {
    // Nobody could say what came due: each schedule follows its own Missed setting, as after Seshboard was closed.
  }
  let run: string[] | undefined;
  if (found && found.due.length > 0) {
    setSchedulesBusy(false);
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
  setSchedulesBusy(true);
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
 * for a while keeps its time), and one Undo puts each back as it was. The toast and the Undo hold only the switches that
 * went off: one that failed said so on its own.
 */
export async function turnAllAutomationOff(): Promise<void> {
  const now = Date.now();
  const triggersOn = useTriggers.getState().settings.switch.on;
  const schedulesOn = useSchedules.getState().switch.on;
  const [triggersOff, schedulesOff] = await Promise.all([triggersOn ? switchTriggersOff({ kind: 'all' }, 'manual', now) : null, schedulesOn ? switchSchedulesOff('manual', now) : null]);
  const done = [triggersOff, schedulesOff].filter((d): d is TurnedOff => d !== null);
  if (done.length === 0) return;
  const what = triggersOff && schedulesOff ? 'All triggers and schedules are off' : triggersOff ? 'All triggers are off' : 'All schedules are off';
  toast(what, { undo: () => void Promise.all(done.map((d) => d.undo())).catch(failed('put them back')), data: { 'data-automation-off-toast': true } });
}
