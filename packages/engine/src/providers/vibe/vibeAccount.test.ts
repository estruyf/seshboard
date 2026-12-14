import { describe, expect, it } from 'vitest';
import { vibeAccountLabel, vibeLimitReset, vibePlanUsage } from './vibeAccount.ts';

/** `account/read` and `identity/read` as Vibe 3.2.3 answered them (checked live, a free plan). */
const free = {
  account: { account: { status: 'ready', plan: { kind: 'chat', name: 'FREE', title: 'Free' }, budget: { usagePercentage: 0.68, resetAt: '2027-01-01T00:00:00Z', paygEnabled: false } } },
  identity: { identity: { id: 'i1', email: 'ada@example.com', firstName: 'Ada', lastName: 'Lovelace', workspace: { id: 'w', name: 'Default Workspace' } } },
};
const NOW = Date.parse('2026-12-13T12:00:00Z');

describe('vibePlanUsage', () => {
  it('shows the monthly budget as one plan meter that resets with the month', () => {
    expect(vibePlanUsage(free, NOW)).toEqual({
      usage: { fetchedAt: NOW, limits: [{ kind: 'window', group: 'window', percent: 0.68, resetsAt: Date.parse('2027-01-01T00:00:00Z'), scope: 'Monthly', severity: 'normal', isActive: false }], extraUsage: null },
      error: null,
    });
  });

  it('grades 75% a warning and 90% critical, and pauses at the whole allowance unless pay-as-you-go bills the rest', () => {
    const at = (usagePercentage: number, paygEnabled = false) => vibePlanUsage({ ...free, account: { account: { ...free.account.account, budget: { usagePercentage, resetAt: null, paygEnabled } } } }, NOW).usage!.limits[0]!;
    expect(at(80)).toMatchObject({ severity: 'warning', isActive: false });
    expect(at(95)).toMatchObject({ severity: 'critical', isActive: false });
    expect(at(100)).toMatchObject({ severity: 'critical', isActive: true });
    expect(at(140)).toMatchObject({ percent: 100 });
    expect(at(120, true)).toMatchObject({ isActive: false });
    expect(at(10).resetsAt).toBeNull();
  });

  it("says why there is no budget, in Vibe's own words", () => {
    const without = (account: Record<string, unknown>) => vibePlanUsage({ account: { account }, identity: null }, NOW);
    expect(without({ status: 'ready', plan: { kind: 'api', name: 'API' } })).toEqual({ usage: null, error: 'Your API key is billed per use, so there is no Vibe plan usage to show' });
    expect(without({ status: 'unauthorized' }).error).toBe('Not signed in to Mistral Vibe');
    expect(without({ status: 'unavailable', plan: { kind: 'chat', name: 'PRO' } }).error).toBe('Vibe plan usage only counts Mistral models');
    expect(without({ status: 'ready' }).error).toBe('No Vibe plan usage to show');
    expect(vibePlanUsage(null).error).toBe('Vibe did not report its plan usage');
  });
});

describe('vibeAccountLabel', () => {
  it('names who it is and the plan, and falls back to the email, then to the plan alone', () => {
    expect(vibeAccountLabel(free)).toEqual({ label: 'Ada Lovelace (Free)', email: 'ada@example.com' });
    expect(vibeAccountLabel({ ...free, identity: { identity: { id: 'i1', email: 'ada@example.com' } } })?.label).toBe('ada@example.com (Free)');
    expect(vibeAccountLabel({ ...free, identity: { identity: null } })).toEqual({ label: 'Free', email: null });
    expect(vibeAccountLabel({ account: {}, identity: {} })).toBeNull();
  });
});

describe('vibeLimitReset', () => {
  const budget = (usagePercentage: number, resetAt: string | null = '2027-01-01T00:00:00Z') => ({ ...free, account: { account: { ...free.account.account, budget: { usagePercentage, resetAt, paygEnabled: false } } } });

  it("is the budget's reset once the allowance is used up", () => {
    expect(vibeLimitReset(budget(100), NOW)).toBe(Date.parse('2027-01-01T00:00:00Z'));
  });

  it('is unknown while the budget has room (the refusal was for another reason), without a reset, or before any read', () => {
    expect(vibeLimitReset(budget(40), NOW)).toBeNull();
    expect(vibeLimitReset(budget(100, null), NOW)).toBeNull();
    expect(vibeLimitReset(null)).toBeNull();
  });

  it('ignores a budget whose reset is already past (an old reading)', () => {
    expect(vibeLimitReset(budget(100, '2026-12-01T00:00:00Z'), NOW)).toBeNull();
  });
});
