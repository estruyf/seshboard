import type { SimulatorHolder } from '@seshboard/protocol';

/*
 * One session per simulator at a time (docs/simulator.md): two agents tapping one simulator spoil each other's work.
 * A session holds a simulator from its first call on it until it ends, lets go, or leaves it alone for `idleMs`. A
 * person can always take it back in the panel (`release`). In memory only: an engine restart frees every simulator.
 */

export const LEASE_IDLE_MS = 30 * 60_000;

/**
 * The person took a simulator back in the panel: a hold of their own, which no session can take over. It ends after
 * `PERSON_IDLE_MS` without input in the panel, and each input there renews it.
 */
export const PERSON_HOLDER: SimulatorHolder = { sessionId: 'person', title: 'you, in the Simulator panel' };
export const PERSON_IDLE_MS = 5 * 60_000;
/**
 * Whether a host's new state ends its session's use of a simulator: it closed, or its process failed. Another provider's
 * host (Copilot, Codex) sets `error` after a failed turn and the session goes on, so its `error` does not.
 */
export const endsSimulatorUse = (state: string, providerSession: boolean): boolean => state === 'closed' || (state === 'error' && !providerSession);
export const isPerson = (holder: SimulatorHolder | null | undefined): boolean => holder?.sessionId === PERSON_HOLDER.sessionId;

interface Lease extends SimulatorHolder {
  usedAt: number;
  idleMs: number;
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
    if (this.now() - lease.usedAt >= lease.idleMs) {
      this.leases.delete(id);
      return null;
    }
    return { sessionId: lease.sessionId, title: lease.title };
  }

  /** Takes it for a session, or renews that session's lease. Refused while another session holds it. */
  take(id: string, holder: SimulatorHolder): TakeResult {
    const current = this.holder(id);
    if (current && current.sessionId !== holder.sessionId) return { ok: false, heldBy: current };
    this.leases.set(id, { ...holder, usedAt: this.now(), idleMs: this.idleMs });
    return { ok: true };
  }

  /** The person takes it, whoever holds it. */
  takeBack(id: string): void {
    this.leases.set(id, { ...PERSON_HOLDER, usedAt: this.now(), idleMs: PERSON_IDLE_MS });
  }

  /** Input in the panel: renews the person's hold, if it is theirs. */
  renewPerson(id: string): boolean {
    const lease = this.leases.get(id);
    if (!lease || !isPerson(this.holder(id))) return false;
    lease.usedAt = this.now();
    return true;
  }

  /** A session's id changed in place (a fork, a new `init`): what it held is now held by the new id. */
  rename(from: string, to: string): string[] {
    const moved: string[] = [];
    for (const [id, lease] of this.leases) {
      if (lease.sessionId === from) {
        this.leases.set(id, { ...lease, sessionId: to });
        moved.push(id);
      }
    }
    return moved;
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
