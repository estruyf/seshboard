import { describe, expect, it } from 'vitest';
import { fitRect, gestureOf, screenPoint } from './screenPoint.ts';

// A phone, 1:2, in a box that is wider than that: bars on the sides.
const PHONE = { width: 400, height: 800 };

describe('fitRect', () => {
  it('centres the picture with bars on the sides of a wide box', () => {
    expect(fitRect({ width: 600, height: 800 }, PHONE)).toEqual({ x: 100, y: 0, width: 400, height: 800 });
  });

  it('centres it with bars above and below in a tall box', () => {
    expect(fitRect({ width: 400, height: 1000 }, PHONE)).toEqual({ x: 0, y: 100, width: 400, height: 800 });
  });

  it('scales a small picture up to the box and a big one down', () => {
    expect(fitRect({ width: 200, height: 400 }, PHONE)).toEqual({ x: 0, y: 0, width: 200, height: 400 });
    expect(fitRect({ width: 800, height: 800 }, { width: 100, height: 100 })).toEqual({ x: 0, y: 0, width: 800, height: 800 });
  });

  it('is empty without a size', () => {
    expect(fitRect({ width: 0, height: 100 }, PHONE).width).toBe(0);
    expect(fitRect({ width: 100, height: 100 }, { width: 0, height: 0 }).height).toBe(0);
  });
});

describe('screenPoint', () => {
  const box = { width: 600, height: 800 };

  it('maps a pixel in the picture to 0..1 from its top left', () => {
    expect(screenPoint(box, PHONE, { x: 100, y: 0 })).toEqual({ x: 0, y: 0 });
    expect(screenPoint(box, PHONE, { x: 300, y: 400 })).toEqual({ x: 0.5, y: 0.5 });
    expect(screenPoint(box, PHONE, { x: 500, y: 800 })).toEqual({ x: 1, y: 1 });
  });

  it('is null on the bars', () => {
    expect(screenPoint(box, PHONE, { x: 50, y: 400 })).toBeNull();
    expect(screenPoint(box, PHONE, { x: 550, y: 400 })).toBeNull();
    expect(screenPoint({ width: 400, height: 1000 }, PHONE, { x: 200, y: 50 })).toBeNull();
  });

  it('can clamp to the nearest edge, for where a drag ends', () => {
    expect(screenPoint(box, PHONE, { x: 10, y: 900 }, true)).toEqual({ x: 0, y: 1 });
    expect(screenPoint(box, PHONE, { x: 590, y: -20 }, true)).toEqual({ x: 1, y: 0 });
  });

  it('is null while there is no picture', () => {
    expect(screenPoint({ width: 0, height: 0 }, PHONE, { x: 0, y: 0 }, true)).toBeNull();
  });
});

describe('gestureOf', () => {
  const box = { width: 400, height: 800 };

  it('is a tap when the pointer hardly moved', () => {
    expect(gestureOf(box, PHONE, { x: 200, y: 400, at: 0 }, { x: 203, y: 402, at: 90 })).toEqual({ kind: 'tap', at: { x: 0.5, y: 0.5 } });
  });

  it('is a swipe from where it began to where it ended, as long as the drag took', () => {
    expect(gestureOf(box, PHONE, { x: 200, y: 600, at: 1000 }, { x: 200, y: 200, at: 1300 })).toEqual({ kind: 'swipe', from: { x: 0.5, y: 0.75 }, to: { x: 0.5, y: 0.25 }, durationMs: 300 });
  });

  it('keeps a swipe between 80ms and 1.5s, and clamps its end to the picture', () => {
    const quick = gestureOf(box, PHONE, { x: 100, y: 100, at: 0 }, { x: 100, y: 300, at: 10 });
    expect(quick).toMatchObject({ kind: 'swipe', durationMs: 80 });
    const slow = gestureOf(box, PHONE, { x: 100, y: 100, at: 0 }, { x: 900, y: 300, at: 9000 });
    expect(slow).toMatchObject({ kind: 'swipe', to: { x: 1, y: 0.375 }, durationMs: 1500 });
  });

  it('is nothing when the press began on a bar', () => {
    expect(gestureOf({ width: 600, height: 800 }, PHONE, { x: 20, y: 100, at: 0 }, { x: 300, y: 100, at: 100 })).toBeNull();
  });
});
