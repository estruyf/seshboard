import { create } from 'zustand';
import type { BlockedSetting, Preferences } from '@seshboard/protocol/bridge';
import { usePreferences } from './preferencesStore.ts';

/*
 * What the blocked cards remember (docs/browser.md, When Seshboard stops the agent): when a setting they switch was
 * turned on, wherever that was done, and the calls whose button you used. Whether a setting is on is never kept here:
 * the preferences say. Kept across restarts, so a fixed card keeps its time.
 */

const STORAGE_KEY = 'ui.blocked';
/** Calls remembered at most, the latest ones. */
const KEEP = 100;

interface Kept {
  turnedOn: Partial<Record<BlockedSetting, number>>;
  /** By the stopped call's id: when you used its button. */
  handled: Record<string, number>;
}

function read(): Kept {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<Kept> | null;
    return { turnedOn: raw?.turnedOn ?? {}, handled: raw?.handled ?? {} };
  } catch {
    return { turnedOn: {}, handled: {} };
  }
}

/** Agents may use the browser: both settings it needs are on. */
export const settingOn = (prefs: Preferences, setting: BlockedSetting): boolean => (setting === 'browserControl' ? prefs.browserEnabled && prefs.browserControl : prefs.browserScripts);

export const useBlocked = create<Kept>()(() => read());

/** From what is stored, not from this window's copy: another window may have added to it. */
function keep(change: (kept: Kept) => Kept): void {
  const next = change(read());
  useBlocked.setState(next);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Full or not there: the card shows its line without a time after a restart.
  }
}

/** You used the button of the card under this call. */
export const markHandled = (callId: string, at = Date.now()): void =>
  keep((kept) => ({ ...kept, handled: Object.fromEntries([...Object.entries(kept.handled).filter(([id]) => id !== callId), [callId, at]].slice(-KEEP)) }));

usePreferences.subscribe((now, before) => {
  for (const setting of ['browserControl', 'browserScripts'] as const) {
    if (settingOn(now.prefs, setting) && !settingOn(before.prefs, setting)) keep((kept) => ({ ...kept, turnedOn: { ...kept.turnedOn, [setting]: Date.now() } }));
  }
});

if (typeof window !== 'undefined') window.addEventListener('storage', (event) => event.key === STORAGE_KEY && useBlocked.setState(read()));
