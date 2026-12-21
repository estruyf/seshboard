import { describe, expect, it } from 'vitest';
import { isTap, type TapStart } from './tap.ts';

const down = (over: Partial<TapStart> = {}): TapStart => ({ x: 100, y: 100, at: 0, mouse: false, busy: false, ...over });
const up = (over: Partial<Parameters<typeof isTap>[1]> = {}) => ({ x: 102, y: 101, at: 90, selected: false, ...over });

describe('isTap', () => {
  it('is a short touch in one place', () => expect(isTap(down(), up())).toBe(true));
  it('is not a long press, which selects text', () => {
    expect(isTap(down(), up({ at: 600 }))).toBe(false);
    expect(isTap(down(), up({ selected: true }))).toBe(false);
  });
  it('is not the touch that ends a selection or closes a menu', () => expect(isTap(down({ busy: true }), up())).toBe(false));
  it('is not a scroll, a swipe, a mouse click, or a touch that began elsewhere', () => {
    expect(isTap(down(), up({ y: 130 }))).toBe(false);
    expect(isTap(down(), up({ x: 170 }))).toBe(false);
    expect(isTap(down({ mouse: true }), up())).toBe(false);
    expect(isTap(null, up())).toBe(false);
  });
});
