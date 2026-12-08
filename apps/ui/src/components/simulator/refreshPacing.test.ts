import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRefresher } from './refreshPacing.ts';

describe('createRefresher', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** A capture that takes `ms` and counts how many run at once. */
  const capturer = (ms = 100) => {
    const state = { runs: 0, running: 0, mostAtOnce: 0, starts: [] as number[] };
    const capture = vi.fn(async () => {
      state.runs++;
      state.starts.push(Date.now());
      state.running++;
      state.mostAtOnce = Math.max(state.mostAtOnce, state.running);
      await new Promise((resolve) => setTimeout(resolve, ms));
      state.running--;
    });
    return { state, capture };
  };

  it('asks nothing until the panel is seen, and again about once a second after', async () => {
    const { state, capture } = capturer(50);
    const refresher = createRefresher(capture);
    await vi.advanceTimersByTimeAsync(5000);
    expect(state.runs).toBe(0);
    refresher.setActive(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.runs).toBe(1);
    await vi.advanceTimersByTimeAsync(2000);
    // At 0, 1s and 2s.
    expect(state.runs).toBe(3);
    refresher.dispose();
  });

  it('stops asking when hidden and asks at once when seen again', async () => {
    const { state, capture } = capturer(10);
    const refresher = createRefresher(capture);
    refresher.setActive(true);
    await vi.advanceTimersByTimeAsync(1500);
    expect(state.runs).toBe(2);
    refresher.setActive(false);
    refresher.request();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(state.runs).toBe(2);
    refresher.setActive(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.runs).toBe(3);
    refresher.dispose();
  });

  it('never runs two asks at once, however many requests come', async () => {
    const { state, capture } = capturer(400);
    const refresher = createRefresher(capture);
    refresher.setActive(true);
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 20; i++) {
      refresher.request();
      await vi.advanceTimersByTimeAsync(30);
    }
    await vi.advanceTimersByTimeAsync(5000);
    expect(state.mostAtOnce).toBe(1);
    refresher.dispose();
  });

  it('answers a request soon, and once more a little later for the animation', async () => {
    const { state, capture } = capturer(20);
    const refresher = createRefresher(capture);
    refresher.setActive(true);
    await vi.advanceTimersByTimeAsync(300);
    expect(state.runs).toBe(1);
    refresher.request();
    await vi.advanceTimersByTimeAsync(0);
    // The first ask began 300ms ago, so it is over the least gap: now.
    expect(state.runs).toBe(2);
    // The trailing ask comes before the next regular one at 1.3s.
    await vi.advanceTimersByTimeAsync(500);
    expect(state.runs).toBe(3);
    refresher.dispose();
  });

  it('keeps the least gap between two asks', async () => {
    const { state, capture } = capturer(10);
    const refresher = createRefresher(capture, { minGapMs: 200 });
    refresher.setActive(true);
    await vi.advanceTimersByTimeAsync(0);
    refresher.request();
    await vi.advanceTimersByTimeAsync(100);
    expect(state.runs).toBe(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(state.runs).toBe(2);
    expect(state.starts[1]! - state.starts[0]!).toBeGreaterThanOrEqual(200);
    refresher.dispose();
  });

  it('runs once more after one that was in flight when requests came', async () => {
    const { state, capture } = capturer(500);
    const refresher = createRefresher(capture, { trailMs: 10_000 });
    refresher.setActive(true);
    await vi.advanceTimersByTimeAsync(100);
    refresher.request();
    refresher.request();
    await vi.advanceTimersByTimeAsync(0);
    expect(state.runs).toBe(1);
    await vi.advanceTimersByTimeAsync(500);
    // One more for all the requests, after the gap.
    await vi.advanceTimersByTimeAsync(150);
    expect(state.runs).toBe(2);
    refresher.dispose();
  });

  it('goes on after an ask that failed', async () => {
    let runs = 0;
    const refresher = createRefresher(async () => {
      runs++;
      throw new Error('no screen');
    });
    refresher.setActive(true);
    await vi.advanceTimersByTimeAsync(2500);
    expect(runs).toBe(3);
    refresher.dispose();
  });

  it('stops for good when disposed', async () => {
    const { state, capture } = capturer(10);
    const refresher = createRefresher(capture);
    refresher.setActive(true);
    await vi.advanceTimersByTimeAsync(0);
    refresher.dispose();
    refresher.setActive(true);
    refresher.request();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(state.runs).toBe(1);
  });
});
