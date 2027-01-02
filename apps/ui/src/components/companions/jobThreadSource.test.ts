import { describe, expect, it } from 'vitest';
import type { RemoteSession } from '@seshboard/protocol/client';
import { remoteReadRefusal, remoteSessionOf, threadSource } from './jobThreadSource.ts';

const mystic = (state: 'connected' | 'connecting' | 'offline' | 'unpaired') => [{ id: 'c-mystic', name: 'mystic', state }];
const JOB = 'remote:c-mystic:5b1f0c2e-0000-4000-8000-000000000001';

describe('where a job’s thread reads its session (#424, board 16)', () => {
  it('reads a job on this computer here', () => {
    expect(threadSource('5b1f0c2e-0000-4000-8000-000000000002', mystic('connected'))).toEqual({ kind: 'local', sessionId: '5b1f0c2e-0000-4000-8000-000000000002' });
  });

  it('reads a job on a connected paired computer there, by its own id', () => {
    expect(threadSource(JOB, mystic('connected'))).toEqual({ kind: 'remote', computerId: 'c-mystic', computerName: 'mystic', sessionId: '5b1f0c2e-0000-4000-8000-000000000001' });
  });

  it('says why in place of the conversation while that computer can’t be reached', () => {
    expect(threadSource(JOB, mystic('offline'))).toMatchObject({ kind: 'blocked', line: 'mystic is offline' });
    expect(threadSource(JOB, mystic('connecting'))).toMatchObject({ kind: 'blocked', line: 'Connecting to mystic…' });
    expect(threadSource(JOB, mystic('unpaired'))).toMatchObject({ kind: 'blocked', line: 'mystic is no longer paired with this computer · Settings › Remote' });
    expect(threadSource(JOB, [])).toMatchObject({ kind: 'blocked', computerName: null });
    expect(threadSource(JOB, undefined)).toMatchObject({ kind: 'blocked' });
  });

  it('says reading is off there when that computer refuses the session', () => {
    // What its Settings › Remote doesn't share with this computer is "No such session" there.
    expect(remoteReadRefusal('mystic', { code: 'NOT_FOUND', message: 'No such session' })).toBe('Reading this session on mystic is off · Settings › Remote on mystic');
    expect(remoteReadRefusal('mystic', { code: 'FORBIDDEN', message: 'Not allowed' })).toBe('Reading this session on mystic is off · Settings › Remote on mystic');
    expect(remoteReadRefusal('mystic', { code: 'UNAVAILABLE', message: 'Not connected to this computer' })).toBe('mystic is offline');
    expect(remoteReadRefusal('mystic', { code: 'TIMEOUT', message: 'transcript.get timed out' })).toBe('Couldn’t read this session on mystic: transcript.get timed out');
  });

  it('says why a session is not listed there, and does not call a deleted one off', () => {
    const missing = { code: 'NOT_FOUND', message: 'No such session' };
    expect(remoteReadRefusal('mystic', missing, { kind: 'asking' })).toBeNull();
    expect(remoteReadRefusal('mystic', missing, { kind: 'gone' })).toBe('This session is no longer on mystic. It was deleted there.');
    expect(remoteReadRefusal('mystic', missing, { kind: 'older', inDone: true })).toContain('is in Done on mystic. Update Seshboard there');
    expect(remoteReadRefusal('mystic', missing, { kind: 'hidden' })).toBe('Reading this session on mystic is off · Settings › Remote on mystic');
  });

  it('finds a remote job’s session in its computer’s list', () => {
    const session = { id: '5b1f0c2e-0000-4000-8000-000000000001', title: 'Companion settings' } as RemoteSession;
    const lists = new Map([['c-mystic', { sessions: [session] }]]);
    expect(remoteSessionOf(threadSource(JOB, mystic('connected')), lists)).toBe(session);
    // Kept while that computer is away: its last list still says what it was.
    expect(remoteSessionOf(threadSource(JOB, mystic('offline')), lists)).toBe(session);
    expect(remoteSessionOf(threadSource('local-id', mystic('connected')), lists)).toBeNull();
  });
});
