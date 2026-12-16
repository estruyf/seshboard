import { describe, expect, it } from 'vitest';
import { jobPrLabel } from './jobPr.ts';

describe('jobPrLabel', () => {
  it('names the pull request and its state, or nothing without one', () => {
    expect(jobPrLabel(null)).toBeNull();
    expect(jobPrLabel(undefined)).toBeNull();
    expect(jobPrLabel({ number: 212, url: 'https://github.com/o/r/pull/212', state: 'open' })).toBe('PR #212 · open');
    expect(jobPrLabel({ number: 212, url: 'https://github.com/o/r/pull/212', state: 'merged' })).toBe('PR #212 · merged');
    expect(jobPrLabel({ number: 7, url: 'https://github.com/o/r/pull/7', state: 'closed' })).toBe('PR #7 · closed');
  });
});
