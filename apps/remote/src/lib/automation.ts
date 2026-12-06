import { backOnLine, describeHours, needsYouReason, pausedByImport, triggerHoldLine, untilClock, type RemoteAutomation, type RemoteTrigger } from '@seshboard/protocol/remote-client';

// The phone's page for triggers and schedules (`automation.*`): what a row says, how the list is ordered, and the lines
// under the two switches. Without React, so they are tested on their own. The words are the computer's own
// (`packages/protocol/src/automationSwitch.ts`).

/** A trigger as the page draws it. */
export interface TriggerRow {
  id: string;
  name: string;
  project: string;
  /** What the row says about it: why it doesn't run ("Off: all triggers are off", "Paused by Seshboard: gh is signed out"), else null. */
  why: string | null;
  /** Seshboard paused it, its checks fail, or GitHub slowed it down: the row stands out and sorts first. */
  needsYou: boolean;
  /** Its own switch is off. */
  paused: boolean;
  /** A switch above it is off: the row is dimmed, its own switch as set. */
  held: boolean;
  /**
   * The phone may resume it. Not one an import or device sync paused ("Imported. Check it, then resume"): the phone can't
   * show what it starts, so that is checked on the computer. The computer refuses it too.
   */
  canResume: boolean;
  /** Its own active hours in words ("Active Mon to Fri, 09:00 to 18:00"), as the computer's card says them, read-only; null without them. */
  hours: string | null;
}

/** The rows: what needs you first, then by project and name. */
export function triggerRows(triggers: readonly RemoteTrigger[], now: number): TriggerRow[] {
  const rows = triggers.map(
    (t): TriggerRow => ({
      id: t.id,
      name: t.name,
      project: t.project,
      why: triggerHoldLine(t, t.held) ?? needsYouReason(t, now) ?? (t.quietUntil ? `Quiet until ${untilClock(t.quietUntil, now)}` : null),
      needsYou: needsYouReason(t, now) !== null,
      paused: t.paused,
      held: !t.paused && t.held !== null,
      canResume: !pausedByImport(t),
      hours: t.activeHours ? `Active ${describeHours(t.activeHours)}` : null,
    }),
  );
  return rows.sort((a, b) => Number(b.needsYou) - Number(a.needsYou) || a.project.localeCompare(b.project) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** How many triggers are on, paused, held by a switch and need you. */
export function counts(triggers: readonly RemoteTrigger[], now: number): { on: number; paused: number; off: number; needsYou: number } {
  return {
    on: triggers.filter((t) => !t.paused && t.held === null).length,
    paused: triggers.filter((t) => t.paused).length,
    off: triggers.filter((t) => !t.paused && t.held !== null).length,
    needsYou: triggers.filter((t) => needsYouReason(t, now) !== null).length,
  };
}

/** The line under "All triggers": "7 on · 2 paused · 1 needs you", or "Off, back on at 14:00". */
export function triggersLine(automation: Pick<RemoteAutomation, 'triggers' | 'triggersSwitch'>, now: number): string {
  const sw = automation.triggersSwitch;
  if (!sw.on) return `Off, ${backOnLine(sw.offUntil, now)}`;
  const c = counts(automation.triggers, now);
  if (automation.triggers.length === 0) return 'No triggers yet';
  return [`${c.on} on`, c.paused ? `${c.paused} paused` : null, c.off ? `${c.off} off` : null, c.needsYou ? `${c.needsYou} needs you` : null].filter(Boolean).join(' · ');
}

/** The line under "All schedules": "3 schedules", or "Off, back on at 14:00". */
export function schedulesLine(automation: Pick<RemoteAutomation, 'schedules' | 'schedulesSwitch'>, now: number): string {
  const sw = automation.schedulesSwitch;
  if (!sw.on) return `Off, ${backOnLine(sw.offUntil, now)}`;
  return automation.schedules === 0 ? 'No schedules yet' : automation.schedules === 1 ? '1 schedule' : `${automation.schedules} schedules`;
}
