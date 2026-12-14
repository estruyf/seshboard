import { describe, expect, it } from 'vitest';
import { hasPlanUsage, planWindowsOnly, quotaFooter, quotaLeft, quotaLine, quotaSummary, quotaUsed, resetDay } from './quotaText.ts';

const quota = { used: 212, entitlement: 1500, percentUsed: 14.13, resetsAt: '2026-11-01' };

describe("a provider's premium requests", () => {
  it("reads as New session's usage line", () => {
    expect(quotaLine('Copilot', quota, 'en-US')).toBe('Copilot · Premium requests 14% · resets Nov 1');
    expect(quotaLine('Copilot', { ...quota, resetsAt: null }, 'en-US')).toBe('Copilot · Premium requests 14%');
    expect(quotaLine('Copilot', { ...quota, entitlement: null, percentUsed: 0 }, 'en-US')).toBe('Copilot · Premium requests 212 used · resets Nov 1');
  });

  it('says the account is billed per token in AI credits, without request counts', () => {
    const credits = { used: 0, entitlement: null, percentUsed: 0, resetsAt: '2026-11-17T07:26:09Z', tokenBilling: true };
    expect(quotaLine('Copilot', credits, 'en-US')).toBe('Copilot · Billed per token in AI credits');
    expect(quotaSummary(credits, 'en-US')).toBe('Billed per token in AI credits. The Tokens tab in Usage shows what each session cost.');
  });

  it("reads as a session's footer", () => {
    expect(quotaFooter(quota, 'en-US')).toBe('Premium requests 212 of 1,500');
    expect(quotaFooter({ ...quota, entitlement: null }, 'en-US')).toBe('212 premium requests');
  });

  it('takes a date alone as a local day', () => {
    expect(resetDay('2026-12-01', 'en-US')).toBe('Dec 1');
    expect(resetDay('not a date', 'en-US')).toBe('not a date');
  });
});

describe('premium requests in the Usage view', () => {
  it('says what is left and what was used, or that there is no limit', () => {
    expect(quotaLeft(quota)).toBeCloseTo(85.87);
    expect(quotaLeft({ ...quota, percentUsed: 120 })).toBe(0);
    expect(quotaLeft({ ...quota, entitlement: null })).toBeNull();
    expect(quotaUsed(quota, 'en-US')).toBe('212 of 1,500 used');
    expect(quotaUsed({ ...quota, entitlement: null }, 'en-US')).toBe('212 used, no limit on this plan');
  });
});

describe('the premium requests ring', () => {
  it('says the details in its tooltip', () => {
    expect(quotaSummary(quota, 'en-US')).toBe('Premium requests: 212 of 1,500 used (14%) · resets Nov 1');
    expect(quotaSummary({ ...quota, entitlement: null, resetsAt: null }, 'en-US')).toBe('Premium requests: 212 used, no limit on this plan');
  });
});

describe("how a profile's usage comes", () => {
  it("is plan windows for Claude Code, Codex, Antigravity and Mistral Vibe (its monthly budget), without Claude Code's history for the others, and premium requests for Copilot", () => {
    expect(['claude', 'codex', 'antigravity', 'copilot', 'vibe'].map((p) => hasPlanUsage(p as 'claude'))).toEqual([true, true, true, false, true]);
    expect(['claude', 'codex', 'antigravity', 'copilot', 'vibe'].map((p) => planWindowsOnly(p as 'claude'))).toEqual([false, true, true, false, true]);
  });
});
