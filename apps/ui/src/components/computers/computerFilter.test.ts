import { describe, expect, it } from 'vitest';
import { computerFilterState, computerFilterSummary, computerStateLine, filterComputers, mineHiddenCounts, showAllFilter } from './computerFilter.ts';

const HOUR = 3_600_000;
const computers = [
  { id: 'm', name: 'mystic' },
  { id: 'i', name: 'involv' },
  { id: 's', name: 'studio' },
];

describe('computerFilter', () => {
  it('says all computers show while nothing is hidden and Mine hides nothing', () => {
    const list = filterComputers('This Mac', computers, new Map([['m', 'all'], ['i', 'mine']]), new Map());
    const state = computerFilterState(list, new Set());
    expect(state).toEqual({ shown: 4, total: 4, mine: [], active: false });
    expect(computerFilterSummary(state)).toBe('Showing all computers');
  });

  it('lists This Mac first, then the paired computers in their order, with each one’s Mine / All', () => {
    const list = filterComputers('This Mac', computers, new Map([['m', 'all']]), new Map([['i', 3]]));
    expect(list.map((c) => c.name)).toEqual(['This Mac', 'mystic', 'involv', 'studio']);
    expect(list.map((c) => c.scope)).toEqual([undefined, 'all', 'mine', 'mine']);
    expect(list.map((c) => c.mineHides)).toEqual([undefined, 0, 3, 0]);
  });

  it('counts hidden computers and names the ones whose Mine hides sessions', () => {
    const list = filterComputers('This Mac', computers, new Map([['m', 'mine']]), new Map([['m', 2], ['s', 1]]));
    const state = computerFilterState(list, new Set(['s']));
    expect(state).toEqual({ shown: 3, total: 4, mine: ['mystic'], active: true });
    expect(computerFilterSummary(state)).toBe('Showing 3 of 4 computers · mystic: only yours');
  });

  it('is active with only a Mine that hides something', () => {
    const list = filterComputers('This Mac', computers, new Map(), new Map([['m', 1], ['i', 4]]));
    expect(computerFilterSummary(computerFilterState(list, new Set()))).toBe('Showing all computers · mystic, involv: only yours');
    const three = filterComputers('This Mac', computers, new Map(), new Map([['m', 1], ['i', 4], ['s', 2]]));
    expect(computerFilterSummary(computerFilterState(three, new Set()))).toBe('Showing all computers · 3 computers: only yours');
  });

  it('leaves a hidden computer’s Mine out, and sources no longer listed', () => {
    const list = filterComputers('This Mac', computers, new Map(), new Map([['m', 2]]));
    const state = computerFilterState(list, new Set(['m', 'gone']));
    expect(state).toEqual({ shown: 3, total: 4, mine: [], active: true });
    expect(computerFilterSummary(computerFilterState(list, new Set(['local', 'm', 'i', 's'])))).toBe('Showing no computers');
  });

  it('Show all lists every computer again, each on All', () => {
    const reset = showAllFilter(['m', 'i']);
    expect([...reset.hidden]).toEqual([]);
    expect([...reset.scopes]).toEqual([['m', 'all'], ['i', 'all']]);
    const list = filterComputers('This Mac', computers, reset.scopes, new Map([['m', 2]]));
    expect(computerFilterState(list, reset.hidden).active).toBe(false);
  });

  it('counts a hidden tree once', () => {
    const counts = mineHiddenCounts([
      { id: 'a', remote: { computerId: 'm', parentRowId: null } },
      { id: 'b', remote: { computerId: 'm', parentRowId: 'a' } },
      { id: 'c', remote: { computerId: 'm', parentRowId: 'gone' } },
      { id: 'd', remote: { computerId: 'i' } },
      { id: 'e', remote: null },
    ]);
    expect([...counts]).toEqual([['m', 2], ['i', 1]]);
  });

  it('says a computer’s state in a few words', () => {
    const now = 10 * HOUR;
    expect(computerStateLine({ state: 'connected', lastSeen: null }, now)).toBe('online');
    expect(computerStateLine({ state: 'offline', lastSeen: now - 2 * HOUR }, now)).toBe('offline · 2h');
    expect(computerStateLine({ state: 'offline', lastSeen: null }, now)).toBe('offline');
    expect(computerStateLine({ state: 'offline', lastSeen: now - 1_000 }, now)).toBe('offline');
    expect(computerStateLine({ state: 'unpaired', lastSeen: null }, now)).toBe('pair it again');
  });
});
