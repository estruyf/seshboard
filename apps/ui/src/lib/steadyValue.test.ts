import { describe, expect, it } from 'vitest';
import { steadyPick } from './steadyValue.ts';

describe('a steady value', () => {
  it('keeps what it shows until the new value has held', () => {
    expect(steadyPick('Working', 'Running npm test', 1_000, 1_200, 1_500)).toBe('Working');
    expect(steadyPick('Working', 'Running npm test', 1_000, 2_500, 1_500)).toBe('Running npm test');
  });

  it('shows the first value and its end at once', () => {
    expect(steadyPick(null, 'Working', 1_000, 1_000)).toBe('Working');
    expect(steadyPick('Working', null, 1_000, 1_000)).toBeNull();
  });
});
