import { describe, expect, it } from 'vitest';
import { OffUntil, OFF_UNTIL_MAX_MS } from './triggerSchema.ts';
import { backOnLine, pausedByImport, untilClock } from './automationSwitch.ts';

const NOW = new Date(2026, 11, 1, 11, 0, 0).getTime();

describe('when a timed off ends', () => {
  it('prints a time, never "Invalid Date"', () => {
    for (const bad of [Number.NaN, Infinity, -Infinity, 1e20, 8.64e15 + 1]) {
      expect(untilClock(bad, NOW)).toBe('later');
      expect(backOnLine(bad, NOW)).toBe('back on later');
    }
    expect(untilClock(new Date(2026, 11, 1, 14, 0).getTime(), NOW)).toBe('14:00');
  });

  it('takes null, nothing, or a time between now and a week from now', () => {
    const ok = (at: unknown) => OffUntil.safeParse(at).success;
    expect(ok(undefined)).toBe(true);
    expect(ok(null)).toBe(true);
    expect(ok(Date.now() + 3_600_000)).toBe(true);
    expect(ok(Date.now() + OFF_UNTIL_MAX_MS - 60_000)).toBe(true);
    expect(ok(Date.now() - 1)).toBe(false);
    expect(ok(0)).toBe(false);
    expect(ok(Date.now() + OFF_UNTIL_MAX_MS + 60_000)).toBe(false);
    expect(ok(1e20)).toBe(false);
    expect(ok(Number.NaN)).toBe(false);
  });
});

describe('a pause from an import', () => {
  it('is only a trigger that is paused with the import\'s reason', () => {
    expect(pausedByImport({ paused: true, pausedReason: 'Imported. Check it, then resume' })).toBe(true);
    expect(pausedByImport({ paused: true, pausedReason: 'imported from a backup' })).toBe(true);
    expect(pausedByImport({ paused: true, pausedReason: 'gh is signed out' })).toBe(false);
    expect(pausedByImport({ paused: true, pausedReason: null })).toBe(false);
    expect(pausedByImport({ paused: false, pausedReason: 'Imported. Check it, then resume' })).toBe(false);
  });
});
