import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AGY_NO_LIMITS, AGY_USAGE_SIGNED_OUT, AgyUsage, agyLimitReset, agyLimitText, agyUsageSnapshot, runAgyUsage } from './agyUsage.ts';

/** `agy usage --json` as agy 1.5.30 printed it (a Google AI Pro account), shortened. */
const PRO = {
  conversation_id: '',
  status: 'SUCCESS',
  response: 'Gemini Models\tWeekly Limit Remaining\t83%\t2026-12-20T13:35:34Z\n',
  command: { name: 'usage', data: { description: '…', groups: [{ name: 'Gemini Models', description: 'Models within this group: Gemini 4 Hydrogen', buckets: [{ id: 'gemini-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 0.8290055990219116, reset_time: '2026-12-20T13:35:34Z' }] }] } },
};

describe('agyUsageSnapshot', () => {
  it('shows the weekly bucket as the week window, as used rather than as left', () => {
    const snapshot = agyUsageSnapshot(PRO, 5)!;
    expect(snapshot.fetchedAt).toBe(5);
    expect(snapshot.limits).toEqual([{ kind: 'weekly_all', group: 'weekly', scope: null, percent: expect.closeTo(17.1, 1), resetsAt: Date.parse('2026-12-20T13:35:34Z'), severity: 'normal', isActive: false }]);
  });

  it("scopes another group's bucket by the group, grades what is nearly used, and leaves out a bucket with no fraction", () => {
    const groups = [
      { name: 'Gemini Models', buckets: [{ window: 'weekly', remaining_fraction: 0.5, reset_time: 'soon' }] },
      { name: 'Claude Models', buckets: [{ window: 'weekly', remaining_fraction: 0.05, reset_time: '2026-12-20T00:00:00Z' }, { window: 'weekly', name: '12 left' }, { window: 'daily', remaining_fraction: 0 }] },
    ];
    const limits = agyUsageSnapshot({ command: { data: { groups } } })!.limits;
    expect(limits.map((l) => [l.kind, l.scope, Math.round(l.percent), l.severity, l.isActive, l.resetsAt === null])).toEqual([
      ['weekly_all', null, 50, 'normal', false, true],
      ['weekly_scoped', 'Claude Models', 95, 'critical', false, false],
      ['window', 'Claude Models · daily', 100, 'critical', true, true],
    ]);
  });

  it('has none for a plan with no metered bucket, or an answer of another shape', () => {
    expect(agyUsageSnapshot({ command: { data: { groups: [{ name: 'Shared pool', buckets: [] }] } } })).toBeNull();
    expect([null, 'x', {}, { command: { data: { groups: 3 } } }].map((v) => agyUsageSnapshot(v))).toEqual([null, null, null, null]);
  });
});

describe('AgyUsage', () => {
  it('reads once a minute, keeps the numbers through a passing failure, and drops them when signed out', async () => {
    let at = 1000;
    let next: () => unknown = () => PRO;
    let reads = 0;
    const usage = new AgyUsage({ read: async () => (reads++, next()), now: () => at });
    expect((await usage.get()).usage?.limits).toHaveLength(1);
    at = 31_000;
    await usage.get();
    expect(reads).toBe(1);
    at = 62_000;
    next = () => {
      throw new Error('agy usage timed out');
    };
    expect(await usage.get()).toEqual({ usage: expect.objectContaining({ limits: expect.any(Array) }), error: 'agy usage timed out' });
    next = () => {
      throw new Error('Authentication required');
    };
    expect(await usage.get(true)).toEqual({ usage: null, error: AGY_USAGE_SIGNED_OUT });
    next = () => ({ command: { data: { groups: [] } } });
    expect(await usage.get(true)).toEqual({ usage: null, error: AGY_NO_LIMITS });
  });
});

describe.skipIf(process.platform === 'win32')('runAgyUsage', () => {
  const fakeAgy = (script: string) => {
    const path = join(mkdtempSync(join(tmpdir(), 'seshboard-agy-usage-')), 'agy');
    writeFileSync(path, `#!/bin/sh\n[ "$1 $2" = "usage --json" ] || exit 9\n${script}\n`);
    chmodSync(path, 0o755);
    return path;
  };

  it('runs `agy usage --json` and parses what it prints', async () => {
    const agy = fakeAgy('cat "$(dirname "$0")/usage.json"');
    writeFileSync(join(dirname(agy), 'usage.json'), JSON.stringify(PRO));
    expect(agyUsageSnapshot(await runAgyUsage(agy, {}))?.limits).toHaveLength(1);
  });

  it("fails with agy's own words, also when it says so with a zero exit code", async () => {
    await expect(runAgyUsage(fakeAgy('echo "Authentication required" >&2; exit 1'), {})).rejects.toThrow('Authentication required');
    await expect(runAgyUsage(fakeAgy(`echo '{"status":"ERROR","response":"quota service down"}'`), {})).rejects.toThrow('quota service down');
  });
});

describe('a used-up quota', () => {
  it("is recognised by agy's own words for it, and nothing else", () => {
    expect(agyLimitText('You have exhausted your quota on this model.')).toBe('limit');
    expect(agyLimitText('Your AI credits balance is too low to continue.')).toBe('limit');
    // The bare status code is a limit only when a read of the quota agrees: a passing 429 carries it too.
    expect(agyLimitText('rpc error: code = ResourceExhausted desc = RESOURCE_EXHAUSTED')).toBe('maybe');
    expect(agyLimitText('Agent execution terminated due to error.')).toBeNull();
    expect(agyLimitText(null)).toBeNull();
  });

  it('resets when the full bucket does, the weekly one named as Claude Code names it', () => {
    const snapshot = agyUsageSnapshot({ command: { data: { groups: [{ name: 'Gemini Models', buckets: [{ name: 'Weekly', window: 'weekly', remaining_fraction: 0, reset_time: '2026-12-20T13:35:34Z' }] }] } } })!;
    expect(agyLimitReset(snapshot, 0)).toEqual({ kind: 'seven_day', resetsAt: Date.parse('2026-12-20T13:35:34Z') });
    expect(agyLimitReset(agyUsageSnapshot(PRO))).toEqual({ kind: null, resetsAt: null });
    expect(agyLimitReset(null)).toEqual({ kind: null, resetsAt: null });
    // A reset in the past is stale; `every` asks for no bucket with room (a bare status code does not say which model's ran out).
    expect(agyLimitReset(snapshot, Date.parse('2026-12-21T00:00:00Z'))).toEqual({ kind: null, resetsAt: null });
    const mixed = agyUsageSnapshot({ command: { data: { groups: [{ name: 'Gemini Models', buckets: [{ window: 'weekly', remaining_fraction: 0, reset_time: '2026-12-20T13:35:34Z' }] }, { name: 'Claude Models', buckets: [{ window: 'weekly', remaining_fraction: 0.5, reset_time: '2026-12-20T13:35:34Z' }] }] } } })!;
    expect(agyLimitReset(mixed, 0).resetsAt).toBe(Date.parse('2026-12-20T13:35:34Z'));
    expect(agyLimitReset(mixed, 0, true)).toEqual({ kind: null, resetsAt: null });
  });
});
