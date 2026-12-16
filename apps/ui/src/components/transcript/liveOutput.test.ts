import { describe, expect, it } from 'vitest';
import { lastLines } from './liveOutput.ts';

describe('lastLines', () => {
  it('keeps the last lines, without the break at the end', () => {
    expect(lastLines('a\nb\nc\nd\n', 2)).toBe('c\nd');
    expect(lastLines('one', 4)).toBe('one');
    expect(lastLines('a\n\n', 3)).toBe('a');
    expect(lastLines('', 3)).toBe('');
  });
});
