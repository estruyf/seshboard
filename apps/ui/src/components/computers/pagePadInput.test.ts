import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentPageAct } from '@seshboard/protocol/client';
import { PadPointer, placeIn, takeTyped } from './pagePadInput.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const setup = () => {
  const acts: AgentPageAct[] = [];
  return { acts, pointer: new PadPointer((act) => acts.push(act)), said: () => acts.splice(0).map((a) => ('mouse' in a ? `${a.mouse} ${a.x}` : 'scroll' in a ? `scroll ${a.scroll.y} at ${a.x}` : '')) };
};
const at = (x: number) => ({ x, y: 0.5 });

describe('PadPointer', () => {
  it('sends what was scrolled before the press, never after it', () => {
    const { pointer, said } = setup();
    pointer.wheel({ deltaX: 0, deltaY: 10 }, at(0.1));
    pointer.wheel({ deltaX: 0, deltaY: 20 }, at(0.2));
    pointer.wheel({ deltaX: 0, deltaY: 30 }, at(0.2));
    pointer.press(at(0.2), 1);
    pointer.release(at(0.2), 1);
    expect(said()).toEqual(['scroll 10 at 0.1', 'scroll 50 at 0.2', 'down 0.2', 'drag 0.2', 'up 0.2']);
    vi.advanceTimersByTime(200);
    expect(said()).toEqual([]);
  });

  it('sends what is still to scroll when a key or text comes, once', () => {
    const { pointer, said } = setup();
    pointer.wheel({ deltaX: 0, deltaY: 10 }, at(0.1));
    pointer.wheel({ deltaX: 0, deltaY: 20 }, at(0.1));
    pointer.flush();
    expect(said()).toEqual(['scroll 10 at 0.1', 'scroll 20 at 0.1']);
    pointer.flush();
    vi.advanceTimersByTime(200);
    expect(said()).toEqual([]);
  });

  it('drags while the button is down, and lets go once, at the last place', () => {
    const { pointer, said } = setup();
    pointer.move(at(0.1));
    pointer.move(at(0.15));
    pointer.press(at(0.2), 5);
    pointer.move(at(0.3));
    pointer.move(at(0.4));
    vi.advanceTimersByTime(50);
    expect(said()).toEqual(['move 0.1', 'down 0.2', 'drag 0.4']);
    pointer.move(at(0.5));
    pointer.release(at(1), 1);
    pointer.release(at(1), 1);
    vi.advanceTimersByTime(200);
    // The last place counts, not one that still waited.
    expect(said()).toEqual(['drag 1', 'up 1']);
  });

  it('has nothing left to say once it stops', () => {
    const { pointer, said } = setup();
    pointer.move(at(0.1));
    pointer.move(at(0.2));
    pointer.wheel({ deltaX: 0, deltaY: 1 }, at(0.2));
    pointer.wheel({ deltaX: 0, deltaY: 1 }, at(0.2));
    said();
    pointer.stop();
    vi.advanceTimersByTime(200);
    expect(said()).toEqual([]);
  });
});

it('a place outside the picture is its nearest edge', () => {
  const box = { left: 100, top: 50, width: 200, height: 100 };
  expect(placeIn(box, { clientX: 200, clientY: 75 })).toEqual({ x: 0.5, y: 0.25 });
  expect(placeIn(box, { clientX: 900, clientY: -20 })).toEqual({ x: 1, y: 0 });
});

it('types what an input method made once it is done, and a long paste in parts', () => {
  const area = { value: 'に' };
  expect(takeTyped(area, { isComposing: true })).toEqual([]);
  expect(area.value).toBe('に');
  area.value = '日本';
  expect(takeTyped(area, {})).toEqual([{ text: '日本' }]);
  // The input that follows the end of composing finds it empty.
  expect(takeTyped(area, {})).toEqual([]);
  area.value = 'x'.repeat(250_000);
  expect(takeTyped(area, {}).map((a) => ('text' in a ? a.text.length : 0))).toEqual([100_000, 100_000, 50_000]);
});

it('types nothing of what undo and redo bring back', () => {
  const area = { value: 'hunter2' };
  expect(takeTyped(area, { inputType: 'historyRedo' })).toEqual([]);
  expect(area.value).toBe('');
  area.value = 'x';
  expect(takeTyped(area, { inputType: 'insertText' })).toEqual([{ text: 'x' }]);
});
