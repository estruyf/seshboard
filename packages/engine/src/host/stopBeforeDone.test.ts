import { describe, expect, it } from 'vitest';
import type { SessionHostInfo } from '@seshboard/protocol';
import { stopBeforeDone } from './stopBeforeDone.ts';

/** A host manager with one session: in a turn or not, and idle once `idleAfter` list reads have passed. */
function fakeHosts(inTurn: boolean, idleAfter: number) {
  const calls: string[] = [];
  let reads = 0;
  return {
    calls,
    hosts: {
      inTurn: () => inTurn,
      interrupt: async (sessionId: string, upNext?: string, background?: string) => void calls.push(`interrupt ${sessionId} ${upNext} ${background}`),
      list: () => ({ hosts: [{ sessionId: 's1', state: reads++ < idleAfter ? 'running' : 'idle' } as SessionHostInfo], permissions: [] }),
    },
  };
}

describe('stopBeforeDone', () => {
  it('leaves a session with no turn alone', async () => {
    const { hosts, calls } = fakeHosts(false, 0);
    expect(await stopBeforeDone('s1', hosts, () => calls.push('catch-up'))).toBe(false);
    expect(calls).toEqual([]);
  });

  it('stops a host that is busy outside a turn, without ending a catch-up', async () => {
    const { hosts, calls } = fakeHosts(false, 2);
    expect(await stopBeforeDone('s1', hosts, () => calls.push('catch-up'))).toBe(true);
    expect(calls).toEqual(['interrupt s1 hold stop']);
  });

  it('stops the turn with its tasks and waits until it no longer works', async () => {
    const { hosts, calls } = fakeHosts(true, 3);
    expect(await stopBeforeDone('s1', hosts, () => calls.push('catch-up'))).toBe(true);
    expect(calls).toEqual(['catch-up', 'interrupt s1 hold stop']);
    expect(hosts.list().hosts[0]!.state).toBe('idle');
  });

  it('gives up waiting after the timeout', async () => {
    const { hosts } = fakeHosts(true, Number.POSITIVE_INFINITY);
    const started = Date.now();
    expect(await stopBeforeDone('s1', hosts, () => {}, 120)).toBe(true);
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
