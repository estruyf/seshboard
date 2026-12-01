import type { AutomationSwitch, ProjectTriggerSwitch, Trigger, TriggerLookResult, TriggerSettings, TurnOnChoice } from '@seshboard/protocol/client';

// The three switches of a trigger (all triggers, its project's, its own), what they say about a trigger, and the rules
// of the dialogs that ask when one goes on. Without React or the stores, so they are tested on their own.

/** A switch that is on: what a project without a stored switch has. */
export const SWITCH_ON: AutomationSwitch = { on: true, offSince: null, offUntil: null };

/** What the engine sends before Triggers settings exist; the same defaults as the contract's. */
export const DEFAULT_TRIGGER_SETTINGS: TriggerSettings = {
  switch: SWITCH_ON,
  whenOnAgain: 'ask',
  maxAtOnce: null,
  maxStartsPerDay: null,
  activeHours: null,
  usageGuardPercent: null,
  newTriggers: { waiting: 'none', maxWaiting: 10, intervalMinutes: 5, profileId: null, model: null, workspace: 'worktree', stateLabels: false, doneWhenFinished: false },
};

/** The two switches above a trigger's own. */
export interface SwitchState {
  global: AutomationSwitch;
  projects: readonly ProjectTriggerSwitch[];
}

/** A project's triggers switch; a project without one is on. */
export const projectSwitch = (state: SwitchState, root: string): AutomationSwitch => state.projects.find((p) => p.root === root)?.switch ?? SWITCH_ON;

/** Which higher switch is off for a trigger of `root`: all triggers first, then its project; null when both are on. */
export type Held = { kind: 'all' } | { kind: 'project'; root: string } | null;
export function heldBy(state: SwitchState, root: string): Held {
  if (!state.global.on) return { kind: 'all' };
  return projectSwitch(state, root).on ? null : { kind: 'project', root };
}

/** Whether the reason a trigger is paused is Seshboard's (not yours, and not an import's note). */
export const pausedBySeshboard = (trigger: Pick<Trigger, 'paused' | 'pausedReason'>): boolean => trigger.paused && !!trigger.pausedReason && !/^imported/i.test(trigger.pausedReason);

/** "gh is signed out." as "gh is signed out". */
const bare = (reason: string) => reason.replace(/\.$/, '');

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
  switch (runState(trigger, state)) {
    case 'running':
      return null;
    case 'off-all':
      return 'Off: all triggers are off';
    case 'off-project':
      return 'Off: triggers of this project are off';
    case 'paused':
      if (pausedBySeshboard(trigger)) return `Paused by Seshboard: ${bare(trigger.pausedReason!)}`;
      return trigger.pausedReason ? `Paused: ${bare(trigger.pausedReason)}` : 'Paused';
  }
}

/** Why a trigger needs you: Seshboard paused it, its checks fail, or GitHub asked it to slow down. Null when it doesn't. */
export function needsYouReason(trigger: Pick<Trigger, 'paused' | 'pausedReason' | 'failures' | 'lastError' | 'blockedUntil'>, now: number): string | null {
  if (pausedBySeshboard(trigger)) return `Paused by Seshboard: ${bare(trigger.pausedReason!)}`;
  if (trigger.paused) return null;
  if (trigger.failures > 0) return `The last ${trigger.failures === 1 ? 'check' : `${trigger.failures} checks`} failed${trigger.lastError ? `: ${bare(trigger.lastError)}` : ''}`;
  if (trigger.blockedUntil !== null && trigger.blockedUntil > now) return 'GitHub asked to slow down';
  return null;
}

/** How many triggers are in each state, for the summary line, the rail and the sidebar's counts. */
export interface Counts {
  total: number;
  /** Running now. */
  on: number;
  /** Paused by you or by Seshboard. */
  paused: number;
  /** Not paused, but held by an off switch above. */
  off: number;
  needsYou: number;
}

export function countTriggers(triggers: readonly Trigger[], state: SwitchState, now: number): Counts {
  const counts: Counts = { total: triggers.length, on: 0, paused: 0, off: 0, needsYou: 0 };
  for (const trigger of triggers) {
    const run = runState(trigger, state);
    if (run === 'running') counts.on++;
    else if (run === 'paused') counts.paused++;
    else counts.off++;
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
 * The line under the title: "7 on · 2 paused · 1 needs you", "All off · back on at 14:00", or "No triggers yet".
 * Parts, so the one that needs you can take its colour.
 */
export function summaryParts(counts: Counts, global: AutomationSwitch, now: number): SummaryPart[] {
  if (!global.on) return [{ text: 'All off' }, { text: backOnLine(global.offUntil, now) }];
  if (counts.total === 0) return [{ text: 'No triggers yet' }];
  return [
    { text: `${counts.on} on` },
    ...(counts.paused ? [{ text: `${counts.paused} paused` }] : []),
    ...(counts.off ? [{ text: `${counts.off} off` }] : []),
    ...(counts.needsYou ? [{ text: `${counts.needsYou} needs you`, tone: 'warn' as const }] : []),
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

/** The choices of the "off for a while" menu. */
export type OffChoice = 'hour' | 'tomorrow' | 'manual';
export const OFF_CHOICES: ReadonlyArray<{ value: OffChoice; label: string }> = [
  { value: 'hour', label: 'Off for 1 hour' },
  { value: 'tomorrow', label: 'Off until tomorrow morning' },
  { value: 'manual', label: 'Off until I turn it on' },
];

/** The morning "until tomorrow morning" ends at, local time. */
export const MORNING_HOUR = 8;

/** When a choice turns the switch on by itself; null: only you do. Before 6 in the morning, "tomorrow morning" is this one. */
export function offUntilFor(choice: OffChoice, now: number): number | null {
  if (choice === 'manual') return null;
  if (choice === 'hour') return now + 3_600_000;
  const morning = new Date(now);
  morning.setHours(MORNING_HOUR, 0, 0, 0);
  if (new Date(now).getHours() >= 6 || morning.getTime() <= now) morning.setDate(morning.getDate() + 1);
  return morning.getTime();
}

const pad = (n: number) => String(n).padStart(2, '0');
const dayDiff = (at: number, now: number) => {
  const a = new Date(at);
  const n = new Date(now);
  return Math.round((Date.UTC(a.getFullYear(), a.getMonth(), a.getDate()) - Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())) / 86_400_000);
};

/** "14:00" today, "tomorrow 08:00", else "Mon 08:00". */
export function untilClock(at: number, now: number): string {
  const d = new Date(at);
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const days = dayDiff(at, now);
  if (days <= 0) return time;
  if (days === 1) return `tomorrow ${time}`;
  return `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`;
}

/** "back on at 14:00", "back on tomorrow 08:00" or, with nobody to turn it on by itself, "until you turn it on". */
export function backOnLine(offUntil: number | null, now: number): string {
  if (offUntil === null) return 'until you turn it on';
  const when = untilClock(offUntil, now);
  return /^\d/.test(when) ? `back on at ${when}` : `back on ${when}`;
}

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

/** What `onResume` a settings choice sends when nobody is asked; `ask` has no answer here (the engine skips). */
export const resumeFor = (choice: TurnOnChoice): 'start' | 'skip' | undefined => (choice === 'start' ? 'start' : choice === 'skip' ? 'skip' : undefined);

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
 * What Undo does after a Resume: it pauses again the triggers you had paused. One Seshboard paused (gh signed out) stays
 * resumed: its next check pauses it again if the problem is still there.
 */
export function splitUndoResume<T extends Pick<Trigger, 'paused' | 'pausedReason'>>(resumed: readonly T[]): { again: T[]; kept: T[] } {
  return { again: resumed.filter((t) => !pausedBySeshboard(t)), kept: resumed.filter((t) => pausedBySeshboard(t)) };
}

/** The line after such an Undo, only when something stays resumed: "2 paused again. 1 paused by Seshboard stays on." */
export const undoResumeNote = (again: number, kept: number): string | null => (kept > 0 ? `${again} paused again. ${kept} paused by Seshboard stays on.` : null);

/** What undoing a turn-off puts back: the switch as it was, on, or off until the same time. */
export function undoOff(before: AutomationSwitch): { on: boolean; offUntil?: number | null; onResume?: 'start' } {
  // It was on a moment ago: what came in since is kept, so the next check finds it.
  return before.on ? { on: true, onResume: 'start' } : { on: false, offUntil: before.offUntil };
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
