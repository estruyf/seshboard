import { describe, expect, it } from 'vitest';
import {
  ATTENTION_PRESETS,
  badgeCount,
  DEFAULT_ATTENTION,
  deriveAttention,
  isCheckIn,
  presetOf,
  sanitizeAttention,
  sessionAttentions,
  waitedText,
  waitedWords,
  waitingAttention,
  withAttentionChannel,
  withAttentionMode,
  type AttentionPrefs,
} from './attention.ts';
import { DEFAULT_NOTIFICATIONS, DEFAULT_SOUNDS, preferencesFromDisk, sanitizePreferences } from './bridge.ts';

const on = { banner: true, sound: true, badge: true };
const off = { banner: false, sound: false, badge: false };

describe('presets', () => {
  it('Push lets everything through', () => {
    expect(ATTENTION_PRESETS.push).toEqual({ question: on, permission: on, review: on, error: on });
  });
  it('Quiet keeps only the Dock count', () => {
    const quiet = { banner: false, sound: false, badge: true };
    expect(ATTENTION_PRESETS.quiet).toEqual({ question: quiet, permission: quiet, review: quiet, error: quiet });
  });
  it('Pull lets nothing through', () => {
    expect(ATTENTION_PRESETS.pull).toEqual({ question: off, permission: off, review: off, error: off });
  });
  it('Mix is Pull with errors and a needed OK', () => {
    expect(ATTENTION_PRESETS.mix).toEqual({ question: off, permission: { banner: true, sound: false, badge: true }, review: off, error: on });
  });
  it('each preset is recognised as itself', () => {
    for (const mode of ['push', 'quiet', 'pull', 'mix'] as const) expect(presetOf(ATTENTION_PRESETS[mode])).toBe(mode);
  });
  it('picking a mode writes its table, and Pull turns the nudge off', () => {
    const start: AttentionPrefs = { ...DEFAULT_ATTENTION, nudgeAfterMinutes: 30 };
    expect(withAttentionMode(start, 'mix')).toEqual({ ...start, mode: 'mix', byState: ATTENTION_PRESETS.mix });
    expect(withAttentionMode(start, 'pull').nudgeAfterMinutes).toBeNull();
  });
  it('a box changed after a preset makes it Custom', () => {
    const mix = withAttentionMode(DEFAULT_ATTENTION, 'mix');
    const changed = withAttentionChannel(mix, 'question', 'banner', true);
    expect(changed.mode).toBe('custom');
    expect(changed.byState.question.banner).toBe(true);
    // The preset it came from is left as it was.
    expect(ATTENTION_PRESETS.mix.question.banner).toBe(false);
    // Picking the card again resets the table.
    expect(withAttentionMode(changed, 'mix').byState).toEqual(ATTENTION_PRESETS.mix);
  });
});

describe('preferences saved before attention modes', () => {
  it('notifications and every sound on: Push', () => {
    const prefs = preferencesFromDisk({ notifications: { enabled: true }, sounds: { enabled: true, byEvent: { needsYou: 'Ping', finished: 'Glass', error: 'Basso', actionEnded: 'Pop' }, volume: 0.5, revision: 2 } });
    expect(prefs.attention).toEqual({ ...DEFAULT_ATTENTION, mode: 'push' });
  });
  it('sounds off (the default): Custom, banners and the badge for every state, no sound', () => {
    const prefs = preferencesFromDisk({ notifications: { enabled: true }, sounds: { enabled: false } });
    expect(prefs.attention?.mode).toBe('custom');
    expect(prefs.attention?.byState).toEqual({ question: { banner: true, sound: false, badge: true }, permission: { banner: true, sound: false, badge: true }, review: { banner: true, sound: false, badge: true }, error: { banner: true, sound: false, badge: true } });
  });
  it('notifications off and a moment set to no sound: only the sounds that play', () => {
    const prefs = preferencesFromDisk({ notifications: false, sounds: { enabled: true, byEvent: { needsYou: 'Ping', finished: 'none', error: 'Basso', actionEnded: 'Pop' }, volume: 0.5, revision: 2 } });
    expect(prefs.attention).toEqual({
      mode: 'custom',
      byState: { question: { banner: false, sound: true, badge: true }, permission: { banner: false, sound: true, badge: true }, review: { banner: false, sound: false, badge: true }, error: { banner: false, sound: true, badge: true } },
      showWaiting: true,
      nudgeAfterMinutes: null,
    });
  });
  it('the oldest settings (a plain switch and one sound) still derive', () => {
    expect(deriveAttention(DEFAULT_NOTIFICATIONS, { ...DEFAULT_SOUNDS, enabled: true }).mode).toBe('push');
    const prefs = preferencesFromDisk({ notifications: true, sounds: true, soundComplete: 'none', soundNeedsInput: 'Ping', soundVolume: 0.5 });
    expect(prefs.attention?.byState.review.sound).toBe(false);
    expect(prefs.attention?.byState.question.sound).toBe(true);
  });
  it('a fresh install gets Push from the defaults', () => {
    expect(preferencesFromDisk({}).attention).toBeUndefined();
    expect(DEFAULT_ATTENTION.mode).toBe('push');
  });
  it('a change from the renderer without attention leaves it alone', () => {
    expect(sanitizePreferences({ notifications: { enabled: false } }).attention).toBeUndefined();
  });
});

describe('sanitizeAttention', () => {
  const derive = (raw: unknown) => sanitizeAttention(raw, DEFAULT_NOTIFICATIONS, DEFAULT_SOUNDS);
  it('keeps a valid saved value', () => {
    const mix = { ...withAttentionMode(DEFAULT_ATTENTION, 'mix'), nudgeAfterMinutes: 60 };
    expect(derive(mix)).toEqual(mix);
  });
  it('a preset whose table changed is Custom', () => {
    expect(derive({ ...DEFAULT_ATTENTION, mode: 'mix' }).mode).toBe('push');
    const table = withAttentionChannel(DEFAULT_ATTENTION, 'error', 'sound', false).byState;
    expect(derive({ mode: 'push', byState: table }).mode).toBe('custom');
  });
  it('Custom stays Custom even when it matches a preset', () => {
    expect(derive({ ...DEFAULT_ATTENTION, mode: 'custom' }).mode).toBe('custom');
  });
  it('drops a nudge that is not one of the choices, and any nudge in Pull', () => {
    expect(derive({ ...DEFAULT_ATTENTION, nudgeAfterMinutes: 45 }).nudgeAfterMinutes).toBeNull();
    expect(derive({ ...withAttentionMode(DEFAULT_ATTENTION, 'pull'), nudgeAfterMinutes: 30 }).nudgeAfterMinutes).toBeNull();
  });
  it('fills fields that are wrong with defaults', () => {
    expect(derive({ byState: { question: { banner: 'yes' } }, showWaiting: 1 })).toEqual(DEFAULT_ATTENTION);
  });
  it('derives when nothing usable is saved', () => {
    expect(derive(null).mode).toBe('custom');
  });
});

describe('sessionAttentions', () => {
  const summary = (over: Partial<{ unread: boolean; updatedAt: number; archivedAt: number | null; remindAt: number | null; remindedAt: number | null }> = {}) => ({ unread: false, updatedAt: 100, archivedAt: null, remindAt: null, remindedAt: null, ...over });
  const host = (sessionId: string, state: 'running' | 'needs-you' | 'idle' | 'error' | 'closed' | 'starting') => ({ sessionId, state, startedAt: 10 });

  it('gives each host its state', () => {
    const states = sessionAttentions({
      hosts: [host('q', 'needs-you'), host('p', 'needs-you'), host('r', 'idle'), host('e', 'error'), host('w', 'running'), host('read', 'idle'), host('gone', 'closed')],
      permissions: [
        { sessionId: 'q', toolName: 'AskUserQuestion', createdAt: 50 },
        { sessionId: 'p', toolName: 'ExitPlanMode', createdAt: 60 },
      ],
      sessions: new Map([
        ['r', summary({ unread: true, updatedAt: 200 })],
        ['e', summary({ updatedAt: 300 })],
        ['read', summary()],
        ['gone', summary({ unread: true })],
      ]),
    });
    expect(Object.fromEntries(states)).toEqual({ q: { state: 'question', since: 50 }, p: { state: 'permission', since: 60 }, r: { state: 'review', since: 200 }, e: { state: 'error', since: 300 } });
  });
  it('the oldest request decides', () => {
    expect(waitingAttention([{ toolName: 'Bash', createdAt: 20 }, { toolName: 'AskUserQuestion', createdAt: 10 }], 0)).toEqual({ state: 'question', since: 10 });
    expect(waitingAttention([], 5)).toEqual({ state: 'permission', since: 5 });
  });
  it('leaves out snoozed and archived reviews', () => {
    const states = sessionAttentions({
      hosts: [host('snoozed', 'idle'), host('archived', 'idle')],
      permissions: [],
      sessions: new Map([
        ['snoozed', summary({ unread: true, remindAt: 999 })],
        ['archived', summary({ unread: true, archivedAt: 500 })],
      ]),
    });
    expect(states.size).toBe(0);
  });
  it('counts other apps only when asked', () => {
    const input = { hosts: [], permissions: [], sessions: new Map(), live: [{ sessionId: 'cli', status: 'needs-you' as const, origin: 'cli' as const, updatedAt: 70, startedAt: 1 }] };
    expect(sessionAttentions(input).size).toBe(0);
    expect(sessionAttentions({ ...input, external: true }).get('cli')).toEqual({ state: 'permission', since: 70 });
  });
  it('the badge counts the states that count in it', () => {
    const states = new Map([
      ['a', { state: 'question' as const, since: 0 }],
      ['b', { state: 'permission' as const, since: 0 }],
      ['c', { state: 'review' as const, since: 0 }],
      ['d', { state: 'error' as const, since: 0 }],
    ]);
    expect(badgeCount(states, { byState: ATTENTION_PRESETS.push })).toBe(4);
    expect(badgeCount(states, { byState: ATTENTION_PRESETS.pull })).toBe(0);
    expect(badgeCount(states, { byState: ATTENTION_PRESETS.mix })).toBe(2);
  });
});

describe('waiting time', () => {
  it('reads as the list shows it', () => {
    expect(waitedText(30_000)).toBe('now');
    expect(waitedText(31 * 60_000)).toBe('31m');
    expect(waitedText(65 * 60_000)).toBe('1h 05m');
    expect(waitedText(26 * 60 * 60_000)).toBe('1d 2h');
    expect(waitedWords(31 * 60_000)).toBe('31 minutes');
    expect(waitedWords(65 * 60_000)).toBe('1 hour 5 minutes');
  });
  it('a check-in counts once in five minutes', () => {
    expect(isCheckIn(null, 0)).toBe(true);
    expect(isCheckIn(0, 4 * 60_000)).toBe(false);
    expect(isCheckIn(0, 5 * 60_000)).toBe(true);
  });
});
