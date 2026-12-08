import { describe, expect, it } from 'vitest';
import { frameLayout, orientationOf, turnsAfter, type FrameChrome } from './deviceFrame.ts';

// An upright phone: a 400 x 800 bezel with a 340 x 740 screen, 30 from the left and 20 from the top.
const chrome: FrameChrome = { width: 400, height: 800, screen: { x: 30, y: 20, width: 340, height: 740, radius: 40 } };

describe('turnsAfter', () => {
  it('counts clockwise quarters, from unknown too', () => {
    expect(turnsAfter(undefined, 'right')).toBe(1);
    expect(turnsAfter(undefined, 'left')).toBe(3);
    expect(turnsAfter(1, 'left')).toBe(0);
    expect(turnsAfter(3, 'left')).toBe(2);
    expect(turnsAfter(3, 'right')).toBe(0);
    expect(turnsAfter(2, 'right')).toBe(3);
  });

  it('starts an unknown device that is on its side as turned left, as the frame draws it', () => {
    expect(turnsAfter(undefined, 'right', true)).toBe(0);
    expect(turnsAfter(undefined, 'left', true)).toBe(2);
    // Known turns ignore the picture.
    expect(turnsAfter(1, 'right', true)).toBe(2);
  });
});

describe('orientationOf', () => {
  it('is upright for a tall picture, no picture or a square one', () => {
    expect(orientationOf({ width: 390, height: 844 }, 1)).toBe('portrait');
    expect(orientationOf({ width: 500, height: 500 }, 3)).toBe('portrait');
    expect(orientationOf(null, 3)).toBe('portrait');
    expect(orientationOf(undefined, undefined)).toBe('portrait');
  });
  it('is on its side for a wide picture, the way it was last turned', () => {
    expect(orientationOf({ width: 844, height: 390 }, 1)).toBe('right');
    expect(orientationOf({ width: 844, height: 390 }, 3)).toBe('left');
  });
  it('draws a wide picture turned left when the turn is not known', () => {
    expect(orientationOf({ width: 844, height: 390 }, undefined)).toBe('left');
    expect(orientationOf({ width: 844, height: 390 }, 0)).toBe('left');
    expect(orientationOf({ width: 844, height: 390 }, 2)).toBe('left');
  });
});

describe('frameLayout', () => {
  it('has nothing to draw without room or a size', () => {
    expect(frameLayout({ width: 0, height: 500 }, chrome, 'portrait')).toBeNull();
    expect(frameLayout({ width: 300, height: 0 }, chrome, 'left')).toBeNull();
    expect(frameLayout({ width: 300, height: 500 }, { ...chrome, width: 0 }, 'portrait')).toBeNull();
  });

  it('fits an upright bezel to the height and centres it sideways', () => {
    const layout = frameLayout({ width: 600, height: 400 }, chrome, 'portrait')!;
    // scale 0.5: the bezel is 200 x 400, in the middle of 600 wide.
    expect(layout.rotation).toBe(0);
    expect(layout.bounds).toEqual({ x: 200, y: 0, width: 200, height: 400 });
    expect(layout.bezel).toEqual(layout.bounds);
    expect(layout.screen).toEqual({ x: 215, y: 10, width: 170, height: 370, radius: 20 });
  });

  it('fits an upright bezel to the width and centres it down', () => {
    const layout = frameLayout({ width: 200, height: 600 }, chrome, 'portrait')!;
    // scale 0.5 again: 200 x 400 bezel, 100 from the top.
    expect(layout.bounds).toEqual({ x: 0, y: 100, width: 200, height: 400 });
    expect(layout.screen).toEqual({ x: 15, y: 110, width: 170, height: 370, radius: 20 });
  });

  it('keeps the screen inside the bezel and its shape at any size', () => {
    for (const size of [{ width: 137, height: 911 }, { width: 903, height: 211 }, { width: 50, height: 50 }]) {
      for (const orientation of ['portrait', 'left', 'right'] as const) {
        const { bounds, screen } = frameLayout(size, chrome, orientation)!;
        expect(screen.x).toBeGreaterThanOrEqual(bounds.x - 1e-9);
        expect(screen.y).toBeGreaterThanOrEqual(bounds.y - 1e-9);
        expect(screen.x + screen.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1e-9);
        expect(screen.y + screen.height).toBeLessThanOrEqual(bounds.y + bounds.height + 1e-9);
        expect(bounds.x).toBeGreaterThanOrEqual(-1e-9);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(size.width + 1e-9);
        expect(bounds.y + bounds.height).toBeLessThanOrEqual(size.height + 1e-9);
        const turned = orientation !== 'portrait';
        expect(screen.width / screen.height).toBeCloseTo(turned ? 740 / 340 : 340 / 740, 9);
      }
    }
  });

  it('turns the bezel left: the top of the device goes to the left', () => {
    // 800 x 400 once turned, in a 800 x 400 space: scale 1.
    const layout = frameLayout({ width: 800, height: 400 }, chrome, 'left')!;
    expect(layout.rotation).toBe(-90);
    expect(layout.bounds).toEqual({ x: 0, y: 0, width: 800, height: 400 });
    // The upright picture (400 x 800) shares the middle (400, 200).
    expect(layout.bezel).toEqual({ x: 200, y: -200, width: 400, height: 800 });
    // Upright (30, 20) with 340 x 740 becomes: x = 20 (the old top), y = 400 - (30 + 340) = 30.
    expect(layout.screen).toEqual({ x: 20, y: 30, width: 740, height: 340, radius: 40 });
  });

  it('turns the bezel right: the top of the device goes to the right', () => {
    const layout = frameLayout({ width: 800, height: 400 }, chrome, 'right')!;
    expect(layout.rotation).toBe(90);
    expect(layout.bounds).toEqual({ x: 0, y: 0, width: 800, height: 400 });
    expect(layout.bezel).toEqual({ x: 200, y: -200, width: 400, height: 800 });
    // x = 800 - (20 + 740) = 40 (the old bottom), y = 30 (the old left).
    expect(layout.screen).toEqual({ x: 40, y: 30, width: 740, height: 340, radius: 40 });
  });

  it('scales and centres a turned bezel in a space of another shape', () => {
    const layout = frameLayout({ width: 400, height: 600 }, chrome, 'left')!;
    // Turned it is 800 x 400: scale 0.5 fits the width, 200 high, 200 from the top.
    expect(layout.bounds).toEqual({ x: 0, y: 200, width: 400, height: 200 });
    expect(layout.bezel).toEqual({ x: 100, y: 100, width: 200, height: 400 });
    expect(layout.screen).toEqual({ x: 10, y: 215, width: 370, height: 170, radius: 20 });
  });

  it('keeps the bezel\'s uneven margins on the side they belong to', () => {
    // The screen is 20 from the device's top and 40 from its bottom: the top is left in a left turn, the bottom in a right one.
    expect(frameLayout({ width: 800, height: 400 }, chrome, 'left')!.screen.x).toBe(20);
    expect(frameLayout({ width: 800, height: 400 }, chrome, 'right')!.screen.x).toBe(40);
  });
});
