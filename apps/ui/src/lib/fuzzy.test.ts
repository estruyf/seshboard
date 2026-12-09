import { describe, expect, it } from 'vitest';
import { fuzzyMatch, fuzzyScore } from './fuzzy.ts';

describe('fuzzyMatch', () => {
  it('returns the positions of the matched letters, for highlighting', () => {
    expect(fuzzyMatch('tt', 'Toggle terminal')?.indices).toEqual([0, 7]);
    expect(fuzzyMatch('new', 'New session')?.indices).toEqual([0, 1, 2]);
    expect(fuzzyMatch('', 'anything')).toEqual({ score: 0, indices: [] });
    expect(fuzzyMatch('zz', 'New session')).toBeNull();
  });
});

describe('fuzzyScore', () => {
  it('matches subsequences, case-insensitively, and rejects the rest', () => {
    expect(fuzzyScore('tt', 'Toggle terminal')).not.toBeNull();
    expect(fuzzyScore('NSES', 'New session')).not.toBeNull();
    expect(fuzzyScore('xyz', 'New session')).toBeNull();
    expect(fuzzyScore('', 'anything')).toBe(0);
  });

  it('ranks word starts and runs above scattered letters', () => {
    const ranked = ['Search conversations', 'Session settings', 'Close the session'].sort((a, b) => fuzzyScore('se', b)! - fuzzyScore('se', a)!);
    expect(ranked[0]).toBe('Session settings');
    expect(fuzzyScore('term', 'Toggle terminal')!).toBeGreaterThan(fuzzyScore('term', 'The early ram')!);
  });

  it('ranks the query found whole above the same letters spread over words', () => {
    const names = ['moth-in-the-machine', 'intranet', 'e2e-intranet', 'peloton-meilsen-tracking', 'ai-intranet', 'presentation-ai-chaos'];
    const ranked = [...names].sort((a, b) => fuzzyScore('int', b)! - fuzzyScore('int', a)!);
    expect(ranked[0]).toBe('intranet');
    expect(ranked.slice(1, 3).sort()).toEqual(['ai-intranet', 'e2e-intranet']);
  });

  it('ranks several words found whole above the same letters at more word starts', () => {
    expect(fuzzyScore('new session', 'New session…')!).toBeGreaterThan(fuzzyScore('new session', 'Go to the next waiting session')!);
    expect(fuzzyMatch('new session', 'New session…')?.indices).toEqual([0, 1, 2, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('highlights the whole run, at a word start when there is one', () => {
    expect(fuzzyMatch('int', 'ai-intranet')?.indices).toEqual([3, 4, 5]);
    expect(fuzzyMatch('int', 'moth-in-the-machine')?.indices).toEqual([5, 6, 8]);
  });

  it('still ranks initials above a run inside a word', () => {
    expect(fuzzyScore('ate', 'Add to editor')!).toBeGreaterThan(fuzzyScore('ate', 'Create')!);
  });
});
