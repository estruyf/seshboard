import { isPaused, NO_SOUND, soundEventOn, type AttentionChannels, type AttentionState, type HeldKind, type Preferences, type SoundEvent } from '@seshboard/protocol/bridge';
import type { AttentionEvent } from './attention.ts';

/** Settings › Attention (its notifications and sounds), and Do not disturb. Without `attention`, every state is let through. */
export type AlertPrefs = Pick<Preferences, 'notifications' | 'sounds'> & Partial<Pick<Preferences, 'notificationsPausedUntil' | 'attention'>>;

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
  // Finished worktrees were cleaned up: quiet, like an action that ends.
  'worktrees-cleaned': 'actionEnded',
  // The nudge after a long wait is quiet: it never plays a sound (`alertFor`).
  nudge: 'needsYou',
};

/** Each kind of event has its own moment, and so its own sound. */
export const soundEventOf = (kind: AttentionEvent['kind']): SoundEvent => EVENT_SOUND[kind];

/**
 * A session's attention event and the state it stands for: a waiting prompt is a question or an OK (`attention`, set
 * where the event is made), a finished turn a review, a failed one an error. The rest (actions, checks, schedules,
 * reminders, pipelines…) has none: those keep their own rules.
 */
export function attentionStateOf(event: Pick<AttentionEvent, 'kind' | 'attention'>): AttentionState | null {
  if (event.kind === 'needs-you') return event.attention ?? 'permission';
  if (event.kind === 'finished') return 'review';
  if (event.kind === 'failed') return 'error';
  return null;
}

/** What may reach you for a state: Settings › Attention's row, or everything without attention settings. */
export function attentionChannels(state: AttentionState, prefs: Pick<AlertPrefs, 'attention'>): AttentionChannels {
  return prefs.attention?.byState[state] ?? { colour: false, banner: true, sound: true, badge: true };
}

/**
 * What an event does with these settings. Nothing at all for the session you are looking at (`suppressed`);
 * the badge doesn't depend on it. Notifications and sounds don't depend on each other. While Do not disturb is on,
 * neither plays. A session's event (`state`) also needs its state's banner and sound in Settings › Attention, and
 * Show notifications stays the switch over every banner. An event without a state (a pipeline done, a reminder) plays its
 * moment's sound only while a state with that sound has Sound ticked, and a project action's only with its own switch
 * (`soundEventOn`). The nudge is a banner without a sound.
 */
export function alertFor(kind: AttentionEvent['kind'], suppressed: boolean, prefs: AlertPrefs, now = Date.now(), state: AttentionState | null = null): Alert {
  if (suppressed || isPaused(prefs.notificationsPausedUntil ?? null, now)) return { notify: false, sound: null };
  // Settings › Attention › Reminders off: neither the notification nor its sound.
  if (kind === 'reminder' && prefs.notifications.reminders === false) return { notify: false, sound: null };
  if (kind === 'nudge') return { notify: prefs.notifications.enabled, sound: null };
  // A question has its own sound; a needed OK keeps Needs you's.
  const event = state === 'question' ? 'question' : soundEventOf(kind);
  const { volume, byEvent } = prefs.sounds;
  const channels = state ? attentionChannels(state, prefs) : { banner: true, sound: prefs.attention ? soundEventOn(event, prefs.attention, prefs.sounds) : event !== 'actionEnded' || prefs.sounds.projectActions };
  return { notify: prefs.notifications.enabled && channels.banner, sound: channels.sound && volume > 0 && byEvent[event] !== NO_SOUND ? event : null };
}

/**
 * The decision for one session event, all in one: its banner and its sound (`alertFor`), and whether its session
 * counts in the Dock. An event that is not a session's counts as it always did (only what needs you, in `Attention`).
 */
export function sessionAlert(event: Pick<AttentionEvent, 'kind' | 'attention'>, prefs: AlertPrefs, now = Date.now()): { banner: boolean; sound: SoundEvent | null; badge: boolean } {
  const state = attentionStateOf(event);
  const alert = alertFor(event.kind, false, prefs, now, state);
  return { banner: alert.notify, sound: alert.sound, badge: state ? attentionChannels(state, prefs).badge : false };
}

/** What the summary at the end of Do not disturb counts an event as. */
export function heldKindOf(kind: AttentionEvent['kind']): HeldKind {
  if (kind === 'needs-you') return 'needsYou';
  if (kind === 'finished' || kind === 'resumed' || kind === 'pipeline-done') return 'finished';
  if (kind === 'failed' || kind === 'pipeline-stopped') return 'failed';
  return 'other';
}

/** Events that arrive together play one sound, not one each: needing you first, then an error, a finished turn, an action. */
const LOUDEST_FIRST: readonly SoundEvent[] = ['needsYou', 'question', 'error', 'finished', 'actionEnded'];
export const louder = (a: SoundEvent | null, b: SoundEvent | null): SoundEvent | null => {
  if (a === null || b === null) return a ?? b;
  return LOUDEST_FIRST.indexOf(a) <= LOUDEST_FIRST.indexOf(b) ? a : b;
};
