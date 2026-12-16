import { withAttentionMode, type Preferences, type PreferencesPatch } from '@seshboard/protocol/client';

/** A few settings changed together for one aim. Nothing is kept of it after: each setting stays yours to change. */
export interface SettingsPreset {
  id: 'quiet' | 'lean' | 'minimal';
  label: string;
  /** What it is for, in one line. */
  detail: string;
  /** The settings it changes, in a few words. */
  changes: string;
  patch(prefs: Preferences): PreferencesPatch;
}

export const PRESETS: readonly SettingsPreset[] = [
  {
    id: 'quiet',
    label: 'Quiet',
    detail: 'You look when you want to. Nothing calls you.',
    changes: 'Attention on Pull, no reminders, no sounds',
    patch: (p) => ({ attention: withAttentionMode(p.attention, 'pull'), notifications: { reminders: false }, sounds: { projectActions: false } }),
  },
  {
    id: 'lean',
    label: 'Lean',
    detail: 'Use less of your plan on every session.',
    changes: 'Auto model leans cheaper, no extras in replies, a warning for a large context',
    patch: (p) => ({ autoModel: { ...p.autoModel, enabled: true, lean: 'cheaper' }, agentVisuals: false, skimMarks: false, contextWarning: { enabled: true } }),
  },
  {
    id: 'minimal',
    label: 'Minimal',
    detail: 'A calm window with less colour and fewer icons.',
    changes: 'Minimal mode, grey projects, no file icons',
    patch: () => ({ minimalMode: true, projectColors: false, fileIconTheme: '' }),
  },
];
