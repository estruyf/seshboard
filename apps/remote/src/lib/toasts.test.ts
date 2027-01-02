import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createToasts, topPlace } from './toasts.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const texts = (toasts: ReturnType<typeof createToasts<string>>) => toasts.shown().map((t) => t.text);

describe('where messages go', () => {
  it('goes to the sheet over the chat, and back once it closes', () => {
    const toasts = createToasts<string>();
    expect(toasts.place()).toBeNull();
    toasts.addPlace('chat', 'page');
    const close = toasts.addPlace('sheet', 'overlay');
    expect(toasts.place()).toBe('sheet');
    close();
    expect(toasts.place()).toBe('chat');
  });

  it('takes the sheet that opened last, and keeps it when a screen under it comes later', () => {
    expect(topPlace([{ el: 'changes', level: 'overlay' }, { el: 'commit', level: 'overlay' }, { el: 'chat', level: 'page' }])).toBe('commit');
  });
});

describe('how long they stay', () => {
  it('keeps one with Undo for six seconds, also when a sheet opens meanwhile', () => {
    const toasts = createToasts<string>();
    toasts.toast('Done', { action: { label: 'Undo', run: () => {} } });
    vi.advanceTimersByTime(3_000);
    toasts.addPlace('sheet', 'overlay');
    vi.advanceTimersByTime(2_900);
    expect(texts(toasts)).toEqual(['Done']);
    vi.advanceTimersByTime(200);
    expect(texts(toasts)).toEqual([]);
  });

  it('is away while a menu is open, and has the rest of its time after', () => {
    const toasts = createToasts<string>();
    const gone = vi.fn();
    toasts.toast('Done', { action: { label: 'Undo', run: () => {} }, onGone: gone });
    vi.advanceTimersByTime(2_000);
    const release = toasts.hold();
    toasts.toast('Copied');
    expect(texts(toasts)).toEqual([]);
    vi.advanceTimersByTime(60_000);
    expect(gone).not.toHaveBeenCalled();
    release();
    release();
    expect(texts(toasts)).toEqual(['Done', 'Copied']);
    vi.advanceTimersByTime(3_900);
    expect(texts(toasts)).toEqual(['Done', 'Copied']);
    vi.advanceTimersByTime(200);
    expect(gone).toHaveBeenCalledOnce();
  });

  it('says it went when its time is up or a fourth pushes it out, not after Undo', () => {
    const toasts = createToasts<string>();
    const gone = vi.fn();
    const undo = vi.fn();
    toasts.toast('one', { action: { label: 'Undo', run: undo }, onGone: gone });
    toasts.use(toasts.shown()[0]!);
    expect(undo).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(10_000);
    expect(gone).not.toHaveBeenCalled();
    toasts.toast('a', { onGone: gone });
    for (const text of ['b', 'c', 'd']) toasts.toast(text);
    expect(texts(toasts)).toEqual(['b', 'c', 'd']);
    expect(gone).toHaveBeenCalledOnce();
  });
});
