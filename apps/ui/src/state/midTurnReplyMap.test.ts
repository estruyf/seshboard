import { describe, expect, it } from 'vitest';
import { NO_REPLIES, withReplies } from './midTurnReplyMap.ts';

const reply = (messageUuid: string, text: string | null = 'Still running.') => ({ messageUuid, text, at: 1 });

describe('answers while working, by message', () => {
  it('replaces a session’s list whole, so a dropped answer is gone, and keeps the other sessions’', () => {
    const both = withReplies(withReplies(NO_REPLIES, 's1', [reply('a'), reply('b', null)]), 's2', [reply('c')]);
    expect([...both.byMessage.keys()]).toEqual(['a', 'b', 'c']);
    const after = withReplies(both, 's1', [reply('b')]);
    expect([...after.byMessage.keys()].sort()).toEqual(['b', 'c']);
    expect(after.byMessage.get('b')?.text).toBe('Still running.');
    expect([...withReplies(after, 's1', []).byMessage.keys()]).toEqual(['c']);
  });

  it('is the same object when a session without answers has none', () => {
    expect(withReplies(NO_REPLIES, 's1', [])).toBe(NO_REPLIES);
  });
});
