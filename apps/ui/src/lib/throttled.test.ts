import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { throttled } from './throttled.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('gives the first value at once and the last one later, and goes on after a cancel', () => {
  const got: number[] = [];
  const it = throttled<number>(50, (n) => got.push(n));
  for (const n of [1, 2, 3]) it.push(n);
  expect(got).toEqual([1]);
  vi.advanceTimersByTime(50);
  expect(got).toEqual([1, 3]);
  it.push(4);
  it.cancel();
  vi.advanceTimersByTime(100);
  expect(got).toEqual([1, 3]);
  it.push(5);
  expect(got).toEqual([1, 3, 5]);
});
