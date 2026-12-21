import { describe, expect, it } from 'vitest';
import { isAtEnd, scrolledUp } from './followEnd.ts';

const at = (scrollTop: number, scrollHeight = 2_000) => ({ scrollTop, scrollHeight, clientHeight: 500 });

describe('following the end of a conversation', () => {
  it('is at the end within a line or two of it, and past it', () => {
    expect([1_500, 1_421, 1_520].map((top) => isAtEnd(at(top)))).toEqual([true, true, true]);
    expect(isAtEnd(at(1_420))).toBe(false);
  });

  it('keeps following when the content grew under it', () => {
    expect(scrolledUp(at(1_500, 2_400), 1_500)).toBe(false);
  });

  it('knows a scroll up before its event came', () => {
    expect(scrolledUp(at(300, 2_400), 1_500)).toBe(true);
  });

  it('is not fooled by content that shrank, which moves you up to the new end', () => {
    expect(scrolledUp(at(1_000, 1_500), 1_500)).toBe(false);
  });
});
