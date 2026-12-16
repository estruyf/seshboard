import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES, DEFAULT_SOUNDS, type SoundPrefs } from '@seshboard/protocol/bridge';
import { ATTENTION_PRESETS, DEFAULT_ATTENTION, withAttentionChannel, withAttentionMode, withSoundColumn, type AttentionPrefs } from '@seshboard/protocol/bridge';
import { alertFor, attentionStateOf, heldKindOf, louder, sessionAlert, soundEventOf, type AlertPrefs } from './alerts.ts';
import type { AttentionEvent } from './attention.ts';

const KINDS = ['needs-you', 'finished', 'failed', 'action-done', 'resumed', 'checks-failed', 'checks-passed'] as const;
const prefs = ({ notifications = true, ...sounds }: Partial<SoundPrefs> & { notifications?: boolean } = {}): AlertPrefs => ({
  notifications: { enabled: notifications, reminders: true, badgeReminders: false },
  sounds: { ...DEFAULT_SOUNDS, ...sounds },
});
/** Every moment has a sound, so each one plays. */
const ALL = { question: 'Tink', needsYou: 'Ping', finished: 'Glass', error: 'Basso', actionEnded: 'Pop' };

describe('alertFor', () => {
  it('shows a reminder unless reminders are off, with the finished sound', () => {
    expect(alertFor('reminder', false, prefs({ enabled: true, byEvent: ALL }))).toEqual({ notify: true, sound: 'finished' });
    const off = { ...prefs({ enabled: true, byEvent: ALL }), notifications: { enabled: true, reminders: false, badgeReminders: false } };
    expect(alertFor('reminder', false, off)).toEqual({ notify: false, sound: null });
  });

  it('notifies with its sound by default (Push)', () => {
    for (const kind of KINDS) expect(alertFor(kind, false, DEFAULT_PREFERENCES)).toEqual({ notify: true, sound: soundEventOf(kind) });
  });

  it('plays each moment its own sound', () => {
    const on = prefs({ enabled: true, byEvent: ALL });
    expect(alertFor('needs-you', false, on)).toEqual({ notify: true, sound: 'needsYou' });
    expect(alertFor('finished', false, on)).toEqual({ notify: true, sound: 'finished' });
    expect(alertFor('failed', false, on)).toEqual({ notify: true, sound: 'error' });
    expect(alertFor('action-done', false, on)).toEqual({ notify: true, sound: 'actionEnded' });
    expect(alertFor('checks-failed', false, on)).toEqual({ notify: true, sound: 'error' });
    expect(alertFor('checks-passed', false, on)).toEqual({ notify: true, sound: 'actionEnded' });
  });

  it('plays nothing for a moment set to none, and the others still play', () => {
    const on = prefs({ enabled: true, byEvent: { ...ALL, error: 'none' } });
    expect(alertFor('failed', false, on)).toEqual({ notify: true, sound: null });
    expect(alertFor('finished', false, on)).toEqual({ notify: true, sound: 'finished' });
    // A new install: every moment has a sound.
    for (const kind of KINDS) expect(alertFor(kind, false, prefs({ enabled: true })).sound).not.toBeNull();
  });

  it('plays nothing at volume 0, and keeps notifying', () => {
    for (const kind of KINDS) expect(alertFor(kind, false, prefs({ enabled: true, byEvent: ALL, volume: 0 }))).toEqual({ notify: true, sound: null });
  });

  it('the old Sounds switch no longer silences anything', () => {
    expect(alertFor('needs-you', false, prefs({ enabled: false, byEvent: ALL }))).toEqual({ notify: true, sound: 'needsYou' });
  });

  it('plays sounds with notifications off, and notifies with sounds off', () => {
    expect(alertFor('needs-you', false, prefs({ notifications: false, enabled: true, byEvent: ALL }))).toEqual({ notify: false, sound: 'needsYou' });
    expect(alertFor('failed', false, prefs({ notifications: false, enabled: true, byEvent: ALL }))).toEqual({ notify: false, sound: 'error' });
    const silent = { ...prefs({ notifications: true, byEvent: ALL }), attention: withSoundColumn(DEFAULT_ATTENTION, false) };
    expect(alertFor('needs-you', false, silent)).toEqual({ notify: true, sound: null });
    expect(alertFor('needs-you', false, { ...silent, notifications: { enabled: false, reminders: true, badgeReminders: false } })).toEqual({ notify: false, sound: null });
  });

  it('does nothing for the session you are looking at', () => {
    expect(alertFor('needs-you', true, prefs({ enabled: true, byEvent: ALL }))).toEqual({ notify: false, sound: null });
  });
});

describe('Settings › Attention', () => {
  const EVENTS = [
    { kind: 'needs-you', attention: 'question' },
    { kind: 'needs-you', attention: 'permission' },
    { kind: 'finished' },
    { kind: 'failed' },
  ] as const;
  const withMode = (attention: AttentionPrefs): AlertPrefs => ({ ...prefs({ enabled: true, byEvent: ALL }), attention });
  const decide = (attention: AttentionPrefs) => EVENTS.map((event) => sessionAlert(event, withMode(attention)));

  it('maps session events to states, and leaves the others alone', () => {
    expect(EVENTS.map(attentionStateOf)).toEqual(['question', 'permission', 'review', 'error']);
    expect(attentionStateOf({ kind: 'needs-you' })).toBe('permission');
    expect(attentionStateOf({ kind: 'action-done' })).toBeNull();
  });

  it('Push: a banner, a sound and the count for every state', () => {
    expect(decide(withAttentionMode(DEFAULT_ATTENTION, 'push'))).toEqual([
      { banner: true, sound: 'question', badge: true },
      { banner: true, sound: 'needsYou', badge: true },
      { banner: true, sound: 'finished', badge: true },
      { banner: true, sound: 'error', badge: true },
    ]);
  });

  it('Quiet: only the count', () => {
    for (const d of decide(withAttentionMode(DEFAULT_ATTENTION, 'quiet'))) expect(d).toEqual({ banner: false, sound: null, badge: true });
  });

  it('Pull: nothing', () => {
    for (const d of decide(withAttentionMode(DEFAULT_ATTENTION, 'pull'))) expect(d).toEqual({ banner: false, sound: null, badge: false });
  });

  it('All: the same as Push outside the list', () => {
    expect(decide(withAttentionMode(DEFAULT_ATTENTION, 'all'))).toEqual(decide(withAttentionMode(DEFAULT_ATTENTION, 'push')));
  });

  it('a custom mix: an OK shows and counts, an error shows, plays and counts', () => {
    let mix = withAttentionMode(DEFAULT_ATTENTION, 'pull');
    for (const channel of ['banner', 'badge'] as const) mix = withAttentionChannel(mix, 'permission', channel, true);
    for (const channel of ['banner', 'sound', 'badge'] as const) mix = withAttentionChannel(mix, 'error', channel, true);
    expect(decide(mix)).toEqual([
      { banner: false, sound: null, badge: false },
      { banner: true, sound: null, badge: true },
      { banner: false, sound: null, badge: false },
      { banner: true, sound: 'error', badge: true },
    ]);
  });

  it('a custom table, with the switch over all banners', () => {
    const custom = withAttentionChannel(withAttentionMode(DEFAULT_ATTENTION, 'pull'), 'review', 'sound', true);
    expect(decide(custom)[2]).toEqual({ banner: false, sound: 'finished', badge: false });
    // The Sound column cleared: no sound.
    expect(sessionAlert({ kind: 'finished' }, { ...prefs({ byEvent: ALL }), attention: withSoundColumn(DEFAULT_ATTENTION, false) }).sound).toBeNull();
    expect(sessionAlert({ kind: 'finished' }, { ...prefs({ notifications: false, enabled: true, byEvent: ALL }), attention: DEFAULT_ATTENTION }).banner).toBe(false);
  });

  it('an event that is not a session\'s plays its moment while a state with that sound has Sound ticked, a project action with its own switch', () => {
    const pull = withMode(withAttentionMode(DEFAULT_ATTENTION, 'pull'));
    // A project action is no session's state: its own switch decides, whatever the mode.
    expect(alertFor('action-done', false, pull)).toEqual({ notify: true, sound: 'actionEnded' });
    expect(alertFor('action-done', false, { ...pull, sounds: { ...pull.sounds, projectActions: false } })).toEqual({ notify: true, sound: null });
    expect(alertFor('reminder', false, pull)).toEqual({ notify: true, sound: null });
    expect(alertFor('reminder', false, withMode(withAttentionChannel(withAttentionMode(DEFAULT_ATTENTION, 'pull'), 'review', 'sound', true)))).toEqual({ notify: true, sound: 'finished' });
    expect(ATTENTION_PRESETS.pull.error.banner).toBe(false);
  });

  it('the nudge is a banner without a sound', () => {
    expect(alertFor('nudge', false, withMode(DEFAULT_ATTENTION))).toEqual({ notify: true, sound: null });
  });
});

describe('sounds for events that arrive together', () => {
  it('maps kinds to moments', () => {
    expect(KINDS.map(soundEventOf)).toEqual(['needsYou', 'finished', 'error', 'actionEnded', 'finished', 'error', 'actionEnded']);
  });

  it('plays one: needing you, then an error, a finished turn, an action', () => {
    expect(louder(null, null)).toBeNull();
    expect(louder(null, 'finished')).toBe('finished');
    expect(louder('finished', 'needsYou')).toBe('needsYou');
    expect(louder('needsYou', 'error')).toBe('needsYou');
    expect(louder('finished', 'error')).toBe('error');
    expect(louder('actionEnded', 'finished')).toBe('finished');
  });
});

describe('Do not disturb', () => {
  it('counts what it held as finished, needs you, failed or other', () => {
    expect(['needs-you', 'finished', 'resumed', 'failed', 'pipeline-stopped', 'reminder', 'canvas'].map((k) => heldKindOf(k as AttentionEvent['kind']))).toEqual(['needsYou', 'finished', 'finished', 'failed', 'failed', 'other', 'other']);
  });
  it('plays no notification and no sound until it ends', () => {
    const prefs = { ...DEFAULT_PREFERENCES, notificationsPausedUntil: 2_000 };
    expect(alertFor('needs-you', false, prefs, 1_000)).toEqual({ notify: false, sound: null });
    expect(alertFor('needs-you', false, prefs, 2_000).notify).toBe(true);
    expect(alertFor('needs-you', false, { ...prefs, notificationsPausedUntil: null }, 1_000).notify).toBe(true);
  });
});
