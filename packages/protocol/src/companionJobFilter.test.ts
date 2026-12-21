import { describe, expect, it } from 'vitest';
import { jobStatusWord } from './companionJobFilter.ts';

describe('jobStatusWord', () => {
  it('says To review for a finished job, and Follow up once read with work pending', () => {
    expect(jobStatusWord({ state: 'review', status: 'unread' })).toBe('To review');
    expect(jobStatusWord({ state: 'review', status: 'idle' })).toBe('To review');
    expect(jobStatusWord({ state: 'follow-up', status: 'idle' })).toBe('Follow up');
  });

  it('says Failed and In background where the state alone says less', () => {
    expect(jobStatusWord({ state: 'needs-you', status: 'error' })).toBe('Failed');
    expect(jobStatusWord({ state: 'needs-you', status: 'needs-you' })).toBe('Needs you');
    expect(jobStatusWord({ state: 'running', status: 'background' })).toBe('In background');
    expect(jobStatusWord({ state: 'running', status: 'working' })).toBe('Working');
    expect(jobStatusWord({ state: 'done', status: 'idle' })).toBe('Done');
    expect(jobStatusWord({ state: 'done' })).toBe('Done');
  });
});
