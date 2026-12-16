import { addPauseTime, isPaused, pauseLabel, pauseUntil, untilTurnedOff, type NotificationPause } from '@seshboard/protocol/client';
import { usePreferences } from '../../state/preferencesStore.ts';
import { toast } from '../../state/toastStore.ts';

/**
 * Do not disturb (#416) from the window: the palette, its shortcut and the sign in the title bar. It lives in
 * preferences (`notificationsPausedUntil`), so main holds notifications, sounds and the Dock, and the engine phone pushes.
 */

/** Its state for the palette: off, on until a time, or on until you turn it off. */
export type DndState = null | 'timed' | 'until-off';

export const dndState = (until: number | null, now: number): DndState => (!isPaused(until, now) ? null : untilTurnedOff(until) ? 'until-off' : 'timed');

const until = () => usePreferences.getState().prefs.notificationsPausedUntil;

/** Turns it on until `at` (ms since epoch), or off with null, and says so. */
export function setDoNotDisturbUntil(at: number | null): void {
  usePreferences.getState().update({ notificationsPausedUntil: at });
  toast(at === null ? 'Do not disturb is off' : `Do not disturb is on. ${pauseLabel(at, Date.now()) ?? ''}.`);
}

/** Turns it on with one of the menu's choices, or off with null. */
export const setDoNotDisturb = (choice: NotificationPause | null) => setDoNotDisturbUntil(choice ? pauseUntil(choice, new Date()) : null);

/** Adds time: from its end while on. */
export const addDoNotDisturb = (minutes: number) => setDoNotDisturbUntil(addPauseTime(until(), minutes, Date.now()));

/** The shortcut: on for an hour while off, off while on. */
export const toggleDoNotDisturb = () => setDoNotDisturb(isPaused(until(), Date.now()) ? null : '1h');
