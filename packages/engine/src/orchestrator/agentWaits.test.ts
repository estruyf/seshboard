import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentWaits, MESSAGES_PER_HOUR, MESSAGES_WITHOUT_YOU, MessageLimits } from './agentWaits.ts';

afterEach(() => vi.useRealTimers());

describe('AgentWaits', () => {
  it('ends a wait at the turn end of the session waited for, and only that one', async () => {
    const waits = new AgentWaits();
    const a = waits.wait('a', 'b', 60_000);
    const c = waits.wait('c', 'd', 60_000);
    waits.ended('b', 'finished', null);
    expect(await a).toEqual({ end: 'finished', card: null });
    waits.ended('d', 'stopped', null);
    waits.ended('d', 'waiting', null);
    expect(await c).toEqual({ end: 'waiting', card: null });
  });

  it('follows a session that went on under another id (/clear), the one waited for and the one waiting', async () => {
    const waits = new AgentWaits();
    const a = waits.wait('a', 'b', 60_000);
    waits.moved('b', 'b2');
    waits.ended('b', 'finished', null);
    expect(waits.waitedOn('b2')).toBe(true);
    waits.ended('b2', 'finished', null);
    expect(await a).toEqual({ end: 'finished', card: null });
    const c = waits.wait('c', 'd', 60_000);
    waits.moved('c', 'c2');
    waits.ended('c2', 'stopped', null);
    expect(await c).toEqual({ end: 'cancelled', card: null });
  });

  it('stops a wait when the waiting session’s own turn ends, and at its timeout', async () => {
    vi.useFakeTimers();
    const waits = new AgentWaits();
    const stopped = waits.wait('a', 'b', 60_000);
    waits.ended('a', 'stopped', null);
    expect(await stopped).toEqual({ end: 'cancelled', card: null });
    const late = waits.wait('a', 'b', 1_000);
    vi.advanceTimersByTime(1_000);
    expect(await late).toEqual({ end: 'timeout', card: null });
  });

  it('sees a wait across computers by the session’s id, whatever the computer is called (#419)', () => {
    const waits = new AgentWaits();
    // Here R waits on L there, known here as c1; L's computer tells us L waits on R, without knowing c1.
    void waits.wait('r', 'remote:c1:l', 60_000);
    expect(waits.deadlock('remote:?:l', 'r')).toBe(true);
    const other = new AgentWaits();
    other.hold('remote:?:l', 'r', 60_000);
    expect(other.deadlock('r', 'remote:c1:l')).toBe(true);
    other.ended('r', 'finished', null);
    expect(other.deadlock('r', 'remote:c1:l')).toBe(false);
  });

  it('sees a wait that could never end, through every wait', () => {
    const waits = new AgentWaits();
    void waits.wait('a', 'b', 60_000);
    void waits.wait('b', 'c', 60_000);
    expect(waits.deadlock('b', 'a')).toBe(true);
    expect(waits.deadlock('c', 'a')).toBe(true);
    expect(waits.deadlock('a', 'c')).toBe(false);
    expect(waits.deadlock('d', 'a')).toBe(false);
  });
});

describe('MessageLimits', () => {
  it('stops a pair after so many messages without the user, until the user prompts either of them', () => {
    const limits = new MessageLimits();
    for (let i = 0; i < MESSAGES_WITHOUT_YOU; i++) limits.record('a', 'b');
    expect(limits.refusal('a', 'b', 'Fix')).toMatch(/without a prompt from the user/);
    expect(limits.refusal('a', 'c', 'Other')).toBeNull();
    limits.prompted('c');
    expect(limits.refusal('a', 'b', 'Fix')).not.toBeNull();
    limits.prompted('b');
    expect(limits.refusal('a', 'b', 'Fix')).toBeNull();
  });

  it('counts both ways of a pair together (#419: linked sessions)', () => {
    const limits = new MessageLimits();
    for (let i = 0; i < MESSAGES_WITHOUT_YOU / 2; i++) {
      limits.record('a', 'b');
      limits.record('b', 'a');
    }
    expect(limits.refusal('a', 'b', 'Fix')).not.toBeNull();
    expect(limits.refusal('b', 'a', 'Fix')).not.toBeNull();
  });

  it('keeps to so many an hour', () => {
    let now = 0;
    const limits = new MessageLimits(() => now);
    for (let i = 0; i < MESSAGES_PER_HOUR; i++) {
      limits.record('a', 'b');
      limits.prompted('a');
    }
    expect(limits.refusal('a', 'b', 'Fix')).toMatch(/in the last hour/);
    now = 60 * 60_000 + 1;
    expect(limits.refusal('a', 'b', 'Fix')).toBeNull();
  });
});
