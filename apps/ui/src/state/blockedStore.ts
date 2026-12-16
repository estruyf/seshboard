import { useEffect } from 'react';
import { create } from 'zustand';
import type { BlockedInfo, BlockedSetting, Preferences } from '@seshboard/protocol/bridge';
import type { EngineClient } from '../engine/connection.ts';
import { useEngineConnection } from '../engine/useEngine.ts';
import { useClone } from './cloneStore.ts';
import { usePreferences } from './preferencesStore.ts';
import { useRemote } from './remoteStore.ts';
import { useTerminals } from './terminalsStore.ts';

/*
 * What the blocked notices know and remember (docs/blocked-notice.md): when a setting they switch was turned on (or a
 * profile signed in), wherever that was done, and the calls whose button you used. Whether a setting is on is never
 * kept here: its own store says. Kept across restarts, so a fixed card keeps its time.
 */

const STORAGE_KEY = 'ui.blocked';
/** Calls remembered at most, the latest ones. */
const KEEP = 100;
/** A signed out answer some providers keep for a moment (Antigravity's 10 s): asked again after it. */
const ASK_AGAIN_MS = 11_000;

interface Kept {
  /** By setting, or `sign-in:<profile id>`. */
  turnedOn: Record<string, number>;
  /** By the stopped call's id: when you used its button. */
  handled: Record<string, number>;
}
interface BlockedStore extends Kept {
  /** Provider profiles, by id: signed in or not, as their CLI last said. Asked when a notice needs it, never kept. */
  signedIn: Record<string, boolean>;
}

function read(): Kept {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<Kept> | null;
    return { turnedOn: raw?.turnedOn ?? {}, handled: raw?.handled ?? {} };
  } catch {
    return { turnedOn: {}, handled: {} };
  }
}

export const useBlocked = create<BlockedStore>()(() => ({ ...read(), signedIn: {} }));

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

const turnedOn = (key: string): void => keep((kept) => ({ ...kept, turnedOn: { ...kept.turnedOn, [key]: Date.now() } }));

// --- Is it on now? -------------------------------------------------------------------------------------------------

/** The settings that live in the preferences. Agents may use the browser when both settings it needs are on. */
const PREFERENCE: Partial<Record<BlockedSetting, (prefs: Preferences) => boolean>> = {
  browser: (prefs) => prefs.browserEnabled,
  browserControl: (prefs) => prefs.browserEnabled && prefs.browserControl,
  browserScripts: (prefs) => prefs.browserScripts,
};

usePreferences.subscribe((now, before) => {
  for (const [setting, on] of Object.entries(PREFERENCE)) if (on(now.prefs) && !on(before.prefs)) turnedOn(setting);
});
useRemote.subscribe((now, before) => {
  if (before.status?.settings.agents === false && now.status && now.status.settings.agents !== false) turnedOn('agentsAcross');
});
useClone.subscribe((now, before) => {
  if (before.settings && !before.settings.enabled && now.settings?.enabled) turnedOn('clone');
});

/** Where a fix's time is kept; null for one that has none (a panel, another computer). */
const keyOf = (info: BlockedInfo | null): string | null => (info?.needs.kind === 'setting' ? info.needs.setting : info?.needs.kind === 'sign-in' ? `sign-in:${info.needs.profileId}` : null);

/** Whether what a reason needs is on (or signed in) now, and when that happened, if this app saw it. Always off for what it can't know; null: another computer's session, which this app can't ask about. */
export function useFixed(info: BlockedInfo | null): { on: boolean; turnedOnAt: number | null } {
  const setting = info?.needs.kind === 'setting' ? info.needs.setting : null;
  const profileId = info?.needs.kind === 'sign-in' ? info.needs.profileId : null;
  const key = keyOf(info);
  const preference = usePreferences((s) => (setting ? (PREFERENCE[setting]?.(s.prefs) ?? false) : false));
  const agents = useRemote((s) => setting === 'agentsAcross' && s.status !== null && s.status.settings.agents !== false);
  const clone = useClone((s) => setting === 'clone' && (s.settings?.enabled ?? false));
  const signedIn = useSignedIn(profileId);
  const turnedOnAt = useBlocked((s) => (key ? (s.turnedOn[key] ?? null) : null));
  return { on: preference || agents || clone || signedIn, turnedOnAt };
}

/** Asks a provider profile's CLI whether it is signed in. */
async function askSignedIn(client: EngineClient, profileId: string): Promise<boolean> {
  const { signedIn } = await client.call('providers.status', { profileId });
  const before = useBlocked.getState().signedIn[profileId];
  useBlocked.setState((s) => ({ signedIn: { ...s.signedIn, [profileId]: signedIn } }));
  if (signedIn && before === false) turnedOn(`sign-in:${profileId}`);
  return signedIn;
}

/** Whether a provider profile is signed in, asked once, and again when this window comes back while it isn't (you may have signed in elsewhere). */
function useSignedIn(profileId: string | null): boolean {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const known = useBlocked((s) => (profileId ? s.signedIn[profileId] : undefined));
  useEffect(() => {
    if (!client || !profileId || known) return;
    const ask = () => void askSignedIn(client, profileId).catch(() => {});
    if (known === undefined) ask();
    window.addEventListener('focus', ask);
    return () => window.removeEventListener('focus', ask);
  }, [client, profileId, known]);
  return known ?? false;
}

/** A start that the provider refused as signed out says it better than what was asked before. */
export const markSignedOut = (profileId: string): void => {
  if (useBlocked.getState().signedIn[profileId] !== false) useBlocked.setState((s) => ({ signedIn: { ...s.signedIn, [profileId]: false } }));
};

/** The profile's Sign in terminal ended (signed in, or given up): its CLI is asked then. */
export function askWhenTerminalEnds(client: EngineClient, profileId: string, terminalId: string): void {
  let seen = false;
  const ended = () => {
    const terminal = useTerminals.getState().terminals.get(terminalId);
    if (terminal) seen = true;
    if (terminal ? terminal.exitCode === null : !seen) return;
    off();
    void askSignedIn(client, profileId)
      .then((signedIn) => {
        if (!signedIn) setTimeout(() => void askSignedIn(client, profileId).catch(() => {}), ASK_AGAIN_MS);
      })
      .catch(() => {});
  };
  const off = useTerminals.subscribe(ended);
}

if (typeof window !== 'undefined') window.addEventListener('storage', (event) => event.key === STORAGE_KEY && useBlocked.setState(read()));
