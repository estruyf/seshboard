import { describe, expect, it } from 'vitest';
import { markSeen } from './companionSeen.ts';

describe('what you have seen of a companion’s chat', () => {
  it('marks a part seen up to a time, never back', () => {
    const seen = markSeen({}, 'thread:m1', 10);
    expect(seen).toEqual({ 'thread:m1': 10 });
    expect(markSeen(seen, 'thread:m1', 5)).toBe(seen);
    expect(markSeen(seen, 'thread:m1', 12)).toEqual({ 'thread:m1': 12 });
  });
});
