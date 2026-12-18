import { describe, expect, it } from 'vitest';
import { jobHiccup } from './jobHiccup.ts';

describe('jobHiccup', () => {
  it('shows only the first delay, counting down a retry ahead of the other reasons', () => {
    const waiting = { waitLine: 'Starting tools' };
    const compacting = { ...waiting, compacting: true };
    const held = { ...compacting, queueHold: 'saved' };
    const limited = { ...held, usageLimit: { resetsAt: null } };
    const apiRetry = { attempt: 3, maxRetries: 10, delayMs: 8_000, status: 529, at: 1_000 };
    expect(jobHiccup({ ...limited, apiRetry }, 4_500)).toBe('↻ API overloaded, retrying (3 of 10) in 5s');
    expect(jobHiccup(limited)).toBe('Hit the usage limit');
    expect(jobHiccup(held)).toBe('Its Up next is on hold');
    expect(jobHiccup(compacting)).toBe('Compacting the conversation');
    expect(jobHiccup(waiting)).toBe('Starting tools');
    expect(jobHiccup({})).toBeNull();
    expect(jobHiccup(null)).toBeNull();
  });

  it('gives the reset time on the local clock when known', () => {
    const reset = new Date(2026, 5, 1, 14);
    expect(jobHiccup({ usageLimit: { resetsAt: +reset } })).toBe(`Hit the usage limit · picks up at ${reset.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`);
  });
});
