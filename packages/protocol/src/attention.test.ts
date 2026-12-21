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
  ATTENTION_MODES,
  attentionModeNeedsNotifications,
  soundEventOn,
  soundsOn,
  withSoundColumn,
  type AttentionPrefs,
} from './attention.ts';
import { DEFAULT_NOTIFICATIONS, DEFAULT_SOUNDS, preferencesFromDisk, sanitizePreferences } from './bridge.ts';

const every = (row: { colour: boolean; banner: boolean; sound: boolean; badge: boolean }) => ({ question: row, permission: row, review: row, error: row });

describe('presets', () => {
  it('All turns everything on', () => {
    expect(ATTENTION_PRESETS.all).toEqual(every({ colour: true, banner: true, sound: true, badge: true }));
  });
  it('Push: banners, sounds and the Dock count, no colours', () => {
    expect(ATTENTION_PRESETS.push).toEqual(every({ colour: false, banner: true, sound: true, badge: true }));
  });
  it('Quiet keeps only the Dock count', () => {
    expect(ATTENTION_PRESETS.quiet).toEqual(every({ colour: false, banner: false, sound: false, badge: true }));
  });
  it('Pull keeps only the colours', () => {
    expect(ATTENTION_PRESETS.pull).toEqual(every({ colour: true, banner: false, sound: false, badge: false }));
  });
  it('each preset is recognised as itself', () => {
    for (const mode of ['all', 'push', 'quiet', 'pull'] as const) expect(presetOf(ATTENTION_PRESETS[mode])).toBe(mode);
  });
  it('picking a mode writes its table, and Pull turns the nudge off', () => {
    const start: AttentionPrefs = { ...DEFAULT_ATTENTION, nudgeAfterMinutes: 30 };
    expect(withAttentionMode(start, 'all')).toEqual({ ...start, mode: 'all', byState: ATTENTION_PRESETS.all });
    expect(withAttentionMode(start, 'pull').nudgeAfterMinutes).toBeNull();
  });
  it('a mode with banners needs notifications on', () => {
    expect(ATTENTION_MODES.filter(attentionModeNeedsNotifications)).toEqual(['all', 'push']);
  });
  it('a sound plays when one of its states has Sound ticked, a project action with its own switch', () => {
    const on = { projectActions: true };
    const quiet = withAttentionMode(DEFAULT_ATTENTION, 'quiet');
    expect(soundEventOn('needsYou', quiet, on)).toBe(false);
    // No mode changes a project action's sound.
    expect(soundEventOn('actionEnded', quiet, on)).toBe(true);
    expect(soundEventOn('actionEnded', withAttentionMode(DEFAULT_ATTENTION, 'all'), { projectActions: false })).toBe(false);
    const one = withAttentionChannel(quiet, 'permission', 'sound', true);
    expect(soundEventOn('needsYou', one, on)).toBe(true);
    expect(soundEventOn('finished', one, on)).toBe(false);
    expect(soundsOn(one)).toBe(true);
    expect(soundsOn(quiet)).toBe(false);
  });
  it('the whole Sound column switches to the preset it matches, else Custom', () => {
    const all = withAttentionMode(DEFAULT_ATTENTION, 'all');
    const silent = withSoundColumn(all, false);
    expect(silent.mode).toBe('custom');
    expect(soundsOn(silent)).toBe(false);
    expect(withSoundColumn(silent, true).mode).toBe('all');
    expect(withSoundColumn(withAttentionMode(DEFAULT_ATTENTION, 'quiet'), true).mode).toBe('custom');
  });
  it('a box changed after a preset makes it Custom', () => {
    const pull = withAttentionMode(DEFAULT_ATTENTION, 'pull');
    const changed = withAttentionChannel(pull, 'error', 'banner', true);
    expect(changed.mode).toBe('custom');
    expect(changed.byState.error.banner).toBe(true);
    // The preset it came from is left as it was.
    expect(ATTENTION_PRESETS.pull.error.banner).toBe(false);
    // Picking the card again resets the table.
    expect(withAttentionMode(changed, 'pull').byState).toEqual(ATTENTION_PRESETS.pull);
  });
  it('the colour is a box like the others', () => {
    const changed = withAttentionChannel(DEFAULT_ATTENTION, 'question', 'colour', true);
    expect(changed.mode).toBe('custom');
    expect(changed.byState.question.colour).toBe(true);
    expect(changed.byState.error.colour).toBe(false);
  });
});

describe('preferences saved before attention modes', () => {
  it('notifications and every sound on: Push', () => {
    const prefs = preferencesFromDisk({ notifications: { enabled: true }, sounds: { enabled: true, byEvent: { needsYou: 'Ping', finished: 'Glass', error: 'Basso', actionEnded: 'Pop' }, volume: 0.5, revision: 2 } });
    expect(prefs.attention).toEqual({ ...DEFAULT_ATTENTION, mode: 'push' });
  });
  it('sounds off (the old default): Custom, banners and the badge for every state, no sound', () => {
    const prefs = preferencesFromDisk({ notifications: { enabled: true }, sounds: { enabled: false } });
    expect(prefs.attention?.mode).toBe('custom');
    expect(prefs.attention?.byState).toEqual(every({ colour: false, banner: true, sound: false, badge: true }));
  });
});

describe('the retired Sounds switch', () => {
  const sounds = { byEvent: { needsYou: 'Ping', finished: 'Glass', error: 'Basso', actionEnded: 'Pop' }, volume: 0.5, revision: 2 };
  it('sounds off with attention saved: the Sound column cleared, project actions off, the sounds kept, the switch on', () => {
    const prefs = preferencesFromDisk({ sounds: { ...sounds, enabled: false }, attention: withAttentionMode(DEFAULT_ATTENTION, 'all') });
    expect(prefs.sounds?.enabled).toBe(true);
    expect(prefs.sounds?.byEvent).toEqual({ question: 'Ping', ...sounds.byEvent });
    expect(prefs.sounds?.projectActions).toBe(false);
    expect(prefs.attention?.mode).toBe('custom');
    expect(soundsOn(prefs.attention!)).toBe(false);
    expect(prefs.attention?.byState.question.colour).toBe(true);
  });
  it('sounds on: nothing changes', () => {
    const all = withAttentionMode(DEFAULT_ATTENTION, 'all');
    const prefs = preferencesFromDisk({ sounds: { ...sounds, enabled: true }, attention: all });
    expect(prefs.attention).toEqual(all);
    expect(prefs.sounds?.byEvent).toEqual({ question: 'Ping', ...sounds.byEvent });
  });
  it('a file saved before sounds: they were off', () => {
    const prefs = preferencesFromDisk({ minimalMode: false });
    expect(prefs.sounds?.enabled).toBe(true);
    expect(soundsOn(prefs.attention!)).toBe(false);
  });
  it('a fresh install keeps the defaults: Push with its sounds', () => {
    expect(preferencesFromDisk(undefined).sounds).toBeUndefined();
    expect(DEFAULT_SOUNDS.enabled).toBe(true);
  });
  it('notifications off and a moment set to no sound: only the sounds that play', () => {
    const prefs = preferencesFromDisk({ notifications: false, sounds: { enabled: true, byEvent: { needsYou: 'Ping', finished: 'none', error: 'Basso', actionEnded: 'Pop' }, volume: 0.5, revision: 2 } });
    expect(prefs.attention).toEqual({
      mode: 'custom',
      byState: { question: { colour: false, banner: false, sound: true, badge: true }, permission: { colour: false, banner: false, sound: true, badge: true }, review: { colour: false, banner: false, sound: false, badge: true }, error: { colour: false, banner: false, sound: true, badge: true } },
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
    const all = { ...withAttentionMode(DEFAULT_ATTENTION, 'all'), nudgeAfterMinutes: 60 };
    expect(derive(all)).toEqual(all);
  });
  it('a table saved without the colour takes the saved mode\'s', () => {
    const { byState } = withAttentionMode(DEFAULT_ATTENTION, 'pull');
    const without = Object.fromEntries(Object.entries(byState).map(([state, { colour: _, ...rest }]) => [state, rest]));
    expect(derive({ mode: 'pull', byState: without })).toEqual(withAttentionMode(DEFAULT_ATTENTION, 'pull'));
  });
  it('a mode that no longer exists takes the preset its table matches', () => {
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
    expect(derive(null).mode).toBe('push');
    expect(sanitizeAttention(null, DEFAULT_NOTIFICATIONS, { ...DEFAULT_SOUNDS, enabled: false }).mode).toBe('custom');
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
  it('leaves out snoozed and archived reviews, and a failed session marked done', () => {
    const states = sessionAttentions({
      hosts: [host('snoozed', 'idle'), host('archived', 'idle'), host('failed', 'error')],
      permissions: [],
      sessions: new Map([
        ['snoozed', summary({ unread: true, remindAt: 999 })],
        ['archived', summary({ unread: true, archivedAt: 500 })],
        ['failed', summary({ archivedAt: 500 })],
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
    expect(badgeCount(states, { byState: ATTENTION_PRESETS.quiet })).toBe(4);
    expect(badgeCount(states, { byState: withAttentionChannel(DEFAULT_ATTENTION, 'review', 'badge', false).byState })).toBe(3);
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
