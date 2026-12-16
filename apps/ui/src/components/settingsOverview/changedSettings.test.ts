import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES, mergePreferences, sanitizePreferences, withAttentionMode, type Preferences, type PreferencesPatch } from '@seshboard/protocol/client';
import { settingsIndex } from '../settingsSearch/settingsIndex.ts';
import { changedSettings, NOT_SETTINGS, previewPatch, resetPatch, SETTINGS, undoPatch, type SettingNames } from './changedSettings.ts';
import { PRESETS } from './presets.ts';

const names: SettingNames = { model: (m) => m, theme: (id) => id };
/** The preferences after a change, as the store and main save it. */
const after = (prefs: Preferences, patch: PreferencesPatch): Preferences => ({ ...prefs, ...sanitizePreferences(mergePreferences(prefs, patch)) });
const changedIds = (prefs: Preferences) => changedSettings(prefs, names).map((c) => c.entry);

describe('the settings Overview knows', () => {
  // A new preference fails this until it is described, or named as no setting.
  it('covers every preference, each once as one or the other', () => {
    const described = new Set<string>(SETTINGS.map((s) => s.key));
    const all = Object.keys(DEFAULT_PREFERENCES);
    expect(all.filter((key) => !described.has(key) && !(NOT_SETTINGS as readonly string[]).includes(key))).toEqual([]);
    expect(NOT_SETTINGS.filter((key) => described.has(key))).toEqual([]);
  });

  it('points at settings search can find, each once', () => {
    const entries = new Set(settingsIndex().map((e) => e.id));
    expect(SETTINGS.filter((s) => !entries.has(s.entry)).map((s) => s.entry)).toEqual([]);
    expect(new Set(SETTINGS.map((s) => s.entry)).size).toBe(SETTINGS.length);
  });

  it('has words for every default', () => {
    expect(SETTINGS.filter((s) => !s.show(DEFAULT_PREFERENCES, names)).map((s) => s.entry)).toEqual([]);
  });
});

describe('changedSettings', () => {
  it('is empty on the defaults', () => {
    expect(changedSettings(DEFAULT_PREFERENCES, names)).toEqual([]);
  });

  it('says the value and the default in the words of the page', () => {
    const prefs = after(DEFAULT_PREFERENCES, { newSessionModel: 'opus', focusLimit: 3, confirmQuit: false });
    expect(changedSettings(prefs, names)).toEqual([
      { entry: 'confirm-quit', value: 'Off', byDefault: 'On' },
      { entry: 'focus-limit', value: '3 sessions', byDefault: 'Off' },
      { entry: 'new-session-model', value: 'opus', byDefault: "Claude Code's default" },
    ]);
  });

  it('tells the parts of one preference apart', () => {
    expect(changedIds(after(DEFAULT_PREFERENCES, { sounds: { volume: 0.2, byEvent: { error: 'none' } } }))).toEqual(['sound-error', 'sound-volume']);
  });
});

describe('resetPatch', () => {
  it('puts back one part and leaves its neighbours', () => {
    const prefs = after(DEFAULT_PREFERENCES, { sounds: { volume: 0.2, byEvent: { error: 'none' } }, autoModel: { ...DEFAULT_PREFERENCES.autoModel, lean: 'cheaper', suggest: false } });
    const next = after(prefs, resetPatch(prefs, ['sound-volume', 'auto-model-lean']));
    expect(changedIds(next)).toEqual(['sound-error', 'auto-model-suggest']);
  });

  it('puts everything back at once, also several parts of one preference', () => {
    let prefs = DEFAULT_PREFERENCES;
    for (const preset of PRESETS) prefs = after(prefs, preset.patch(prefs));
    prefs = after(prefs, { attention: { ...prefs.attention, showWaiting: false }, sounds: { volume: 0.1 }, fileLinkClick: 'file-manager' });
    expect(changedIds(prefs).length).toBeGreaterThan(8);
    expect(changedIds(after(prefs, resetPatch(prefs, changedIds(prefs))))).toEqual([]);
  });

  it('can be undone', () => {
    const prefs = after(DEFAULT_PREFERENCES, { attention: withAttentionMode(DEFAULT_PREFERENCES.attention, 'quiet'), fileLinkClick: 'file-manager' });
    const patch = resetPatch(prefs, changedIds(prefs));
    expect(after(after(prefs, patch), undoPatch(prefs, patch))).toEqual(prefs);
  });
});

describe('presets', () => {
  it('previews only what would change', () => {
    const quiet = PRESETS.find((p) => p.id === 'quiet')!;
    expect(previewPatch(DEFAULT_PREFERENCES, quiet.patch(DEFAULT_PREFERENCES), names)).toEqual([
      { entry: 'attention', now: 'Push', then: 'Pull' },
      { entry: 'notifications-reminders', now: 'On', then: 'Off' },
      { entry: 'sound-action-ended', now: 'Pop', then: 'Off' },
    ]);
    const on = after(DEFAULT_PREFERENCES, quiet.patch(DEFAULT_PREFERENCES));
    expect(previewPatch(on, quiet.patch(on), names)).toEqual([]);
  });

  it('changes something from the defaults, and keeps it through a save', () => {
    for (const preset of PRESETS) {
      const patch = preset.patch(DEFAULT_PREFERENCES);
      const shown = previewPatch(DEFAULT_PREFERENCES, patch, names).map((r) => r.entry);
      expect(shown.length, preset.id).toBeGreaterThan(0);
      expect(changedIds(after(DEFAULT_PREFERENCES, patch)), preset.id).toEqual(shown);
    }
  });
});
