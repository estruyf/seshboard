import { describe, expect, it } from 'vitest';
import { browserOwnerOf, isRemoteRowId, parseRemoteRowId, remoteMoved, remoteRowId, sameRemote, selectionOf } from './remoteSelection.ts';

describe('the selection', () => {
  it('keeps a remote session as its computer and id', () => {
    const id = remoteRowId({ computerId: 'c-1', sessionId: 's-1' });
    expect(isRemoteRowId(id)).toBe(true);
    expect(parseRemoteRowId(id)).toEqual({ computerId: 'c-1', sessionId: 's-1' });
    expect(selectionOf(id)).toEqual({ kind: 'remote', computerId: 'c-1', sessionId: 's-1' });
  });

  it('never reads a local id as a remote one', () => {
    const local = '6c1d7f0e-2b9a-4f3e-9d61-0a2b3c4d5e6f';
    expect(isRemoteRowId(local)).toBe(false);
    expect(parseRemoteRowId(local)).toBeNull();
    expect(selectionOf(local)).toEqual({ kind: 'local', sessionId: local });
  });

  it('takes the session after the last colon, and refuses a malformed key', () => {
    expect(parseRemoteRowId('remote:a:b:s')).toEqual({ computerId: 'a:b', sessionId: 's' });
    expect(parseRemoteRowId('remote:only')).toBeNull();
    expect(parseRemoteRowId('remote::s')).toBeNull();
    expect(parseRemoteRowId('remote:c:')).toBeNull();
  });

  it('compares remote sessions by computer and id', () => {
    expect(sameRemote({ computerId: 'c', sessionId: 's' }, { computerId: 'c', sessionId: 's' })).toBe(true);
    expect(sameRemote({ computerId: 'c', sessionId: 's' }, { computerId: 'd', sessionId: 's' })).toBe(false);
    expect(sameRemote(null, { computerId: 'c', sessionId: 's' })).toBe(false);
  });
});

describe('a session there that went on under another id', () => {
  it('is passed on as its row ids, and no other event is', () => {
    const moved: string[] = [];
    const note = (from: string, to: string) => void moved.push(`${from} > ${to}`);
    remoteMoved({ computerId: 'mac', name: 'sessions.changed', payload: { sessions: [], prompts: [] } }, note);
    remoteMoved({ computerId: 'mac', name: 'session.idChanged', payload: { from: 'a', to: 'b' } }, note);
    remoteMoved({ computerId: 'mac', name: 'session.idChanged', payload: { from: 'a', to: '' } }, note);
    expect(moved).toEqual(['remote:mac:a > remote:mac:b']);
  });
});

describe('whose browser', () => {
  it('is the session here, or the remote session by its row id', () => {
    expect(browserOwnerOf('a0000000-0000-4000-8000-000000000001')).toBe('a0000000-0000-4000-8000-000000000001');
    expect(browserOwnerOf('remote:mac:a0000000-0000-4000-8000-000000000005')).toBe('remote:mac:a0000000-0000-4000-8000-000000000005');
  });

  it('is nobody for a run row, here or there, and for no pane', () => {
    expect(browserOwnerOf('run-123')).toBeNull();
    expect(browserOwnerOf('remote:mac:run-123')).toBeNull();
    expect(browserOwnerOf(null)).toBeNull();
  });
});
