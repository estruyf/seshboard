// The words and small rules every place that flips or shows the switches of triggers and schedules shares: the
// Triggers view, the tray menu and the phone. Plain TypeScript (no zod), so the remote app can use them too.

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

export const pad2 = (n: number) => String(n).padStart(2, '0');

/** Whole days from `now`'s day to `at`'s (negative: in the past). */
export function dayDiff(at: number, now: number): number {
  const a = new Date(at);
  const n = new Date(now);
  return Math.round((Date.UTC(a.getFullYear(), a.getMonth(), a.getDate()) - Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())) / 86_400_000);
}

/** "14:00" today, "tomorrow 08:00", else "Mon 08:00". */
export function untilClock(at: number, now: number): string {
  const d = new Date(at);
  // A time that isn't one (a stored or sent value out of range) is "later", never "Invalid Date".
  if (!Number.isFinite(at) || Number.isNaN(d.getTime())) return 'later';
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const days = dayDiff(at, now);
  if (days <= 0) return time;
  if (days === 1) return `tomorrow ${time}`;
  return `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`;
}

/** "back on at 14:00", "back on tomorrow 08:00" or, with nobody to turn them on by themselves, "until you turn them on". */
export function backOnLine(offUntil: number | null, now: number): string {
  if (offUntil === null) return 'until you turn them on';
  const when = untilClock(offUntil, now);
  return /^\d/.test(when) ? `back on at ${when}` : `back on ${when}`;
}

/** Whether the reason a trigger is paused is Seshboard's (not yours, and not an import's note). */
export const pausedBySeshboard = (trigger: { paused: boolean; pausedReason: string | null }): boolean => trigger.paused && !!trigger.pausedReason && !/^imported/i.test(trigger.pausedReason);

/**
 * Paused because it arrived from an import or device sync ("Imported. Check it, then resume"): what it starts hasn't been
 * looked at here yet, so it is resumed on the computer, never from the phone.
 */
export const pausedByImport = (trigger: { paused: boolean; pausedReason: string | null }): boolean => trigger.paused && /^imported/i.test(trigger.pausedReason ?? '');

/** "gh is signed out." as "gh is signed out". */
const bare = (reason: string) => reason.replace(/\.$/, '');

/**
 * Why a trigger doesn't run, in the words its row uses: "Off: all triggers are off", "Off: triggers of this project are
 * off", "Paused" or "Paused by Seshboard: gh is signed out". Null while it runs. `held` is the switch above it that is
 * off (all triggers first, then its project's). A paused trigger says so first: it would not run on its own.
 */
export function triggerHoldLine(trigger: { paused: boolean; pausedReason: string | null }, held: 'all' | 'project' | null): string | null {
  if (trigger.paused) {
    if (pausedBySeshboard(trigger)) return `Paused by Seshboard: ${bare(trigger.pausedReason!)}`;
    return trigger.pausedReason ? `Paused: ${bare(trigger.pausedReason)}` : 'Paused';
  }
  if (held === 'all') return 'Off: all triggers are off';
  if (held === 'project') return 'Off: triggers of this project are off';
  return null;
}

/** Why a trigger needs you: Seshboard paused it, its checks fail, or GitHub asked it to slow down. Null when it doesn't. */
export function needsYouReason(trigger: { paused: boolean; pausedReason: string | null; failures: number; lastError: string | null; blockedUntil: number | null }, now: number): string | null {
  if (pausedBySeshboard(trigger)) return `Paused by Seshboard: ${bare(trigger.pausedReason!)}`;
  if (trigger.paused) return null;
  if (trigger.failures > 0) return `The last ${trigger.failures === 1 ? 'check' : `${trigger.failures} checks`} failed${trigger.lastError ? `: ${bare(trigger.lastError)}` : ''}`;
  if (trigger.blockedUntil !== null && trigger.blockedUntil > now) return 'GitHub asked to slow down';
  return null;
}
