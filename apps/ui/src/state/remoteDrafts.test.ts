import { afterEach, describe, expect, it, vi } from 'vitest';
import { draftAfterSend, loadRemoteDraft, moveRemoteDraft, parseRemoteDrafts, remoteNewDraftKey, remoteSessionDraftKey, saveRemoteDraft, withRemoteDraft } from './remoteDrafts.ts';

const fill = { prompt: { id: 'p1', name: 'Review', scope: { kind: 'global' as const } }, text: 'Review {{pr}}', values: {}, displays: {} };

describe('remote drafts', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('takes what you did not send along after /clear, never over what is typed under the new session', () => {
    const stored = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key) });
    const ref = (sessionId: string) => ({ computerId: 'mac', sessionId });
    const text = (sessionId: string) => loadRemoteDraft(remoteSessionDraftKey('mac', sessionId)).text;
    saveRemoteDraft(remoteSessionDraftKey('mac', 's1'), { text: 'then the tests' });
    moveRemoteDraft(ref('s1'), ref('s2'));
    expect([text('s1'), text('s2')]).toEqual(['', 'then the tests']);
    // A second window that hears of it finds nothing left to move.
    moveRemoteDraft(ref('s1'), ref('s2'));
    expect(text('s2')).toBe('then the tests');
    saveRemoteDraft(remoteSessionDraftKey('mac', 's3'), { text: 'typed here' });
    moveRemoteDraft(ref('s2'), ref('s3'));
    expect([text('s2'), text('s3')]).toEqual(['then the tests', 'typed here']);
  });

  it('keys a session and New session per computer', () => {
    expect(remoteSessionDraftKey('mystic', 's1')).toBe('mystic:session:s1');
    expect(remoteNewDraftKey('mystic')).toBe('mystic:new');
    expect(remoteSessionDraftKey('a', 's1')).not.toBe(remoteSessionDraftKey('b', 's1'));
  });

  it('keeps text and a saved prompt, and forgets an empty draft', () => {
    let drafts = withRemoteDraft({}, 'a', { text: 'hello' });
    drafts = withRemoteDraft(drafts, 'b', { text: '', fill });
    expect(drafts).toEqual({ a: { text: 'hello' }, b: { text: '', fill } });
    expect(withRemoteDraft(drafts, 'a', { text: '   ' })).toEqual({ b: { text: '', fill } });
  });

  it('reads back what it saved and skips anything else', () => {
    expect(parseRemoteDrafts(JSON.stringify({ a: { text: 'hi' }, b: { text: '', fill } }))).toEqual({ a: { text: 'hi' }, b: { text: '', fill } });
    expect(parseRemoteDrafts(JSON.stringify({ a: 'hi', b: { text: 3 }, c: null }))).toEqual({});
    expect(parseRemoteDrafts('not json')).toEqual({});
    expect(parseRemoteDrafts('[1]')).toEqual({});
    expect(parseRemoteDrafts(null)).toEqual({});
  });

  it('keeps what you typed or picked while the message was on its way', () => {
    expect(draftAfterSend({ text: 'Check the tests\nand the form' }, { text: 'Check the tests', fill: null })).toEqual({ text: 'and the form' });
    // Storage gives back a copy of the saved prompt that was sent.
    expect(draftAfterSend({ text: '', fill: structuredClone(fill) }, { text: '', fill })).toEqual({ text: '' });
    expect(draftAfterSend({ text: '', fill }, { text: '', fill: null })).toEqual({ text: '', fill });
    const filled = { ...fill, values: { pr: '12' } };
    expect(draftAfterSend({ text: '', fill: filled }, { text: '', fill })).toEqual({ text: '', fill: filled });
  });
});
