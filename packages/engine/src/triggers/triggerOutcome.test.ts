import { describe, expect, it } from 'vitest';
import type { TriggerSession } from '@seshboard/protocol';
import { outcomeOf, triggerOutcome, type OutcomeDeps, type StartedWork } from './triggerOutcome.ts';

const link = (sessionId: string, eventId = `e-${sessionId}`): TriggerSession => ({ sessionId, triggerId: 't1', eventId, triggerName: 'Fix CI', kind: 'issue', ref: '#1', url: '', at: 1 });
const deps = (work: Record<string, StartedWork | null>, costs: Record<string, { usd: number; partial: boolean }> = {}, prs: Record<string, string[]> = {}): OutcomeDeps => ({
  work: (id) => (id in work ? work[id]! : { sessionIds: [id], done: false, failed: false }),
  cost: (id) => costs[id] ?? null,
  prStates: (id) => prs[id] ?? [],
});

describe('outcomeOf', () => {
  it('puts a merged pull request first, then Done, then failed', () => {
    expect(outcomeOf(['open', 'merged'], false, true)).toBe('merged');
    expect(outcomeOf(['open'], true, true)).toBe('done');
    expect(outcomeOf([], false, true)).toBe('failed');
    expect(outcomeOf(['open', 'closed'], false, false)).toBe('open');
  });
});

describe('triggerOutcome', () => {
  it('prices and sorts the starts, a run by its steps', () => {
    const outcome = triggerOutcome(30, [link('merged'), link('done'), link('run'), link('open')], [], deps(
      { done: { sessionIds: ['done'], done: true, failed: false }, run: { sessionIds: ['step1', 'step2'], done: false, failed: true } },
      { merged: { usd: 1.5, partial: false }, step1: { usd: 0.25, partial: false }, step2: { usd: 0.25, partial: true } },
      { merged: ['merged'], step2: ['open'] },
    ));
    expect(outcome).toEqual({ days: 30, usd: 2, partial: true, merged: 1, done: 1, open: 1, failed: 1 });
  });

  it('counts an item once over its retries: three failed tries are one failed, a try that worked wins', () => {
    const failed = { sessionIds: [], done: false, failed: true };
    const tries = [link('try1', 'e1'), link('try2', 'e1'), link('try3', 'e1'), link('again1', 'e2'), link('again2', 'e2')];
    const outcome = triggerOutcome(30, tries, ['e1'], deps({ try1: failed, try2: failed, try3: failed, again1: failed }));
    expect(outcome).toMatchObject({ failed: 1, open: 1 });
  });

  it('leaves out deleted sessions and runs, and counts a failed start when none of its tries is left', () => {
    const outcome = triggerOutcome(30, [link('gone'), link('gone-try', 'e-failed'), link('here')], ['e-failed', 'e-threw'], deps({ gone: null, 'gone-try': null }, { gone: { usd: 9, partial: false } }));
    expect(outcome).toEqual({ days: 30, usd: 0, partial: false, merged: 0, done: 0, open: 1, failed: 2 });
  });
});
