import { describe, expect, it } from 'vitest';
import { endsSimulatorUse, PERSON_HOLDER, PERSON_IDLE_MS, SimulatorLeases } from './leases.ts';

describe('SimulatorLeases', () => {
  const a = { sessionId: 's-a', title: 'Fix login' };
  const b = { sessionId: 's-b', title: 'Dark mode' };

  it('lets one session hold a simulator, and refuses another', () => {
    const leases = new SimulatorLeases(() => 0);
    expect(leases.take('iphone', a)).toEqual({ ok: true });
    expect(leases.take('iphone', a)).toEqual({ ok: true });
    expect(leases.take('iphone', b)).toEqual({ ok: false, heldBy: a });
    expect(leases.take('pixel', b)).toEqual({ ok: true });
    expect(leases.holder('iphone')).toEqual(a);
  });

  it('lets go after the idle time, and each use renews it', () => {
    let now = 0;
    const leases = new SimulatorLeases(() => now, 1000);
    leases.take('iphone', a);
    now = 900;
    leases.take('iphone', a);
    now = 1800;
    expect(leases.holder('iphone')).toEqual(a);
    now = 1900;
    expect(leases.holder('iphone')).toBeNull();
    expect(leases.take('iphone', b)).toEqual({ ok: true });
  });

  it('frees a simulator, or everything a session held', () => {
    const leases = new SimulatorLeases(() => 0);
    leases.take('iphone', a);
    leases.take('pixel', a);
    leases.take('ipad', b);
    expect(leases.releaseSession('s-a').sort()).toEqual(['iphone', 'pixel']);
    expect(leases.holder('iphone')).toBeNull();
    expect(leases.release('ipad')).toBe(true);
    expect(leases.holder('ipad')).toBeNull();
  });

  it('gives the person a hold no session can take, that panel input renews and five idle minutes end', () => {
    let now = 0;
    const leases = new SimulatorLeases(() => now);
    leases.take('iphone', a);
    leases.takeBack('iphone');
    expect(leases.holder('iphone')).toEqual(PERSON_HOLDER);
    expect(leases.take('iphone', a)).toEqual({ ok: false, heldBy: PERSON_HOLDER });
    now = PERSON_IDLE_MS - 1;
    expect(leases.renewPerson('iphone')).toBe(true);
    now = 2 * PERSON_IDLE_MS - 2;
    expect(leases.holder('iphone')).toEqual(PERSON_HOLDER);
    now = 2 * PERSON_IDLE_MS;
    expect(leases.holder('iphone')).toBeNull();
    expect(leases.take('iphone', a)).toEqual({ ok: true });
    // Renewing is for the person's hold only.
    expect(leases.renewPerson('iphone')).toBe(false);
  });

  it('ends a session’s use when it closes or its process fails, not when a provider’s turn fails', () => {
    expect(endsSimulatorUse('closed', false)).toBe(true);
    expect(endsSimulatorUse('closed', true)).toBe(true);
    expect(endsSimulatorUse('error', false)).toBe(true);
    expect(endsSimulatorUse('error', true)).toBe(false);
    expect(endsSimulatorUse('idle', false)).toBe(false);
  });

  it('moves what a session held to its new id', () => {
    const leases = new SimulatorLeases(() => 0);
    leases.take('iphone', a);
    leases.take('pixel', b);
    expect(leases.rename('s-a', 's-a2')).toEqual(['iphone']);
    expect(leases.holder('iphone')).toEqual({ sessionId: 's-a2', title: 'Fix login' });
    expect(leases.take('iphone', { sessionId: 's-a2', title: 'Fix login' })).toEqual({ ok: true });
    expect(leases.holder('pixel')).toEqual(b);
  });
});
