import { describe, expect, it } from 'vitest';
import { PEEK_CORNER, peekPlace, type PeekAnchor } from './peekPlace.ts';

const view = { width: 1280, height: 820 };
const size = { width: 360, height: 110 };
const box = (left: number, top: number, right: number, bottom: number, areaTop = top - 60): PeekAnchor => ({ left, top, right, bottom, areaTop });

describe('peekPlace', () => {
  it('sits above the area of the box furthest right, at its right edge', () => {
    expect(peekPlace([box(100, 600, 600, 780), box(700, 646, 1208, 808, 560)], view, size)).toEqual({ right: 72, bottom: 264 });
  });

  it('takes the window corner without a box', () => {
    expect(peekPlace([], view, size)).toEqual(PEEK_CORNER);
  });

  it('skips boxes that are off screen or have no size', () => {
    const parked = box(-100000, 600, -99500, 780);
    const below = box(700, 900, 1200, 1000);
    const empty = box(1300, 600, 1300, 600);
    expect(peekPlace([parked, below, empty], view, size)).toEqual(PEEK_CORNER);
  });

  it('takes the window corner when the only box is covered, as a session view under Settings is', () => {
    expect(peekPlace([{ ...box(700, 646, 1208, 808, 560), covered: true }], view, size)).toEqual(PEEK_CORNER);
    expect(peekPlace([{ ...box(700, 646, 1208, 808, 560), covered: true }, box(100, 600, 600, 780, 540)], view, size)).toEqual({ right: 680, bottom: 284 });
  });

  it('shows the whole peek above an area near the bottom', () => {
    const place = peekPlace([box(700, 810, 1208, 900, 800)], view, size);
    expect(place.bottom).toBe(24);
    expect(view.height - place.bottom - size.height).toBeGreaterThanOrEqual(0);
  });

  it('comes back down when the box is scrolled up past the window top', () => {
    const place = peekPlace([box(700, -50, 1208, 30, -100)], view, size);
    expect(place.bottom).toBe(820 - 110 - 8);
  });

  it('never goes above the window in a short one', () => {
    const place = peekPlace([box(400, 100, 1208, 540, 40)], { width: 1280, height: 560 }, size);
    expect(place.bottom).toBe(560 - 110 - 8);
  });

  it('moves left when the box is further right than the peek has room for', () => {
    expect(peekPlace([box(0, 600, 1280, 800, 560)], view, size).right).toBe(8);
    // A narrow window: the peek wider than the room beside the box keeps its left edge inside.
    const place = peekPlace([box(100, 600, 200, 800, 560)], { width: 400, height: 820 }, size);
    expect(place.right).toBe(400 - 360 - 8);
  });

  it('keeps the margin when the peek is wider than the window', () => {
    expect(peekPlace([], { width: 300, height: 820 }, size).right).toBe(8);
  });
});
