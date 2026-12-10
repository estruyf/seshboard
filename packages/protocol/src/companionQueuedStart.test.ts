import { describe, expect, it } from 'vitest';
import { matchQueuedStarts, queuedStartTitle } from './companionQueuedStart.ts';

describe('a start that waited in the queue', () => {
  it('reads its title from the result, quotes and all', () => {
    expect(queuedStartTitle('The user allowed it. "Collapsible Companions section in the sidebar" waits in the queue: You\'re at your focus limit (3 of 3). It starts when a slot frees.')).toBe('Collapsible Companions section in the sidebar');
    expect(queuedStartTitle('"Say "hi"" waits in the queue: at the usage limit.')).toBe('Say "hi"');
    expect(queuedStartTitle('The user allowed it. Started "Fix" in acme as session abc, in its own worktree.')).toBeNull();
  });

  it('takes the earliest session with its title that started after it and no other start has', () => {
    const started = [
      { sessionId: 'old', title: 'Fold', startedAt: -60_000 },
      { sessionId: 'direct', title: 'Fold', startedAt: 150 },
      { sessionId: 'q1', title: 'Fold', startedAt: 200 },
      { sessionId: 'q2', title: 'Fold', startedAt: 300 },
    ];
    expect(matchQueuedStarts([{ title: 'Fold', at: 100 }, { title: 'Fold', at: 110 }, { title: 'Fold', at: 120 }], started, new Set(['direct']))).toEqual(['q1', 'q2', null]);
    expect(matchQueuedStarts([{ title: 'Other', at: null }], started, new Set())).toEqual([null]);
  });
});
