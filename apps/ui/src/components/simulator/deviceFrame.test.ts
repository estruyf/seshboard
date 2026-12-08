import { describe, expect, it } from 'vitest';
import { frameLayout, turnedSize, turnsAfter, uprightPoint, type FrameChrome } from './deviceFrame.ts';

// An upright phone: a 400 x 800 bezel with a 340 x 740 screen, 30 from the left and 20 from the top.
const chrome: FrameChrome = { width: 400, height: 800, screen: { x: 30, y: 20, width: 340, height: 740, radius: 40 } };

describe('turnsAfter', () => {
  it('counts clockwise quarters, from 0 when unknown', () => {
    expect(turnsAfter(undefined, 'right')).toBe(1);
    expect(turnsAfter(undefined, 'left')).toBe(3);
    expect(turnsAfter(1, 'left')).toBe(0);
    expect(turnsAfter(3, 'right')).toBe(0);
    expect(turnsAfter(2, 'right')).toBe(3);
  });
});

describe('turnedSize', () => {
  it('swaps the sides on a quarter turn and keeps them on a half', () => {
    expect(turnedSize({ width: 2, height: 5 }, 1)).toEqual({ width: 5, height: 2 });
    expect(turnedSize({ width: 2, height: 5 }, 2)).toEqual({ width: 2, height: 5 });
    expect(turnedSize({ width: 2, height: 5 }, 3)).toEqual({ width: 5, height: 2 });
  });
});

describe('uprightPoint', () => {
  // The upright screen's top-left corner, shown after each turn clockwise.
  it('takes each corner of the turned screen back to the upright top-left', () => {
    expect(uprightPoint({ x: 0, y: 0 }, 0)).toEqual({ x: 0, y: 0 });
    expect(uprightPoint({ x: 1, y: 0 }, 1)).toEqual({ x: 0, y: 0 });
    expect(uprightPoint({ x: 1, y: 1 }, 2)).toEqual({ x: 0, y: 0 });
    expect(uprightPoint({ x: 0, y: 1 }, 3)).toEqual({ x: 0, y: 0 });
  });

  it('keeps the middle in the middle and undoes a full turn', () => {
    expect(uprightPoint({ x: 0.5, y: 0.5 }, 1)).toEqual({ x: 0.5, y: 0.5 });
    const p = { x: 0.2, y: 0.7 };
    const back = uprightPoint(uprightPoint(uprightPoint(uprightPoint(p, 1), 1), 1), 1);
    expect(back.x).toBeCloseTo(p.x);
    expect(back.y).toBeCloseTo(p.y);
  });
});

describe('frameLayout', () => {
  it('has nothing to draw without room or a size', () => {
    expect(frameLayout({ width: 0, height: 100 }, chrome)).toBeNull();
    expect(frameLayout({ width: 100, height: 100 }, { ...chrome, width: 0 })).toBeNull();
  });

  it('fits the bezel to the height and centres it sideways', () => {
    expect(frameLayout({ width: 1000, height: 400 }, chrome)).toEqual({
      bezel: { x: 400, y: 0, width: 200, height: 400 },
      screen: { x: 415, y: 10, width: 170, height: 370, radius: 20 },
    });
  });

  it('fits the bezel to the width and centres it down', () => {
    expect(frameLayout({ width: 200, height: 1000 }, chrome)).toEqual({
      bezel: { x: 0, y: 300, width: 200, height: 400 },
      screen: { x: 15, y: 310, width: 170, height: 370, radius: 20 },
    });
  });
});
