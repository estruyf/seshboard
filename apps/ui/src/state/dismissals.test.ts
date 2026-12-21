import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dismissLater, UNDO_MS, undoDismissal, useDismissals } from './dismissals.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('resolving something that waits on you', () => {
  it('leaves the list at once and is sent only after the time to undo it', async () => {
    const send = vi.fn(async () => {});
    dismissLater('question:1', 'Keep it?', send);
    expect(useDismissals.getState().pending.has('question:1')).toBe(true);
    await vi.advanceTimersByTimeAsync(UNDO_MS - 1);
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledOnce();
    expect(useDismissals.getState().pending.size).toBe(0);
    expect(undoDismissal()).toBe(false);
  });

  it('⌘Z takes the last one back, and nobody hears of it', async () => {
    const first = vi.fn(async () => {});
    const second = vi.fn(async () => {});
    dismissLater('a', 'First', first);
    dismissLater('b', 'Second', second);
    expect(undoDismissal()).toBe(true);
    expect([...useDismissals.getState().pending]).toEqual(['a']);
    await vi.advanceTimersByTimeAsync(UNDO_MS);
    expect(first).toHaveBeenCalledOnce();
    expect(second).not.toHaveBeenCalled();
  });
});
