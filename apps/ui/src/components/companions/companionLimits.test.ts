import { describe, expect, it } from 'vitest';
import { limitValues, switchLimit, usedToday } from './companionLimits.ts';

const none = { quiet: null, wakes: null, tokens: null };
const quiet = { from: '22:00', to: '06:30', weekends: true };

describe('companion limits', () => {
  it('shows the suggested values while a limit was never set', () => {
    expect(limitValues(none)).toEqual({ quiet: { from: '20:00', to: '07:00', weekends: false }, wakes: 6, tokens: 200_000 });
  });
  it('shows a limit that is on at its own value', () => {
    expect(limitValues({ quiet, wakes: 3, tokens: 50_000 })).toEqual({ quiet, wakes: 3, tokens: 50_000 });
  });
  it('switches a limit off to no limit, and back on at the value it had', () => {
    const on = { quiet, wakes: 3, tokens: 50_000 };
    const remembered = limitValues(on);
    const off = switchLimit(on, 'wakes', false, remembered);
    expect(off).toEqual({ quiet, wakes: null, tokens: 50_000 });
    expect(limitValues(off, remembered).wakes).toBe(3);
    expect(switchLimit(off, 'wakes', true, limitValues(off, remembered))).toEqual(on);
    expect(switchLimit(on, 'quiet', false, remembered)).toEqual({ quiet: null, wakes: 3, tokens: 50_000 });
    expect(switchLimit(none, 'tokens', true, limitValues(none))).toEqual({ quiet: null, wakes: null, tokens: 200_000 });
  });
  it('says what today used, whether a limit is on or off', () => {
    expect(usedToday('wakes', { wakes: 4, tokens: 22_000 })).toBe('used today: 4');
    expect(usedToday('tokens', { wakes: 4, tokens: 22_000 })).toBe('used today: 22k');
    expect(usedToday('tokens', { wakes: 0, tokens: 0 })).toBe('used today: 0');
  });
});
