import { describe, expect, it } from 'vitest';
import { startedByParent, subSessionsWord } from './subSessions.ts';

describe('subSessionsWord', () => {
  it('counts one and many', () => {
    expect(subSessionsWord(1)).toBe('1 sub-session');
    expect(subSessionsWord(24)).toBe('24 sub-sessions');
  });
});

describe('startedByParent', () => {
  const titleOf = (id: string) => (id === 'p' ? '#4914 analysis' : null);
  const plain = { isStep: false, isWorker: false, titleOf };

  it('names a listed parent', () => {
    expect(startedByParent('p', plain)).toEqual({ id: 'p', title: '#4914 analysis', words: 'Started by' });
  });

  it('says Forked from for a fork of its parent', () => {
    expect(startedByParent('p', { ...plain, forkedFrom: 'p' })?.words).toBe('Forked from');
    expect(startedByParent('p', { ...plain, forkedFrom: 'other' })?.words).toBe('Started by');
  });

  it('says nothing without a parent, for a parent the window does not list, a pipeline step or an orchestrator worker', () => {
    expect(startedByParent(null, plain)).toBeNull();
    expect(startedByParent('gone', plain)).toBeNull();
    expect(startedByParent('p', { ...plain, isStep: true })).toBeNull();
    expect(startedByParent('p', { ...plain, isWorker: true })).toBeNull();
  });
});
