import { REMOTE_FEATURE_PUSH_KEY } from '@seshboard/protocol/remote-client';

/**
 * Whether this browser can get push notifications, and what to say when it can't. Pure: the browser's answers come
 * in as parameters, so iOS's rules are easy to check. iOS only allows push for a page added to the Home Screen and
 * opened from there.
 */
export type PushSupport = 'ready' | 'home-screen' | 'denied' | 'unsupported';

export interface BrowserFacts {
  serviceWorker: boolean;
  pushManager: boolean;
  notification: boolean;
  /** iPhone or iPad (iPadOS Safari says it's a Mac; only its touch screen tells). */
  ios: boolean;
  /** Opened from the Home Screen. */
  standalone: boolean;
  permission: 'default' | 'granted' | 'denied';
}

export function pushSupport(facts: BrowserFacts): PushSupport {
  if (facts.ios && !facts.standalone) return 'home-screen';
  if (!facts.serviceWorker || !facts.pushManager || !facts.notification) return 'unsupported';
  if (facts.permission === 'denied') return 'denied';
  return 'ready';
}

export const isIosAgent = (userAgent: string, maxTouchPoints: number) => /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);

/** A VAPID key (base64url) as `pushManager.subscribe` takes it. */
export function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(base64url.length / 4) * 4, '=');
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Bytes as base64url without padding, as VAPID keys are written. */
export function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Which key the subscription is made with for a computer: the phone's own, which every computer that takes it
 * (`REMOTE_FEATURE_PUSH_KEY`) signs with, so one subscription gets them all; an older computer's own key while it is
 * the only one paired; or none, for an older computer next to others, whose key would take the subscription away
 * from them.
 */
export type PushKeyFor = 'own' | 'computer' | 'none';

export function pushKeyFor(features: readonly string[], paired: number): PushKeyFor {
  if (features.includes(REMOTE_FEATURE_PUSH_KEY)) return 'own';
  return paired <= 1 ? 'computer' : 'none';
}

/** What a computer's pushes start with: its name, once the phone is paired with more than one. */
export function pushLabel(name: string, paired: number): string | undefined {
  const label = name.trim().slice(0, 60);
  return paired > 1 && label ? label : undefined;
}

export const sameBytes = (a: ArrayBuffer | Uint8Array | null | undefined, b: Uint8Array) => {
  if (!a) return false;
  const left = new Uint8Array(a);
  return left.length === b.length && left.every((byte, i) => byte === b[i]);
};

/** What this device asked for, kept on the device. */
export interface PushPrefs {
  on: boolean;
  needsYou: boolean;
  finished: boolean;
  /** A session's Remind me later coming back. */
  reminders: boolean;
  /** The moments that come only while nobody uses the computer that sends them (keyboard or mouse for 5 minutes, locked or asleep). */
  onlyWhenAway: { needsYou: boolean; finished: boolean; reminders: boolean };
  /** Companions (#424) whose pushes this phone doesn't want, by their key in the list (`<computer>:<id>`). */
  mutedCompanions: string[];
}

export const DEFAULT_PREFS: PushPrefs = { on: false, needsYou: true, finished: true, reminders: true, onlyWhenAway: { needsYou: true, finished: true, reminders: true }, mutedCompanions: [] };

export function parsePrefs(raw: string | null): PushPrefs {
  try {
    const value = JSON.parse(raw ?? 'null') as (Partial<Omit<PushPrefs, 'onlyWhenAway'>> & { onlyWhenAway?: Partial<PushPrefs['onlyWhenAway']> }) | null;
    if (!value || typeof value !== 'object') return DEFAULT_PREFS;
    // Saved before the away choice: away is the default, since a phone that pings while you sit at the computer is noise.
    const away = value.onlyWhenAway && typeof value.onlyWhenAway === 'object' ? value.onlyWhenAway : {};
    const muted = Array.isArray(value.mutedCompanions) ? value.mutedCompanions.filter((k): k is string => typeof k === 'string').slice(0, 200) : [];
    const finished = value.finished !== false;
    const finishedAway = away.finished !== false;
    // Saved before reminders had their own choice: they came with Finished, so they start as Finished is.
    const reminders = typeof value.reminders === 'boolean' ? value.reminders : finished;
    const remindersAway = typeof away.reminders === 'boolean' ? away.reminders : finishedAway;
    return { on: value.on === true, needsYou: value.needsYou !== false, finished, reminders, onlyWhenAway: { needsYou: away.needsYou !== false, finished: finishedAway, reminders: remindersAway }, mutedCompanions: muted };
  } catch {
    return DEFAULT_PREFS;
  }
}

/** A moment's choice in Settings: always, only while you're away from the computer, or never. */
export type MomentMode = 'always' | 'away' | 'off';
export type Moment = 'needsYou' | 'finished' | 'reminders';

/** Every moment, in the order the rows show. */
export const MOMENT_KEYS: readonly Moment[] = ['needsYou', 'finished', 'reminders'];

/** Whether any moment is on: with none, the computers forget this device's subscription. */
export const anyMoment = (prefs: Pick<PushPrefs, Moment>): boolean => MOMENT_KEYS.some((moment) => prefs[moment]);

export function momentMode(prefs: PushPrefs, moment: Moment): MomentMode {
  if (!prefs.on || !prefs[moment]) return 'off';
  return prefs.onlyWhenAway[moment] ? 'away' : 'always';
}

/** The change a choice makes: Off turns the moment off and keeps its away choice for when it comes back on. */
export function modeChange(prefs: PushPrefs, moment: Moment, mode: MomentMode): Partial<PushPrefs> {
  if (mode === 'off') return { [moment]: false };
  return { [moment]: true, onlyWhenAway: { ...prefs.onlyWhenAway, [moment]: mode === 'away' } };
}

/** The companions one computer should leave out of its pushes: the muted keys of that computer, as its own ids. */
export function mutedOn(prefs: Pick<PushPrefs, 'mutedCompanions'>, computerId: string): string[] {
  const prefix = `${computerId}:`;
  return prefs.mutedCompanions.filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
}

/** Turns a companion's pushes on or off on this phone, by its key in the list. */
export function toggleCompanion(prefs: Pick<PushPrefs, 'mutedCompanions'>, key: string, on: boolean): string[] {
  const rest = prefs.mutedCompanions.filter((k) => k !== key);
  return on ? rest : [...rest, key];
}
