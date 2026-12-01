import { create } from 'zustand';
import type { Trigger, TriggerLookResult } from '@seshboard/protocol/client';
import { endQuiet, startQuiet, type QuietWindows } from './triggerSwitches.ts';

// The questions the switches ask: which dialog is open, and what it will answer with. The flows that ask
// (`triggersActions.ts`) wait on these answers; `TriggersDialogs` shows them.

/** What a turn-on dialog is about: all triggers, one project's, or the triggers being resumed. */
export type TurnOnSubject = { kind: 'all' } | { kind: 'project'; root: string; name: string } | { kind: 'places'; all: boolean; names: string[] } | { kind: 'triggers'; triggers: Trigger[] };

/** The answer of a turn-on dialog: what happens with what came in, and whether to stop asking. */
export interface TurnOnAnswer {
  choice: 'start' | 'skip';
  remember: boolean;
}

export interface TurnOnRequest {
  subject: TurnOnSubject;
  /** How long it was off, from the switch; null for paused triggers. */
  offForMs: number | null;
  /** How many of the triggers it reaches follow their own choice (`afterPause`), so the answer doesn't change them. */
  ownChoice: number;
  /** What a look found; null until it answers, and for good when it failed. */
  look: TriggerLookResult | null;
  resolve(answer: TurnOnAnswer | null): void;
}

/** A switch that is off over triggers about to be resumed, with how many of them are under it. */
export type OffPlace = { kind: 'all'; count: number } | { kind: 'project'; root: string; name: string; count: number };
export type ProjectOffAnswer = 'turn-on' | 'only';

export interface ProjectOffRequest {
  places: OffPlace[];
  triggers: Trigger[];
  resolve(answer: ProjectOffAnswer | null): void;
}

/** One schedule that came due while schedules were off. */
export interface DueSchedule {
  scheduleId: string;
  name: string;
  project: string;
  firstDueAt: number;
  count: number;
  runByDefault: boolean;
}

export interface SchedulesRequest {
  offSince: number | null;
  due: DueSchedule[];
  /** The ids to run once; empty: skip them all; null: the dialog was closed, nothing changes. */
  resolve(run: string[] | null): void;
}

interface FlowState {
  turnOn: TurnOnRequest | null;
  projectOff: ProjectOffRequest | null;
  schedules: SchedulesRequest | null;
  /** Turning schedules on is under way (asking the engine what came due, or switching): the switch shows it and waits. */
  schedulesBusy: boolean;
  /** Places that got "Only this trigger" a moment ago (`QUIET_MS`), so they are not asked again. UI memory only. */
  quiet: QuietWindows;
}

export const useTriggersFlow = create<FlowState>()(() => ({ turnOn: null, projectOff: null, schedules: null, schedulesBusy: false, quiet: new Map() }));

export const setTurnOn = (turnOn: TurnOnRequest | null) => useTriggersFlow.setState({ turnOn });
export const setProjectOff = (projectOff: ProjectOffRequest | null) => useTriggersFlow.setState({ projectOff });
export const setSchedulesRequest = (schedules: SchedulesRequest | null) => useTriggersFlow.setState({ schedules });
export const setSchedulesBusy = (schedulesBusy: boolean) => useTriggersFlow.setState({ schedulesBusy });

/** Fills in what a look found, once it answers (only while that dialog is still the one open). */
export function fillLook(request: TurnOnRequest, look: TriggerLookResult | null): void {
  if (useTriggersFlow.getState().turnOn === request) useTriggersFlow.setState({ turnOn: { ...request, look } });
}

export const makeQuiet = (key: string, now = Date.now()) => useTriggersFlow.setState((s) => ({ quiet: startQuiet(s.quiet, key, now) }));
export const clearQuiet = (key: string) => useTriggersFlow.setState((s) => ({ quiet: endQuiet(s.quiet, key) }));
