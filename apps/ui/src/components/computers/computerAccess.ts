import { lowerLevel, REMOTE_FEATURE_AGENTS_PEER, type AgentLevel, type Computer } from '@seshboard/protocol/client';

/**
 * Agents both ways on one tile per computer (#419 follow-up): what agents there may do here, by which of this
 * computer's paired devices it is. Pure, so the tile's states are tested without the page.
 */
export type Incoming =
  /** It reaches this computer as that paired device: its access here sits on its tile. */
  | { kind: 'joined'; deviceId: string }
  /** It said, and it doesn't reach this computer (or that device was removed). */
  | { kind: 'oneWay' }
  /** An older Seshboard there can't say which device it is: its access stays under Paired devices. */
  | { kind: 'older' }
  /** Not said yet: it hasn't connected since this app started. */
  | { kind: 'unknown' };

export function incomingOf(computer: Pick<Computer, 'peer' | 'state' | 'features'>, deviceIds: ReadonlySet<string>): Incoming {
  const deviceId = computer.peer?.deviceId ?? null;
  if (deviceId && deviceIds.has(deviceId)) return { kind: 'joined', deviceId };
  if (computer.peer) return { kind: 'oneWay' };
  if (computer.state === 'connected' && !computer.features.includes(REMOTE_FEATURE_AGENTS_PEER)) return { kind: 'older' };
  return { kind: 'unknown' };
}

/** The paired devices that show on a computer's tile, so Paired devices leaves them out. */
export function joinedDevices(computers: ReadonlyArray<Pick<Computer, 'peer' | 'state' | 'features'>>, deviceIds: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const computer of computers) {
    const incoming = incomingOf(computer, deviceIds);
    if (incoming.kind === 'joined') out.add(incoming.deviceId);
  }
  return out;
}

/** What applies one way: the lower of this computer's level and the other's; null while the other side's is unknown. */
export const applies = (mine: AgentLevel, theirs: AgentLevel | null | undefined): AgentLevel | null => (theirs == null ? null : lowerLevel(mine, theirs));
