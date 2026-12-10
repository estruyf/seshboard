import { describe, expect, it } from 'vitest';
import type { TriggerEvent, TriggerSession } from '@seshboard/protocol';
import { outcomeOf, triggerOutcome, type StartedWork } from './triggerOutcome.ts';

const link = (sessionId: string, at: number, triggerId = 't1'): TriggerSession => ({ sessionId, triggerId, eventId: `e-${sessionId}`, triggerName: 'Fix CI', kind: 'issue', ref: '#1', url: '', at });
const event = (id: string, status: TriggerEvent['status'], createdAt: number, triggerId = 't1') => ({ id, triggerId, status, createdAt }) as TriggerEvent;

describe('outcomeOf', () => {
  it('puts a merged pull request first, then Done, then failed', () => {
    expect(outcomeOf(['open', 'merged'], false, true)).toBe('merged');
    expect(outcomeOf(['open'], true, true)).toBe('done');
    expect(outcomeOf([], false, true)).toBe('failed');
    expect(outcomeOf(['open', 'closed'], false, false)).toBe('open');
  });
});

describe('triggerOutcome', () => {
  it('prices and sorts the starts of one trigger in the window, a run by its steps', () => {
    const work: Record<string, StartedWork> = {
      merged: { sessionIds: ['merged'], done: true, failed: false },
      done: { sessionIds: ['done'], done: true, failed: false },
      run: { sessionIds: ['step1', 'step2'], done: false, failed: true },
      open: { sessionIds: ['open'], done: false, failed: false },
    };
    const costs: Record<string, { usd: number; partial: boolean }> = { merged: { usd: 1.5, partial: false }, step1: { usd: 0.25, partial: false }, step2: { usd: 0.25, partial: true } };
    const outcome = triggerOutcome(
      't1',
      1000,
      30,
      [link('merged', 1000), link('done', 2000), link('run', 3000), link('open', 4000), link('old', 999), link('other', 5000, 't2')],
      [event('f1', 'failed', 1500), event('f-old', 'failed', 10), event('s', 'started', 2000), event('f2', 'failed', 2000, 't2')],
      {
        work: (id) => work[id] ?? { sessionIds: [id], done: false, failed: false },
        cost: (id) => costs[id] ?? null,
        prStates: (id) => (id === 'merged' ? ['merged'] : id === 'step2' ? ['open'] : []),
      },
    );
    expect(outcome).toEqual({ days: 30, usd: 2, partial: true, merged: 1, done: 1, open: 1, failed: 2 });
  });
});
