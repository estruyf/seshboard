import { nativeTheme } from 'electron';
import { DEFAULT_PREFERENCES, NEW_USER_PREFERENCES, mergePreferences, preferencesFromDisk, sanitizePreferences, type ColorScheme, type Preferences } from '@seshboard/protocol/bridge';
import { readJsonFile, writeFileAtomic } from './jsonFile.ts';

/**
 * The user's preferences, saved as JSON in the app's data folder. Setting the
 * colour scheme sets nativeTheme.themeSource, which flips prefers-color-scheme in every window.
 */
export class PreferencesStore {
  #prefs: Preferences;

  /**
   * `forcedScheme` (SESHBOARD_COLOR_SCHEME) overrides the saved one for this run only. `newUser`: a fresh install (no
   * file yet) starts with `NEW_USER_PREFERENCES`; scripted runs leave it off, so their steps see the plain defaults.
   */
  constructor(
    private readonly file: string,
    private readonly forcedScheme?: ColorScheme,
    newUser = false,
  ) {
    // No preferences yet, or a damaged file (kept as preferences.json.bak): the defaults, and the first launch setup.
    const saved = readJsonFile(file);
    this.#prefs = { ...DEFAULT_PREFERENCES, ...(newUser && saved === undefined ? NEW_USER_PREFERENCES : {}), ...preferencesFromDisk(saved) };
    nativeTheme.themeSource = forcedScheme ?? this.#prefs.colorScheme;
  }

  get(): Preferences {
    return this.forcedScheme ? { ...this.#prefs, colorScheme: this.forcedScheme } : { ...this.#prefs };
  }

  /** Applies a (validated) change; returns the new preferences. The notification and sound settings may name only some fields. */
  update(patch: unknown): Preferences {
    this.#prefs = { ...this.#prefs, ...sanitizePreferences(mergePreferences(this.#prefs, patch)) };
    nativeTheme.themeSource = this.#prefs.colorScheme;
    try {
      // Written in one step, so a crash mid-write can't reset every preference.
      writeFileAtomic(this.file, `${JSON.stringify(this.#prefs, null, 2)}\n`);
    } catch {
      // Still applied for this run.
    }
    return this.get();
  }
}
