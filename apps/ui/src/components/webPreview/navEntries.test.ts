import { describe, expect, it } from 'vitest';
import { navEntries } from './navEntries.ts';

const nav = (count: number, index: number) => ({ entries: Array.from({ length: count }, (_, i) => ({ url: `https://p${i}.test/`, title: `P${i}` })), index });

describe('navEntries', () => {
  it('lists the pages behind, nearest first, and the pages ahead', () => {
    expect(navEntries(nav(4, 2), 'back').map((e) => e.index)).toEqual([1, 0]);
    expect(navEntries(nav(4, 2), 'forward')).toEqual([{ index: 3, url: 'https://p3.test/', title: 'P3' }]);
  });

  it('stops at the cap and has nothing past either end', () => {
    expect(navEntries(nav(30, 29), 'back', 5).map((e) => e.index)).toEqual([28, 27, 26, 25, 24]);
    expect(navEntries(nav(3, 0), 'back')).toEqual([]);
    expect(navEntries(nav(3, 2), 'forward')).toEqual([]);
    expect(navEntries(nav(3, 7), 'back')).toEqual([]);
  });
});
