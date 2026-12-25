import { describe, expect, it } from 'vitest';
import { draftAfterSend, parseRemoteDrafts, remoteNewDraftKey, remoteSessionDraftKey, withRemoteDraft } from './remoteDrafts.ts';

const fill = { prompt: { id: 'p1', name: 'Review', scope: { kind: 'global' as const } }, text: 'Review {{pr}}', values: {}, displays: {} };

describe('remote drafts', () => {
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
