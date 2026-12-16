/**
 * Do not disturb (#416, once Pause notifications): Seshboard holds its notifications, sounds, Dock bounce and phone
 * pushes for a while. Sessions keep running. The badge, the Dock and the menu bar icon still show what needs you.
 * Plain TypeScript, for main, the renderer and the engine.
 */

/** "Until I turn it off": a time so far away that it never comes (the latest a Date can hold, and plain JSON). */
export const DND_UNTIL_OFF = 8_640_000_000_000_000;

/** The choices, in the order the menus and the palette list them. */
export const NOTIFICATION_PAUSES = [
  { id: '30m', label: 'For 30 minutes' },
  { id: '1h', label: 'For 1 hour' },
  { id: '2h', label: 'For 2 hours' },
  { id: 'tomorrow', label: 'Until tomorrow morning' },
  { id: 'off', label: 'Until I turn it off' },
] as const;
export type NotificationPause = (typeof NOTIFICATION_PAUSES)[number]['id'];

/** The hour "Until tomorrow morning" ends at. */
const MORNING_HOUR = 8;

const MINUTE = 60_000;

/** When Do not disturb picked at `now` ends (ms since epoch), in the computer's own time zone. */
export function pauseUntil(choice: NotificationPause, now: Date): number {
  if (choice === '30m') return now.getTime() + 30 * MINUTE;
  if (choice === '1h') return now.getTime() + 60 * MINUTE;
  if (choice === '2h') return now.getTime() + 120 * MINUTE;
  if (choice === 'off') return DND_UNTIL_OFF;
  const morning = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, MORNING_HOUR);
  return morning.getTime();
}

/** Whether Do not disturb is on at `now`; one that ended counts as off. */
export const isPaused = (until: number | null, now: number): boolean => until !== null && until > now;

/** Whether it stays on until you turn it off. */
export const untilTurnedOff = (until: number | null): boolean => until !== null && until >= DND_UNTIL_OFF;

/**
 * Add time to Do not disturb: from its end while it is on, from now while it is off. One that stays on until you turn
 * it off stays so.
 */
export function addPauseTime(until: number | null, minutes: number, now: number): number {
  if (untilTurnedOff(until)) return DND_UNTIL_OFF;
  return Math.max(isPaused(until, now) ? until! : now, now) + minutes * MINUTE;
}

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

/**
 * How long Do not disturb lasts, for its sign and menus: "Until you turn it off", "Until 14:30", "Until tomorrow
 * 08:00", or a date further out. Null while it is off.
 */
export function pauseLabel(until: number | null, now: number): string | null {
  if (!isPaused(until, now)) return null;
  if (untilTurnedOff(until)) return 'Until you turn it off';
  const end = new Date(until!);
  const today = new Date(now);
  const days = Math.round((new Date(end.getFullYear(), end.getMonth(), end.getDate()).getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86_400_000);
  if (days === 0) return `Until ${clock(until!)}`;
  if (days === 1) return `Until tomorrow ${clock(until!)}`;
  return `Until ${end.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} ${clock(until!)}`;
}

/** The time left, short, for the sign in the window: "25m", "1h 10m", or null when it has no end (or is off). */
export function pauseLeft(until: number | null, now: number): string | null {
  if (!isPaused(until, now) || untilTurnedOff(until)) return null;
  const minutes = Math.max(1, Math.ceil((until! - now) / MINUTE));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

/** What Do not disturb held, by what each was about: the summary when it ends counts these. */
export type HeldKind = 'finished' | 'needsYou' | 'failed' | 'other';

/**
 * The one notification when Do not disturb ends: "While Do not disturb was on: 3 finished, 1 needs you." Null when
 * nothing was held, so it ends quietly.
 */
export function heldSummary(held: Partial<Record<HeldKind, number>>): string | null {
  const parts: string[] = [];
  const n = (kind: HeldKind) => held[kind] ?? 0;
  if (n('finished')) parts.push(`${n('finished')} finished`);
  if (n('needsYou')) parts.push(`${n('needsYou')} ${n('needsYou') === 1 ? 'needs' : 'need'} you`);
  if (n('failed')) parts.push(`${n('failed')} failed`);
  if (n('other')) parts.push(`${n('other')} ${n('other') === 1 ? 'other notification' : 'other notifications'}`);
  return parts.length ? `While Do not disturb was on: ${parts.join(', ')}.` : null;
}

/**
 * A custom end typed in the palette: a time of day ("14:30", "9pm", "9:15 am"; tomorrow when it has passed today) or a
 * length ("45m", "90 min", "1.5h", "2 hours"). Null when the text is neither.
 */
export function parsePauseTime(text: string, now: Date): number | null {
  const t = text.trim().toLowerCase();
  const length = /^(\d+(?:[.,]\d+)?)\s*(m|min|mins|minutes?|h|hr|hrs|hours?)$/.exec(t);
  if (length) {
    const amount = Number(length[1]!.replace(',', '.'));
    const minutes = length[2]!.startsWith('h') ? amount * 60 : amount;
    return minutes > 0 && minutes <= 7 * 24 * 60 ? now.getTime() + Math.round(minutes) * MINUTE : null;
  }
  const clockTime = /^(\d{1,2})(?:[:.h](\d{2}))?\s*(am|pm)?$/.exec(t);
  // A bare number is a length or nothing: "2" could be either, so it needs a colon or am/pm.
  if (!clockTime || (clockTime[2] === undefined && !clockTime[3])) return null;
  let hour = Number(clockTime[1]);
  const minute = Number(clockTime[2] ?? 0);
  if (clockTime[3]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (clockTime[3] === 'pm' ? 12 : 0);
  }
  if (hour > 23 || minute > 59) return null;
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute);
  if (at.getTime() <= now.getTime()) at.setDate(at.getDate() + 1);
  return at.getTime();
}
