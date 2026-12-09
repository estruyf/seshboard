import { isCompanionAppearance, isCompanionBody, isCompanionColor, type CompanionAppearance, type CompanionBody, type CompanionColor } from './companionFaces.ts';
import { RAIL_PIN_LIMIT } from './companions.ts';

/*
 * Another computer's companions pinned to this computer's nav rail (#424). The pins are a preference of this device
 * (`navRailRemoteCompanions`), keyed by the computer and the companion (`computerId:companionId`), so two computers'
 * companions never collide. Each pin keeps the companion's name and look, so its face draws while that computer is
 * offline, after a restart too. Pure, with tests.
 */

/** A companion on another computer, pinned to the rail. */
export interface RemoteRailPin {
  computerId: string;
  /** The companion's id on that computer. */
  id: string;
  /** The last name and look it had, for its face while the computer is offline. */
  name: string;
  computerName: string;
  appearance: CompanionAppearance;
  body: CompanionBody;
  color: CompanionColor;
}

/** Computer and companion ids: the same characters as a local companion's place on the rail. */
const ID = /^[A-Za-z0-9-]{1,64}$/;

/** A remote pin's key: the computer's id and the companion's, unique across computers. */
export const remotePinKey = (pin: Pick<RemoteRailPin, 'computerId' | 'id'>): string => `${pin.computerId}:${pin.id}`;

/** A remote pin's place on the rail (`@computerId:companionId`); a local companion's is `@id`. */
export const remotePinSlot = (pin: Pick<RemoteRailPin, 'computerId' | 'id'>): `@${string}` => `@${remotePinKey(pin)}`;

/** Whether a key (a pin, the rail's room dialog) names another computer's companion rather than one of this computer's. */
export const isRemotePinKey = (key: string): boolean => key.includes(':');

/** The remote pins as main keeps them: well-formed, each key once, at most `RAIL_PIN_LIMIT`. */
export function sanitizeRemoteRailPins(raw: unknown): RemoteRailPin[] {
  if (!Array.isArray(raw)) return [];
  const out: RemoteRailPin[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    if (typeof p.computerId !== 'string' || !ID.test(p.computerId) || typeof p.id !== 'string' || !ID.test(p.id)) continue;
    if (typeof p.name !== 'string' || !p.name || p.name.length > 100) continue;
    if (out.some((o) => o.computerId === p.computerId && o.id === p.id)) continue;
    out.push({
      computerId: p.computerId,
      id: p.id,
      name: p.name,
      computerName: typeof p.computerName === 'string' && p.computerName.length <= 200 ? p.computerName : '',
      appearance: isCompanionAppearance(p.appearance) ? p.appearance : 'initial',
      body: isCompanionBody(p.body) ? p.body : 'blob',
      color: isCompanionColor(p.color) ? p.color : 'violet',
    });
  }
  return out.slice(0, RAIL_PIN_LIMIT);
}

/**
 * Every pin on the rail as one list of keys, for the limit of three and the room dialog: this computer's companions
 * (their ids, in pin order), then the remote ones (`computerId:companionId`).
 */
export const railPinKeys = (local: readonly string[], remote: readonly RemoteRailPin[]): string[] => [...local, ...remote.map(remotePinKey)];

/** A pin list's keys split back into this computer's ids and the remote keys. */
export function splitPinKeys(keys: readonly string[]): { local: string[]; remote: string[] } {
  return { local: keys.filter((k) => !isRemotePinKey(k)), remote: keys.filter(isRemotePinKey) };
}

/**
 * The remote pins after a change of the combined list (`keys`, from `pinToRail` or `unpinFromRail`): the ones still
 * in it, in its order, and `added` (the companion just pinned) where its key is.
 */
export function remotePinsFor(keys: readonly string[], current: readonly RemoteRailPin[], added?: RemoteRailPin): RemoteRailPin[] {
  const all = added ? [...current.filter((p) => remotePinKey(p) !== remotePinKey(added)), added] : [...current];
  return splitPinKeys(keys).remote.flatMap((key) => all.filter((p) => remotePinKey(p) === key));
}

/** What the rail knows of a paired computer: whether it is connected, and its companions once its list came. */
export interface RemotePinComputer {
  id: string;
  name: string;
  connected: boolean;
  /** Its companions' ids, names and looks; undefined until its list arrives (or from a computer before companions). */
  companions?: readonly { id: string; name: string; appearance?: CompanionAppearance; body?: CompanionBody; color?: CompanionColor }[];
}

/**
 * The pins with what the computers say now: a pin whose companion was removed on its computer (connected, list in) or
 * whose computer is no longer paired goes; a renamed or restyled companion's name and look follow. `computers`
 * undefined (the status hasn't come yet) changes nothing. Gives `pins` itself when nothing changed, so a caller
 * saves only a real change.
 */
export function reconcileRemotePins(pins: readonly RemoteRailPin[], computers: readonly RemotePinComputer[] | undefined): readonly RemoteRailPin[] {
  if (!computers) return pins;
  let changed = false;
  const next = pins.flatMap((pin) => {
    const computer = computers.find((c) => c.id === pin.computerId);
    if (!computer) {
      changed = true;
      return [];
    }
    // Offline, or its list not in yet: keep the pin as it was.
    if (!computer.connected || !computer.companions) return [pin];
    const companion = computer.companions.find((c) => c.id === pin.id);
    if (!companion) {
      changed = true;
      return [];
    }
    const fresh: RemoteRailPin = { ...pin, name: companion.name, computerName: computer.name, appearance: companion.appearance ?? pin.appearance, body: companion.body ?? pin.body, color: companion.color ?? pin.color };
    if (fresh.name !== pin.name || fresh.computerName !== pin.computerName || fresh.appearance !== pin.appearance || fresh.body !== pin.body || fresh.color !== pin.color) changed = true;
    return [fresh];
  });
  return changed ? next : pins;
}
