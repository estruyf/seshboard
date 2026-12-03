import { isPaused, NO_SOUND, type HeldKind, type Preferences, type SoundEvent } from '@seshboard/protocol/bridge';
import type { AttentionEvent } from './attention.ts';

/** Settings › Notifications, and Do not disturb. */
export type AlertPrefs = Pick<Preferences, 'notifications' | 'sounds'> & Partial<Pick<Preferences, 'notificationsPausedUntil'>>;

/** What one attention event does: show a notification, and which moment's sound it plays (null: none). */
export interface Alert {
  notify: boolean;
  sound: SoundEvent | null;
}

// A session resuming after a usage limit is news like a finished turn: it shares that moment's sound. So does a large
// session's cache about to lapse (Settings › Usage), and a queued item that started by itself. Checks that finish are
// like an action that ends, and failed ones like an error, as is a queued item that didn't start. A scheduled run that
// started or went to the queue is news like a finished turn; one that was skipped or couldn't start is like an error.
const EVENT_SOUND: Record<AttentionEvent['kind'], SoundEvent> = {
  'needs-you': 'needsYou',
  finished: 'finished',
  failed: 'error',
  'action-done': 'actionEnded',
  resumed: 'finished',
  'checks-failed': 'error',
  'checks-passed': 'actionEnded',
  'cache-expiring': 'finished',
  'queue-started': 'finished',
  'queue-skipped': 'error',
  'schedule-started': 'finished',
  'schedule-queued': 'finished',
  'schedule-skipped': 'error',
  'trigger-started': 'finished',
  'trigger-paused': 'error',
  // A pipeline that stopped is like an error; one that is done like a finished turn.
  'pipeline-stopped': 'error',
  'pipeline-done': 'finished',
  // A reminder that came due (Remind me later) is news like a finished turn.
  reminder: 'finished',
  // Something device sync needs fixed on this device (a project not here, a token to add): quiet, like an action that ends.
  'sync-issue': 'actionEnded',
  canvas: 'actionEnded',
};

/** Each kind of event has its own moment, and so its own sound. */
export const soundEventOf = (kind: AttentionEvent['kind']): SoundEvent => EVENT_SOUND[kind];

/**
 * What an event does with these settings. Nothing at all for the session you are looking at (`suppressed`);
 * the badge and the Dock bounce don't depend on it. Notifications and sounds don't depend on each other. While
 * Do not disturb is on, neither plays.
 */
export function alertFor(kind: AttentionEvent['kind'], suppressed: boolean, prefs: AlertPrefs, now = Date.now()): Alert {
  if (suppressed || isPaused(prefs.notificationsPausedUntil ?? null, now)) return { notify: false, sound: null };
  // Settings › Notifications › Reminders off: neither the notification nor its sound.
  if (kind === 'reminder' && prefs.notifications.reminders === false) return { notify: false, sound: null };
  const event = soundEventOf(kind);
  const { enabled, volume, byEvent } = prefs.sounds;
  return { notify: prefs.notifications.enabled, sound: enabled && volume > 0 && byEvent[event] !== NO_SOUND ? event : null };
}

/** What the summary at the end of Do not disturb counts an event as. */
export function heldKindOf(kind: AttentionEvent['kind']): HeldKind {
  if (kind === 'needs-you') return 'needsYou';
  if (kind === 'finished' || kind === 'resumed' || kind === 'pipeline-done') return 'finished';
  if (kind === 'failed' || kind === 'pipeline-stopped') return 'failed';
  return 'other';
}

/** Events that arrive together play one sound, not one each: needing you first, then an error, a finished turn, an action. */
const LOUDEST_FIRST: readonly SoundEvent[] = ['needsYou', 'error', 'finished', 'actionEnded'];
export const louder = (a: SoundEvent | null, b: SoundEvent | null): SoundEvent | null => {
  if (a === null || b === null) return a ?? b;
  return LOUDEST_FIRST.indexOf(a) <= LOUDEST_FIRST.indexOf(b) ? a : b;
};
