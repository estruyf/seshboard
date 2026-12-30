import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HeldKeys } from './heldKeys.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('keeps what is typed right after a press until the window has its focus back, in order', () => {
  const held = new HeldKeys();
  const sent: string[] = [];
  const type = (page: number, key: string) => held.send(page, () => sent.push(key));
  type(1, 'a');
  held.hold(1);
  type(1, 'b');
  vi.advanceTimersByTime(40);
  // Another press doesn't start the wait again.
  held.hold(1);
  type(1, 'c');
  type(2, 'x');
  expect(sent).toEqual(['a', 'x']);
  vi.advanceTimersByTime(20);
  expect(sent).toEqual(['a', 'x', 'b', 'c']);
  type(1, 'd');
  expect(sent.at(-1)).toBe('d');
});
