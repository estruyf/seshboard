import { describe, expect, it } from 'vitest';
import { applies, incomingOf, joinedDevices } from './computerAccess.ts';

const computer = (over: Record<string, unknown> = {}) => ({ peer: null, state: 'connected' as const, features: ['agents.peer'], ...over });

describe('computer tiles (#419)', () => {
  it('joins a computer with the paired device it says it is', () => {
    const devices = new Set(['d1']);
    expect(incomingOf(computer({ peer: { deviceId: 'd1', in: 'read', out: 'message' } }), devices)).toEqual({ kind: 'joined', deviceId: 'd1' });
    expect(incomingOf(computer({ peer: { deviceId: null, in: 'read', out: null } }), devices)).toEqual({ kind: 'oneWay' });
    // That device was removed here since: it doesn't reach this computer any more.
    expect(incomingOf(computer({ peer: { deviceId: 'gone', in: 'read', out: 'read' } }), devices)).toEqual({ kind: 'oneWay' });
    expect(incomingOf(computer({ features: [] }), devices)).toEqual({ kind: 'older' });
    expect(incomingOf(computer({ state: 'offline', features: [] }), devices)).toEqual({ kind: 'unknown' });
    expect(joinedDevices([computer({ peer: { deviceId: 'd1', in: 'off', out: 'off' } }), computer()], devices)).toEqual(new Set(['d1']));
  });

  it('applies the lower of the two levels, and nothing while the other side is unknown', () => {
    expect(applies('message', 'read')).toBe('read');
    expect(applies('start', 'message')).toBe('start');
    expect(applies('message', null)).toBeNull();
  });
});
