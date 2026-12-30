import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentPages, type AgentPage } from './agentPages.ts';

function fakePage(id = 1) {
  const set: boolean[] = [];
  let gone = false;
  const listeners: Array<() => void> = [];
  const loads: Array<() => void> = [];
  const page: AgentPage = { id, isDestroyed: () => gone, setBackgroundThrottling: (allowed) => void set.push(allowed), on: (_event, listener) => loads.push(listener), once: (_event, listener) => listeners.push(listener) };
  return { page, set, load: () => loads.forEach((l) => l()), destroy: () => ((gone = true), listeners.splice(0).forEach((l) => l())) };
}

describe('AgentPages', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('runs a page at full speed from the agent’s call until a while after its last one', () => {
    const slept: number[] = [];
    const pages = new AgentPages(1_000, ({ id }) => slept.push(id));
    const { page, set } = fakePage();
    pages.keepAwake(page);
    expect(set).toEqual([false]);
    vi.advanceTimersByTime(900);
    pages.keepAwake(page);
    vi.advanceTimersByTime(900);
    // The second call counts from itself, and sets nothing twice.
    expect(set).toEqual([false]);
    expect(slept).toEqual([]);
    expect(pages.awake).toEqual([1]);
    vi.advanceTimersByTime(100);
    expect(set).toEqual([false, true]);
    expect(slept).toEqual([1]);
    expect(pages.awake).toEqual([]);
    pages.keepAwake(page);
    expect(set).toEqual([false, true, false]);
  });

  it('sets it again after a load, which can start a process with Chromium’s default, and only while awake', () => {
    const pages = new AgentPages(1_000);
    const { page, set, load } = fakePage();
    pages.keepAwake(page);
    load();
    expect(set).toEqual([false, false]);
    vi.advanceTimersByTime(1_000);
    load();
    expect(set).toEqual([false, false, true]);
    // Awake again: one listener still, so a load sets it once.
    pages.keepAwake(page);
    load();
    expect(set).toEqual([false, false, true, false, false]);
  });

  it('leaves a page that went away alone', () => {
    const pages = new AgentPages(1_000);
    const { page, set, destroy } = fakePage();
    pages.keepAwake(page);
    destroy();
    expect(pages.awake).toEqual([]);
    vi.advanceTimersByTime(5_000);
    expect(set).toEqual([false]);
  });
});
