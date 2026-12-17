import type { SessionProvider } from './providerConstants.ts';

/**
 * How a synced item names a profile (docs/device-sync.md, Profiles). A profile's own id means nothing on another
 * computer (`default` is each computer's built-in profile, whoever is signed in there), so an item in the sync names
 * the shared profile, and each computer turns that into its own profile and back. The reference sits in the same
 * `profileId` field, so an older Seshboard sends it back as it came.
 *
 * - `seshboard-profile:<tool>/<shared profile>`: a shared profile. Kept in this computer's own settings too while no
 *   profile here is matched to it, so the item says what it waits for.
 * - `seshboard-profile:device/<device id>/<profile id>`: a profile that computer doesn't sync.
 * - `seshboard-profile:old/<device id, or ->/<profile id>`: an id an older Seshboard wrote, whose computer hasn't said yet
 *   which shared profile it is. Never written in the sync: there the id stays as it was.
 *
 * No zod here: the UI reads these too.
 */
const PREFIX = 'seshboard-profile:';
/** The most a `profileId` field takes (`LaterDraft`, a trigger's draft). */
const MAX = 100;

export type ProfileRef =
  /** `hashed`: the name was too long to fit, and `sharedId` is its short form (compare the whole reference instead). */
  | { kind: 'shared'; tool: SessionProvider; sharedId: string; hashed: boolean }
  | { kind: 'device'; deviceId: string; profileId: string }
  | { kind: 'old'; deviceId: string | null; profileId: string };

export const isProfileRef = (value: string | null | undefined): value is string => typeof value === 'string' && value.startsWith(PREFIX);

/** FNV-1a over the name, twice with other seeds: a short stand-in for a name too long to fit, the same everywhere. */
function shortHash(text: string): string {
  const run = (seed: number) => {
    let hash = seed >>> 0;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
    return hash.toString(16).padStart(8, '0');
  };
  return run(0x811c9dc5) + run(0x9e3779b1);
}

/** The last part of a shared profile's reference: its id, encoded, or `~` and a short form of one that is too long. */
const sharedPart = (tool: SessionProvider, sharedId: string): string => {
  const encoded = encodeURIComponent(sharedId);
  return PREFIX.length + tool.length + 1 + encoded.length <= MAX ? encoded : `~${shortHash(sharedId)}`;
};

export const sharedProfileRef = (tool: SessionProvider, sharedId: string): string => `${PREFIX}${tool}/${sharedPart(tool, sharedId)}`;
export const deviceProfileRef = (deviceId: string, profileId: string): string => `${PREFIX}device/${deviceId}/${profileId}`;
export const oldProfileRef = (deviceId: string | null, profileId: string): string => `${PREFIX}old/${deviceId ?? '-'}/${profileId}`;

export function parseProfileRef(value: string | null | undefined): ProfileRef | null {
  if (!isProfileRef(value)) return null;
  const [head = '', a = '', ...rest] = value.slice(PREFIX.length).split('/');
  if (head === 'device' && a && rest.length) return { kind: 'device', deviceId: a, profileId: rest.join('/') };
  if (head === 'old' && a && rest.length) return { kind: 'old', deviceId: a === '-' ? null : a, profileId: rest.join('/') };
  if (!head || !a || rest.length) return null;
  if (/^~[0-9a-f]{16}$/.test(a)) return { kind: 'shared', tool: head as SessionProvider, sharedId: a, hashed: true };
  try {
    return { kind: 'shared', tool: head as SessionProvider, sharedId: decodeURIComponent(a), hashed: false };
  } catch {
    return null;
  }
}

/**
 * Why nothing starts with a profile that isn't on this computer, for a row and for the start that is refused. `names`:
 * the shared profiles' names by reference (`SyncStatus.profileNames`). Only for an id this computer has no profile for.
 */
export function missingProfileLine(profileId: string, names: Readonly<Record<string, string>> = {}): string {
  const ref = parseProfileRef(profileId);
  if (ref?.kind === 'shared') return `Uses the profile ${names[profileId] ?? (ref.hashed ? 'of another computer' : ref.sharedId)}, which isn’t matched on this computer`;
  if (ref?.kind === 'device') return 'Uses a profile of another computer that doesn’t sync';
  if (ref?.kind === 'old') return 'Uses a profile an older Seshboard chose on another computer, and it isn’t known which one';
  return 'Uses a profile that is no longer on this computer';
}
