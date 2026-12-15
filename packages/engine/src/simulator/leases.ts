import type { SimulatorHolder } from '@seshboard/protocol';

/*
 * One session per simulator at a time (docs/simulator.md): two agents tapping one simulator spoil each other's work.
 * A session holds a simulator from its first call on it until it ends, lets go, or leaves it alone for `idleMs`. A
 * person can always take it back in the panel (`release`). In memory only: an engine restart frees every simulator.
 */

export const LEASE_IDLE_MS = 30 * 60_000;

interface Lease extends SimulatorHolder {
  usedAt: number;
}

export type TakeResult = { ok: true } | { ok: false; heldBy: SimulatorHolder };

export class SimulatorLeases {
  private readonly leases = new Map<string, Lease>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly idleMs = LEASE_IDLE_MS,
  ) {}

  /** Who holds it, after letting go of an idle lease. */
  holder(id: string): SimulatorHolder | null {
    const lease = this.leases.get(id);
    if (!lease) return null;
    if (this.now() - lease.usedAt >= this.idleMs) {
      this.leases.delete(id);
      return null;
    }
    return { sessionId: lease.sessionId, title: lease.title };
  }

  /** Takes it for a session, or renews that session's lease. Refused while another session holds it. */
  take(id: string, holder: SimulatorHolder): TakeResult {
    const current = this.holder(id);
    if (current && current.sessionId !== holder.sessionId) return { ok: false, heldBy: current };
    this.leases.set(id, { ...holder, usedAt: this.now() });
    return { ok: true };
  }

  /** Lets go of one simulator, whoever holds it. */
  release(id: string): boolean {
    return this.leases.delete(id);
  }

  /** Lets go of everything a session holds (it ended); the simulators it held. */
  releaseSession(sessionId: string): string[] {
    const freed: string[] = [];
    for (const [id, lease] of this.leases) {
      if (lease.sessionId === sessionId) {
        this.leases.delete(id);
        freed.push(id);
      }
    }
    return freed;
  }
}
