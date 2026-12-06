import { backOnLine, dayDiff, describeHours, triggerHoldLine, MORNING_HOUR, needsYouReason, OFF_CHOICES, offUntilFor, pad2 as pad, pausedByImport, pausedBySeshboard, untilClock, type ActiveHours, type AutomationSwitch, type OffChoice, type ProjectTriggerSwitch, type Trigger, type TriggerAfterPause, type TriggerLookResult, type TriggerSettings, type TurnOnChoice } from '@seshboard/protocol/client';

// The words and rules the Triggers view shares with the tray and the phone are in `packages/protocol/src/automationSwitch.ts`.
export { backOnLine, MORNING_HOUR, needsYouReason, OFF_CHOICES, offUntilFor, pausedByImport, pausedBySeshboard, untilClock, type OffChoice };

// The three switches of a trigger (all triggers, its project's, its own), what they say about a trigger, and the rules
// of the dialogs that ask when one goes on. Without React or the stores, so they are tested on their own.

/** A switch that is on: what a project without a stored switch has. */
export const SWITCH_ON: AutomationSwitch = { on: true, offSince: null, offUntil: null };

/** What the engine sends before Triggers settings exist; the same defaults as the contract's. */
export const DEFAULT_TRIGGER_SETTINGS: TriggerSettings = {
  switch: SWITCH_ON,
  whenOnAgain: 'start',
  maxAtOnce: null,
  highSlots: 0,
  projectOrder: [],
  maxStartsPerDay: null,
  activeHours: null,
  usageGuardPercent: null,
  fitWithAi: { profileId: null, model: null },
  newTriggers: { waiting: 'none', maxWaiting: 10, intervalMinutes: 5, profileId: null, model: null, workspace: 'worktree', stateLabels: false, doneWhenFinished: false },
};

/** Most slots Keep slots for High may hold under a cap: Normal and Low always keep at least one. 0 without a cap. */
export const highSlotsMax = (cap: number | null): number => (cap === null ? 0 : Math.max(0, cap - 1));

/** The slots kept for High as they count under `cap`: never more than `highSlotsMax`. Without a cap the stored number stands. */
export const clampHighSlots = (highSlots: number, cap: number | null): number => (cap === null ? highSlots : Math.min(highSlots, highSlotsMax(cap)));

/** What to save when Most at once changes: the cap, and Keep slots for High brought down with it when it no longer fits. */
export function capPatch(cap: number | null, highSlots: number): Pick<TriggerSettings, 'maxAtOnce'> & Partial<Pick<TriggerSettings, 'highSlots'>> {
  const fits = clampHighSlots(highSlots, cap);
  return fits === highSlots ? { maxAtOnce: cap } : { maxAtOnce: cap, highSlots: fits };
}

/** The two switches above a trigger's own. */
export interface SwitchState {
  global: AutomationSwitch;
  projects: readonly ProjectTriggerSwitch[];
  /** Triggers settings' active hours, for a trigger without its own; left out where nobody reads them. */
  hours?: ActiveHours | null;
}

/** A project's triggers switch; a project without one is on. */
export const projectSwitch = (state: SwitchState, root: string): AutomationSwitch => state.projects.find((p) => p.root === root)?.switch ?? SWITCH_ON;

/** Which higher switch is off for a trigger of `root`: all triggers first, then its project; null when both are on. */
export type Held = { kind: 'all' } | { kind: 'project'; root: string } | null;
export function heldBy(state: SwitchState, root: string): Held {
  if (!state.global.on) return { kind: 'all' };
  return projectSwitch(state, root).on ? null : { kind: 'project', root };
}

/** What a trigger is doing: running, paused, or held by a higher switch (its own switch stays as set). */
export type TriggerRunState = 'running' | 'paused' | 'off-all' | 'off-project';

/** A paused trigger says so first (it would not run on its own), then the higher switch that is off. */
export function runState(trigger: Pick<Trigger, 'paused' | 'projectRoot'>, state: SwitchState): TriggerRunState {
  if (trigger.paused) return 'paused';
  const held = heldBy(state, trigger.projectRoot);
  return held === null ? 'running' : held.kind === 'all' ? 'off-all' : 'off-project';
}

/**
 * Why a trigger doesn't run, in the words its row uses: "Off: all triggers are off", "Off: triggers of this project are
 * off", "Paused" or "Paused by Seshboard: gh is signed out". Null while it runs.
 */
export function whyNotRunning(trigger: Pick<Trigger, 'paused' | 'pausedReason' | 'projectRoot'>, state: SwitchState): string | null {
  const held = heldBy(state, trigger.projectRoot);
  return triggerHoldLine(trigger, held === null ? null : held.kind);
}

/** How many triggers are in each state, for the summary line, the rail and the sidebar's counts. */
export interface Counts {
  total: number;
  /** Running now. */
  on: number;
  /** Paused by you or by Seshboard. */
  paused: number;
  /** Paused by you (or by an import, which waits for you too). */
  pausedByYou: number;
  /** Paused by Seshboard (gh signed out, a repository it can't read). */
  pausedBySeshboard: number;
  /** Not paused, but held by an off switch above. */
  off: number;
  needsYou: number;
}

export function countTriggers(triggers: readonly Trigger[], state: SwitchState, now: number): Counts {
  const counts: Counts = { total: triggers.length, on: 0, paused: 0, pausedByYou: 0, pausedBySeshboard: 0, off: 0, needsYou: 0 };
  for (const trigger of triggers) {
    const run = runState(trigger, state);
    if (run === 'running') counts.on++;
    else if (run === 'paused') {
      counts.paused++;
      if (pausedBySeshboard(trigger)) counts.pausedBySeshboard++;
      else counts.pausedByYou++;
    } else counts.off++;
    if (needsYouReason(trigger, now)) counts.needsYou++;
  }
  return counts;
}

/** A part of the summary line: plain, or in the needs-you colour. */
export interface SummaryPart {
  text: string;
  tone?: 'warn';
}

/**
 * The line under the title: "7 on · 2 paused · 1 needs you", "All off", or "No triggers yet". When they are back on is
 * said once, beside the switch (`backOnLine`). Parts, so the one that needs you can take its colour.
 */
export function summaryParts(counts: Counts, global: AutomationSwitch): SummaryPart[] {
  if (!global.on) return [{ text: 'All off' }];
  if (counts.total === 0) return [{ text: 'No triggers yet' }];
  return [
    { text: `${counts.on} on` },
    ...(counts.paused ? [{ text: `${counts.paused} paused` }] : []),
    ...(counts.off ? [{ text: `${counts.off} off` }] : []),
    ...(counts.needsYou ? [{ text: `${counts.needsYou} ${counts.needsYou === 1 ? 'needs' : 'need'} you`, tone: 'warn' as const }] : []),
  ];
}

/** The summary as one sentence, for screen readers and the rail's label. */
export const summaryText = (parts: readonly SummaryPart[]): string => parts.map((p) => p.text).join(' · ');

/** What the rail's icon shows: an off mark while all triggers are off, a caution dot while one needs you. */
export interface RailState {
  off: boolean;
  attention: boolean;
}
export const railState = (counts: Counts, global: AutomationSwitch): RailState => ({ off: !global.on, attention: counts.needsYou > 0 });

/** The rail's tooltip: "Triggers on · 7 on, 2 paused · 1 needs you", or "Triggers off until 14:00". */
export function railTip(counts: Counts, global: AutomationSwitch, now: number): string {
  if (!global.on) return global.offUntil === null ? 'Triggers off' : `Triggers off until ${untilClock(global.offUntil, now)}`;
  if (counts.total === 0) return 'Triggers on · none yet';
  const states = [`${counts.on} on`, ...(counts.paused ? [`${counts.paused} paused`] : []), ...(counts.off ? [`${counts.off} off`] : [])].join(', ');
  return `Triggers on · ${states}${counts.needsYou ? ` · ${counts.needsYou} need${counts.needsYou === 1 ? 's' : ''} you` : ''}`;
}

// --- Off for a while ---------------------------------------------------------------------------------------------

/** How long, in words for a dialog: "a few minutes", "12 minutes", "3 hours", "2 days". */
export function durationWords(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 2) return 'a minute';
  if (minutes < 60) return `${minutes} minutes`;
  const hours = Math.round(ms / 3_600_000);
  if (hours < 2) return 'an hour';
  if (hours < 48) return `${hours} hours`;
  return `${Math.round(ms / 86_400_000)} days`;
}

// --- Turning on again ----------------------------------------------------------------------------------------------

/**
 * The title of one question for several switches: "Triggers were off" (only all triggers), "Triggers of acme and docs
 * were off", or "All triggers and the triggers of acme were off".
 */
export function placesTitle(all: boolean, names: readonly string[]): string {
  const list = names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  if (names.length === 0) return 'Triggers were off';
  return all ? `All triggers and the triggers of ${list} were off` : `Triggers of ${list} were off`;
}

/** What the dialog's title says: "Triggers were off for 3 hours" (for a project: "Triggers of docs-site were off for 3 hours"). */
export function turnOnTitle(subject: { kind: 'all' } | { kind: 'project'; name: string } | { kind: 'trigger'; name: string }, offForMs: number | null): string {
  const length = offForMs === null ? '' : ` for ${durationWords(offForMs)}`;
  if (subject.kind === 'all') return `Triggers were off${length}`;
  if (subject.kind === 'project') return `Triggers of ${subject.name} were off${length}`;
  return `${subject.name} was paused${length}`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * What a look found, in one sentence for the dialog: "About 6 new issues and 2 failed runs came in meanwhile." Null while
 * the look has not answered (or failed): the dialog then leaves the counts out. `waiting` events are added after.
 */
export function lookLine(look: TriggerLookResult | null): string | null {
  if (!look) return null;
  const found = [look.issues ? plural(look.issues, 'new issue', 'new issues') : null, look.prs ? plural(look.prs, 'new review request', 'new review requests') : null, look.runs ? plural(look.runs, 'failed run', 'failed runs') : null].filter((x): x is string => x !== null);
  const list = found.length <= 1 ? (found[0] ?? '') : `${found.slice(0, -1).join(', ')} and ${found.at(-1)}`;
  const hedge = look.complete ? '' : 'At least ';
  const sentence = found.length === 0 ? (look.complete ? 'Nothing new came in meanwhile.' : 'Nothing new found so far.') : `${hedge || 'About '}${list} came in meanwhile.`;
  return look.waiting > 0 ? `${sentence} ${plural(look.waiting, 'event was', 'events were')} already waiting.` : sentence;
}

/** Whether going on asks: only with "Ask" in Triggers settings; the others answer for you. */
export const asksOnTurnOn = (choice: TurnOnChoice): boolean => choice === 'ask';

/** What `onResume` a settings choice sends when nobody is asked; `ask` has no answer here (the engine starts). */
export const resumeFor = (choice: TurnOnChoice): 'start' | 'skip' | undefined => (choice === 'start' ? 'start' : choice === 'skip' ? 'skip' : undefined);

// --- A trigger's own choice (`afterPause`) ------------------------------------------------------------------------------

/** A trigger's own choice for what came in while it was off; null on the default (the turn-on's answer, else settings). */
export const ownAfterPause = (trigger: { afterPause?: TriggerAfterPause }): 'start' | 'skip' | null => (trigger.afterPause === 'start' || trigger.afterPause === 'skip' ? trigger.afterPause : null);

/**
 * What a trigger does with what came in while it was off: its own choice, else the turn-on's answer, else Triggers
 * settings, where Ask starts (nothing is skipped unless someone asked for it).
 */
export function effectiveAfterPause(trigger: { afterPause?: TriggerAfterPause }, answer: 'start' | 'skip' | undefined, whenOnAgain: TurnOnChoice): 'start' | 'skip' {
  return ownAfterPause(trigger) ?? answer ?? (whenOnAgain === 'skip' ? 'skip' : 'start');
}

/**
 * The triggers that run once the `turningOn` switches are on and `resuming` are resumed, by the engine's rule: not
 * paused, and all three switches on. What a turn-on's answer can reach, and what its "own choice" line counts.
 */
export function runAfter<T extends Pick<Trigger, 'id' | 'paused' | 'projectRoot'>>(triggers: readonly T[], state: SwitchState, turningOn: readonly PlaceRef[], resuming: ReadonlySet<string> = new Set()): T[] {
  const allOn = state.global.on || turningOn.some((p) => p.kind === 'all');
  if (!allOn) return [];
  const projectOn = (root: string) => projectSwitch(state, root).on || turningOn.some((p) => p.kind === 'project' && p.root === root);
  return triggers.filter((t) => (!t.paused || resuming.has(t.id)) && projectOn(t.projectRoot));
}

/** Whether a turn-on question decides anything: some trigger it reaches is on the default. None: it isn't asked. */
export const questionDecides = (reached: ReadonlyArray<{ afterPause?: TriggerAfterPause }>): boolean => reached.some((t) => ownAfterPause(t) === null);

/** The dialog's line for the triggers its answer doesn't reach: "2 triggers follow their own choice." Null for none. */
export const ownChoiceLine = (count: number): string | null => (count <= 0 ? null : count === 1 ? '1 trigger follows its own choice.' : `${count} triggers follow their own choice.`);

/** What Use the default means now, from Triggers settings, for the editor: "start what came in". */
export function afterPauseDefaultWords(whenOnAgain: TurnOnChoice): string {
  if (whenOnAgain === 'skip') return 'skip it';
  if (whenOnAgain === 'ask') return 'ask when they go on again (start it when nobody can answer)';
  return 'start what came in';
}

/** A trigger's own choice in its card's details: "After a pause: skips". Null on the default. */
export function afterPauseDetail(trigger: { afterPause?: TriggerAfterPause }): string | null {
  const own = ownAfterPause(trigger);
  return own === null ? null : own === 'skip' ? 'After a pause: skips' : 'After a pause: starts what came in';
}

/** Its own active hours on its card ("Active Mon to Fri, 09:00 to 18:00"); nothing while it follows Triggers settings or runs any time. */
export const hoursDetail = (trigger: Pick<Trigger, 'activeHours'>): string | null => (trigger.activeHours ? `Active ${describeHours(trigger.activeHours)}` : null);

/**
 * What the toast says when a switch went on from another device (the phone, the menu bar) while its dialog was open: the
 * answer is not needed, and what came in was dealt with as Triggers settings say (Ask starts, as nobody could answer).
 */
export const turnedElsewhereLine = (whenOnAgain: TurnOnChoice): string => `Turned on from another device. ${whenOnAgain === 'skip' ? 'What came in was skipped.' : 'What came in starts, oldest first.'}`;

/** The same for schedules: each follows its own Missed setting. */
export const SCHEDULES_ELSEWHERE_LINE = 'Turned on from another device. Each schedule followed its own Missed setting.';

// --- "Only this trigger": ten quiet minutes ------------------------------------------------------------------------------

/** How long a project (or all triggers) is not asked about again after "Only this trigger". */
export const QUIET_MS = 10 * 60_000;
/** The key of the global switch in the quiet window; a project's is its folder. */
export const QUIET_ALL = '*';

/** The places that got "Only this trigger", with when each stops being quiet. UI memory only, never stored. */
export type QuietWindows = ReadonlyMap<string, number>;

/** Whether `key` (a project's folder, or `QUIET_ALL`) is quiet now. */
export const isQuiet = (windows: QuietWindows, key: string, now: number): boolean => (windows.get(key) ?? 0) > now;

/** Each answer starts the ten minutes again. */
export function startQuiet(windows: QuietWindows, key: string, now: number): QuietWindows {
  const next = new Map([...windows].filter(([, until]) => until > now));
  next.set(key, now + QUIET_MS);
  return next;
}

/** Ends the quiet of a place (it was turned on, or the toast's "Turn them on" was used). */
export function endQuiet(windows: QuietWindows, key: string): QuietWindows {
  const next = new Map(windows);
  next.delete(key);
  return next;
}

/** A switch that is off over some of the triggers being turned on, and how many of them are under it. */
export type OffAsk = { kind: 'all'; count: number } | { kind: 'project'; root: string; count: number };

/** A switch, as the triggers under it are told apart: all triggers, or one project's. */
export type PlaceRef = { kind: 'all' } | { kind: 'project'; root: string };

/** The triggers under a switch: all of them for all triggers, those of the project for a project's. */
export const underPlace = <T extends Pick<Trigger, 'projectRoot'>>(place: PlaceRef, triggers: readonly T[]): T[] => (place.kind === 'all' ? [...triggers] : triggers.filter((t) => t.projectRoot === place.root));

/** The triggers under any of the switches (each once). */
export function underAny<T extends Pick<Trigger, 'projectRoot'>>(places: readonly PlaceRef[], triggers: readonly T[]): T[] {
  if (places.some((p) => p.kind === 'all')) return [...triggers];
  const roots = new Set(places.flatMap((p) => (p.kind === 'project' ? [p.root] : [])));
  return triggers.filter((t) => roots.has(t.projectRoot));
}

/**
 * What the higher switches say about turning on `triggers` (one, or a bulk Resume): the switches that are off among
 * them, global first, each with how many of the triggers are under it (all of them for all triggers). A switch that is
 * quiet (answered "Only this trigger" a moment ago) is listed in `quiet` instead, with its count.
 */
export function offAmong(triggers: readonly Pick<Trigger, 'projectRoot'>[], state: SwitchState, windows: QuietWindows, now: number): { asks: OffAsk[]; quiet: OffAsk[] } {
  const asks: OffAsk[] = [];
  const quiet: OffAsk[] = [];
  if (!state.global.on && triggers.length > 0) (isQuiet(windows, QUIET_ALL, now) ? quiet : asks).push({ kind: 'all', count: triggers.length });
  const counts = new Map<string, number>();
  for (const trigger of triggers) if (!projectSwitch(state, trigger.projectRoot).on) counts.set(trigger.projectRoot, (counts.get(trigger.projectRoot) ?? 0) + 1);
  for (const [root, count] of counts) (isQuiet(windows, root, now) ? quiet : asks).push({ kind: 'project', root, count });
  return { asks, quiet };
}

/**
 * What Undo does after a Resume: it pauses again the triggers you had paused. One with a reason stays resumed, since a
 * pause from here can't put the reason back: one Seshboard paused (gh signed out) is paused again by its next check if
 * the problem is still there, and one an import paused would lose the note that keeps the phone from resuming it.
 */
export function splitUndoResume<T extends Pick<Trigger, 'paused' | 'pausedReason'>>(resumed: readonly T[]): { again: T[]; kept: T[] } {
  const kept = (t: T) => pausedBySeshboard(t) || pausedByImport(t);
  return { again: resumed.filter((t) => !kept(t)), kept: resumed.filter(kept) };
}

/**
 * The line after such an Undo, only when something stays resumed: "2 paused again. 1 paused by Seshboard stays on.",
 * "1 imported stays on." `kept` are the triggers as they were before the Resume.
 */
export function undoResumeNote(again: number, kept: ReadonlyArray<Pick<Trigger, 'paused' | 'pausedReason'>>): string | null {
  if (kept.length === 0) return null;
  const imported = kept.filter((t) => pausedByImport(t)).length;
  const bySeshboard = kept.length - imported;
  const who = [bySeshboard ? `${bySeshboard} paused by Seshboard` : null, imported ? `${imported} imported` : null].filter(Boolean).join(' and ');
  return `${again ? `${again} paused again. ` : ''}${who} ${kept.length === 1 ? 'stays' : 'stay'} on.`;
}

/** After Skip, what was skipped can't come back: "Undo pauses it again. What was skipped stays skipped." */
export const skippedUndoNote = (count: number): string => `Undo pauses ${count === 1 ? 'it' : 'them'} again. What was skipped stays skipped.`;

/** "Resumed CI on main". After Skip, what was skipped can't come back, so the toast says Undo only pauses again. */
export function resumeToastText(resumed: readonly Pick<Trigger, 'name'>[], skipped: boolean): string {
  const one = resumed.length === 1;
  const what = one ? `Resumed ${resumed[0]!.name}` : `Resumed ${resumed.length} triggers`;
  return skipped ? `${what}. ${skippedUndoNote(resumed.length)}` : what;
}

/**
 * What undoing a turn-off puts back: the switch as it was, on, or off until the same time. Back on, it is an Undo (`undo`):
 * as if it never went off, so what came in since starts for every trigger, whatever its own After a pause says.
 */
export function undoOff(before: AutomationSwitch): { on: boolean; offUntil?: number | null; onResume?: 'start'; undo?: true } {
  // It was on a moment ago: what came in since is kept, so the next check finds it.
  return before.on ? { on: true, onResume: 'start', undo: true } : { on: false, offUntil: before.offUntil };
}

/** The project-off dialog's title and sentence for one trigger or several. */
export function projectOffCopy(subject: { kind: 'all' } | { kind: 'project'; name: string }, triggerNames: readonly string[]): { title: string; body: string; turnOn: string; only: string } {
  const where = subject.kind === 'all' ? 'all triggers' : `${subject.name}'s triggers`;
  const single = triggerNames.length === 1;
  return {
    title: subject.kind === 'all' ? 'All triggers are off' : `Triggers of ${subject.name} are off`,
    body: single ? `“${triggerNames[0]}” will only run once they are on.` : `${triggerNames.length} of these will only run once they are on.`,
    turnOn: `Turn on ${where} too`,
    only: single ? 'Only this trigger' : 'Only these triggers',
  };
}

/** The toast after "Only this trigger", while its place is quiet: "Runs when docs-site's triggers are on". */
export const quietToastText = (subject: { kind: 'all' } | { kind: 'project'; name: string }, count = 1): string => `${count === 1 ? 'Runs' : 'Run'} when ${subject.kind === 'all' ? 'all triggers' : `${subject.name}'s triggers`} are on`;

// --- Schedules -----------------------------------------------------------------------------------------------------

/** The Schedules dialog's title: "Schedules were off from 09:00 to 13:30". */
export function schedulesOffTitle(offSince: number | null, now: number): string {
  if (offSince === null) return 'Schedules were off';
  const clock = (at: number) => `${pad(new Date(at).getHours())}:${pad(new Date(at).getMinutes())}`;
  const from = dayDiff(offSince, now) === 0 ? clock(offSince) : `${new Date(offSince).toLocaleDateString(undefined, { weekday: 'short' })} ${clock(offSince)}`;
  return `Schedules were off from ${from} to ${clock(now)}`;
}

/** When a schedule came due: "09:00" today, "yesterday 09:00", "Mon 09:00" within the week, else the date. */
export function dueClock(at: number, now: number): string {
  const d = new Date(at);
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const days = dayDiff(at, now);
  if (days === 0) return time;
  if (days === -1) return `yesterday ${time}`;
  if (days > -7) return `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`;
  return `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${time}`;
}

/** One schedule of the dialog: "acme-store · due 09:00", "due Mon 09:00", or "due 3 times, runs once". */
export function dueLine(due: { count: number; firstDueAt: number }, project: string, now: number): string {
  const when = due.count > 1 ? `due ${due.count} times, runs once` : `due ${dueClock(due.firstDueAt, now)}`;
  return `${project} · ${when}`;
}

/** Which schedules the dialog starts ticked: the ones whose Missed setting is Run it. */
export const defaultRuns = (due: ReadonlyArray<{ scheduleId: string; runByDefault: boolean }>): string[] => due.filter((d) => d.runByDefault).map((d) => d.scheduleId);
