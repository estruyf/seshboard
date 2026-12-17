import { describe, expect, it } from 'vitest';
import { jobMatches, jobStatusWord, type JobFilterItem } from './companionJobFilter.ts';

// Started at `at` here; companionJobOrder.test.ts moves the two apart.
const job = (id: string, state: JobFilterItem['state'], at: number, title = id, project = 'seshboard'): JobFilterItem => ({ id, title, project, state, at, startedAt: at });

const jobs = [
  job('done-old', 'done', 1, 'Sync Ignore only works once'),
  job('run-old', 'running', 2, 'Companion peek misplaced in Settings'),
  job('ask', 'needs-you', 3, 'Simpler companion view'),
  job('run-new', 'running', 5, 'Sync push fails', 'website'),
  job('done-new', 'done', 6, 'Fix the README'),
];

describe('search', () => {
  it('matches every word in the title or the project, ignoring case', () => {
    expect(jobMatches(jobs[3]!, 'sync WEB')).toBe(true);
    expect(jobMatches(jobs[3]!, 'sync readme')).toBe(false);
    expect(jobMatches(jobs[3]!, '  ')).toBe(true);
  });
});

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
