import { describe, expect, it } from 'vitest';
import { SimulatorLeases } from './leases.ts';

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
});
