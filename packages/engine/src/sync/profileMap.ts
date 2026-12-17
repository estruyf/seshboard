import { createHmac } from 'node:crypto';
import { BUILTIN_PROFILE_ID, deviceProfileRef, oldProfileRef, parseProfileRef, sharedProfileRef, type SessionProvider } from '@seshboard/protocol';

/**
 * Which profile on each computer stands for which shared profile (docs/device-sync.md, Profiles). Pure: the same
 * folder holds another account on another computer, so nothing here goes by folder or by profile id alone.
 *
 * Each computer publishes its own part of the map in its own record (`devices/<id>.json`), which only it writes, so no
 * two computers ever change the same file and an older Seshboard never drops it.
 */

/** One profile of one computer, as that computer's record says it. */
export interface DeviceProfile {
  tool: SessionProvider;
  /** The profile's id on that computer: never shown, it only turns an id an older Seshboard synced into its profile. */
  profileId: string;
  /** What it is called there. */
  localName: string;
  /** Its folder, as `~/…` inside the home folder, else its last part only. */
  folder: string;
  /** The shared profile it stands for, by name; null: it isn't synced, or that computer hasn't picked one yet. */
  shared: string | null;
  /** Tells whether two computers are signed in to the same account (`accountTag`); null: not known. */
  account: string | null;
}

/** A profile on this device, with what it is matched to. */
export interface LocalProfile {
  profileId: string;
  tool: SessionProvider;
  name: string;
  /** The shared profile's name; null: Don't sync; undefined: not picked yet. */
  shared: string | null | undefined;
}

/** Another computer, as far as turning ids into shared profiles goes. `profiles` null: an older Seshboard, which has no map. */
export interface OtherDevice {
  id: string;
  profiles: readonly DeviceProfile[] | null;
}

/** A shared profile's id: its name without case, as item ids have always had it (`toolPrefix`). */
export const sharedId = (name: string): string => name.trim().toLowerCase();

/**
 * Tells whether two computers are signed in to the same account, without saying which account it is: an HMAC keyed with
 * the account's own random id, never made from the email address or a name alone, since anyone could try addresses
 * until one fits. With an encrypted sync the key also holds the data key, and only then may `weak` (a login name) be used.
 */
export function accountTag(tool: SessionProvider, account: { uuid: string | null; organization: string | null; weak?: string | null } | null, dataKey: Buffer | null): string | null {
  if (!account) return null;
  const text = `seshboard-sync-account\n${tool}\n`;
  if (account.uuid) {
    const key = dataKey ? Buffer.concat([dataKey, Buffer.from(account.uuid)]) : Buffer.from(account.uuid);
    return createHmac('sha256', key).update(`${text}${account.organization ?? ''}`).digest('hex').slice(0, 32);
  }
  return dataKey && account.weak ? createHmac('sha256', dataKey).update(`${text}${account.weak.trim().toLowerCase()}`).digest('hex').slice(0, 32) : null;
}

/**
 * What the profiles not settled yet become: on the first run with the map each keeps the name it synced as (its own),
 * so a setup that works stays as it is. A profile added later takes its own name only when no computer has it yet;
 * otherwise nobody said it is the same one, so it waits for you.
 */
export function settleMatches(local: readonly LocalProfile[], known: readonly { tool: SessionProvider; id: string }[], first: boolean): Record<string, string | null> {
  const taken = new Set(local.flatMap((p) => (p.shared ? [`${p.tool}\0${sharedId(p.shared)}`] : [])));
  const used = new Set(known.map((k) => `${k.tool}\0${k.id}`));
  const out: Record<string, string | null> = {};
  for (const p of local) {
    if (p.shared !== undefined) continue;
    const key = `${p.tool}\0${sharedId(p.name)}`;
    if (taken.has(key) || (!first && used.has(key))) continue;
    taken.add(key);
    out[p.profileId] = p.name;
  }
  return out;
}

export interface MapView {
  deviceId: string;
  local: readonly LocalProfile[];
  others: readonly OtherDevice[];
  /** Profiles that were on this device (removed since), by id: what they stood for. */
  past: Readonly<Record<string, string>>;
}

const refOf = (p: Pick<DeviceProfile, 'tool' | 'profileId'> & { shared?: string | null }, deviceId: string) => (p.shared ? sharedProfileRef(p.tool, sharedId(p.shared)) : deviceProfileRef(deviceId, p.profileId));

/** This device's profile id as the sync writes it. An id that is gone here, or an old one nobody knows yet, stays as it was. */
export function profileOut(value: string, view: MapView): string {
  const ref = parseProfileRef(value);
  if (ref) return ref.kind === 'old' ? ref.profileId : value;
  const mine = view.local.find((p) => p.profileId === value);
  return mine ? refOf(mine, view.deviceId) : (view.past[value] ?? value);
}

/**
 * A profile from the sync as this device keeps it: its own profile when one is matched, else the reference, which
 * nothing here takes for a profile (so nothing starts with another one). `from` is the device that wrote a plain id
 * (an older Seshboard's); null when the history doesn't say.
 */
export function profileIn(value: string, view: MapView, from: string | null): string {
  const mine = (id: string) => view.local.some((p) => p.profileId === id);
  const ref = parseProfileRef(value);
  if (ref?.kind === 'shared') return view.local.find((p) => p.shared && sharedProfileRef(p.tool, sharedId(p.shared)) === value)?.profileId ?? value;
  if (ref?.kind === 'device') return ref.deviceId === view.deviceId && mine(ref.profileId) ? ref.profileId : value;
  const id = ref ? ref.profileId : value;
  const by = ref ? ref.deviceId : from;
  if (by === view.deviceId) return mine(id) || !view.past[id] ? id : profileIn(view.past[id]!, view, null);
  if (id !== BUILTIN_PROFILE_ID) {
    // Made once, on one computer: whoever has it.
    if (mine(id)) return id;
    if (view.past[id]) return profileIn(view.past[id], view, null);
    for (const other of view.others) {
      const entry = other.profiles?.find((p) => p.profileId === id);
      if (entry) return profileIn(refOf(entry, other.id), view, null);
    }
    return oldProfileRef(by, id);
  }
  // `default` is every computer's built-in profile, whoever is signed in there: it means the one of the device that wrote it.
  const writer = by ? view.others.find((o) => o.id === by) : undefined;
  const entry = writer?.profiles?.find((p) => p.profileId === id);
  if (entry) return profileIn(refOf(entry, writer!.id), view, null);
  if (by) return oldProfileRef(by, id);
  // Nobody knows who wrote it: only when it means the same everywhere.
  const here = view.local.find((p) => p.profileId === id);
  const everywhere = view.others.map((o) => o.profiles?.find((p) => p.profileId === id)?.shared ?? null);
  return here?.shared && everywhere.every((s) => s !== null && sharedId(s) === sharedId(here.shared!)) ? id : oldProfileRef(null, id);
}

/** The folder as another computer may see it: `~/…` in the home folder, else only its last part (the rest is this computer's). */
export function shownFolder(folder: string, home: string): string {
  const at = folder.replace(/\\/g, '/').replace(/\/+$/, '');
  const root = home.replace(/\\/g, '/').replace(/\/+$/, '');
  if (at === root) return '~';
  return at.startsWith(`${root}/`) ? `~/${at.slice(root.length + 1)}` : `…/${at.split('/').pop() ?? ''}`;
}

const str = (v: unknown, max = 400) => (typeof v === 'string' && v.length <= max ? v : null);

/** The map in a device's record, read leniently: an entry that doesn't read is left out; null for a record without one. */
export function parseDeviceProfiles(raw: unknown): DeviceProfile[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.flatMap((entry) => {
    const e = (entry ?? {}) as Record<string, unknown>;
    const tool = str(e.tool, 40);
    const profileId = str(e.profileId, 100);
    const localName = str(e.localName);
    if (!tool || !profileId || localName === null) return [];
    return [{ tool: tool as SessionProvider, profileId, localName, folder: str(e.folder, 4096) ?? '', shared: str(e.shared), account: str(e.account, 64) }];
  });
}

/** Where a profile's id is in a synced entry, by the item's kind. */
const PATHS: Record<string, readonly string[]> = { schedule: ['draft', 'profileId'], trigger: ['draft', 'profileId'], later: ['profileId'], preferences: ['helperModel', 'profileId'], canvas: ['session', 'profileId'] };

/** The profile a synced entry names; null when it names none. */
export function profileOfEntry(kind: string, value: unknown): string | null {
  let at: unknown = value;
  for (const key of PATHS[kind] ?? ['']) at = at && typeof at === 'object' ? (at as Record<string, unknown>)[key] : undefined;
  return typeof at === 'string' && at ? at : null;
}

/** The entry with another profile in it; the same entry when nothing changes. */
export function withProfile<T>(kind: string, value: T, map: (profileId: string) => string): T {
  const current = profileOfEntry(kind, value);
  const next = current === null ? null : map(current);
  if (next === null || next === current) return value;
  const put = (at: unknown, [key, ...rest]: readonly string[]): unknown => ({ ...(at as object), [key!]: rest.length ? put((at as Record<string, unknown>)[key!], rest) : next });
  return put(value, PATHS[kind]!) as T;
}

/**
 * The device that chose the profile an item has now: the writer of the oldest version, back from the newest, that has
 * the same one. Null when the history doesn't go back far enough to say. `versions` is newest first.
 */
export function profileWriter(profile: string, versions: ReadonlyArray<{ deviceId: string; profile: string | null; parent?: string | undefined; version: string }>, historyFull: boolean): string | null {
  let writer: string | null = null;
  for (const [index, v] of versions.entries()) {
    if (v.profile !== profile) return writer;
    writer = v.deviceId;
    if (index === versions.length - 1 && (historyFull || v.parent)) return null;
  }
  return writer;
}
