import { describe, expect, it } from 'vitest';
import { fitFilterChips, jobFilterRow, jobListKey, jobListSections, jobMatches, jobStatusWord, liveFilterJobs, type JobFilterItem } from './companionJobFilter.ts';

// Started at `at` here; companionJobOrder.test.ts moves the two apart.
const job = (id: string, state: JobFilterItem['state'], at: number, title = id, project = 'seshboard'): JobFilterItem => ({ id, title, project, state, at, startedAt: at });

const jobs = [
  job('done-old', 'done', 1, 'Sync Ignore only works once'),
  job('run-old', 'running', 2, 'Companion peek misplaced in Settings'),
  job('ask', 'needs-you', 3, 'Simpler companion view'),
  job('run-new', 'running', 5, 'Sync push fails', 'website'),
  job('done-new', 'done', 6, 'Fix the README'),
];

describe('liveFilterJobs', () => {
  it('shows only live jobs, waiting for you first, then working, newest started first', () => {
    expect(liveFilterJobs(jobs).map((j) => j.id)).toEqual(['ask', 'run-new', 'run-old']);
  });

  it('shows the jobs to review next to the working ones, after those that need you', () => {
    expect(liveFilterJobs([...jobs, job('review', 'review', 4)]).map((j) => j.id)).toEqual(['ask', 'review', 'run-new', 'run-old']);
  });
});

describe('fitFilterChips', () => {
  const layout = { width: 300, gap: 4, all: 40, more: 36 };

  it('fits every chip when they wrap into two lines', () => {
    // Line 1: All + 120 + 120 = 288; line 2: 120 + 120 = 244.
    expect(fitFilterChips([120, 120, 120, 120], layout)).toBe(4);
  });

  it('folds the rest into +N, keeping room for it on the last line', () => {
    // Five chips need three lines; four plus +N do fit: line 2 is 120 + 120 + 36 = 284.
    expect(fitFilterChips([120, 120, 120, 120, 120], layout)).toBe(4);
    // Wider chips: All + 130, then 130 + 130 leaves no room for +N (304 > 300), so two fit.
    expect(fitFilterChips([130, 130, 130, 130, 130], layout)).toBe(2);
  });

  it('keeps room for the picked chip', () => {
    expect(fitFilterChips([120, 120, 120, 120], { ...layout, picked: 120 })).toBe(3);
  });

  it('caps a chip wider than the row at the row', () => {
    expect(fitFilterChips([900], layout)).toBe(1);
  });

  it('takes one line when asked', () => {
    expect(fitFilterChips([100, 100, 100], { ...layout, lines: 1 })).toBe(2);
    expect(fitFilterChips([130, 130], { ...layout, lines: 1 })).toBe(1);
  });
});

describe('jobFilterRow', () => {
  it('shows the live chips that fit and counts the rest in +N', () => {
    const row = jobFilterRow(jobs, null, 2);
    expect(row.chips.map((j) => j.id)).toEqual(['ask', 'run-new']);
    expect(row.more).toBe(1);
    expect(row.picked).toBeNull();
    expect(row.total).toBe(5);
  });

  it('never shows a done job as a chip unless it is picked', () => {
    expect(jobFilterRow(jobs, null, 10).chips.every((j) => j.state !== 'done')).toBe(true);
  });

  it('adds a picked done job as a chip of its own', () => {
    const row = jobFilterRow(jobs, 'done-old', 10);
    expect(row.picked?.id).toBe('done-old');
    expect(row.more).toBe(0);
  });

  it('selects a picked live chip in place', () => {
    const row = jobFilterRow(jobs, 'run-new', 3);
    expect(row.picked).toBeNull();
    expect(row.chips.map((j) => j.id)).toContain('run-new');
  });

  it('shows a live job picked past the cap as the picked chip, not in +N', () => {
    const row = jobFilterRow(jobs, 'run-old', 1);
    expect(row.picked?.id).toBe('run-old');
    expect(row.more).toBe(1);
  });

  it('ignores a picked job that is gone', () => {
    expect(jobFilterRow(jobs, 'nope', 3).picked).toBeNull();
  });
});

describe('search', () => {
  it('matches every word in the title or the project, ignoring case', () => {
    expect(jobMatches(jobs[3]!, 'sync WEB')).toBe(true);
    expect(jobMatches(jobs[3]!, 'sync readme')).toBe(false);
    expect(jobMatches(jobs[3]!, '  ')).toBe(true);
  });

  it('lists Live then Done, newest first, and drops empty sections', () => {
    expect(jobListSections(jobs, '').map((s) => [s.id, s.jobs.map((j) => j.id)])).toEqual([
      ['live', ['ask', 'run-new', 'run-old']],
      ['done', ['done-new', 'done-old']],
    ]);
    expect(jobListSections(jobs, 'sync').map((s) => [s.id, s.jobs.map((j) => j.id)])).toEqual([
      ['live', ['run-new']],
      ['done', ['done-old']],
    ]);
    expect(jobListSections(jobs, 'readme').map((s) => s.id)).toEqual(['done']);
    expect(jobListSections(jobs, 'zzz')).toEqual([]);
  });
});

describe('jobListKey', () => {
  const ids = ['a', 'b', 'c'];
  it('moves the highlight and wraps', () => {
    expect(jobListKey('ArrowDown', ids, null)).toEqual({ highlight: 'a' });
    expect(jobListKey('ArrowDown', ids, 'c')).toEqual({ highlight: 'a' });
    expect(jobListKey('ArrowUp', ids, 'a')).toEqual({ highlight: 'c' });
    expect(jobListKey('End', ids, 'a')).toEqual({ highlight: 'c' });
    expect(jobListKey('Home', ids, 'c')).toEqual({ highlight: 'a' });
  });
  it('picks the highlighted job on Enter, and leaves other keys to the field', () => {
    expect(jobListKey('Enter', ids, 'b')).toEqual({ pick: 'b' });
    expect(jobListKey('Enter', ids, null)).toBeNull();
    expect(jobListKey('x', ids, 'b')).toBeNull();
    expect(jobListKey('ArrowDown', [], null)).toBeNull();
  });
});

describe('jobStatusWord', () => {
  it('says To review for a finished job, and Follow-up once read with work pending', () => {
    expect(jobStatusWord({ state: 'review', status: 'unread' })).toBe('To review');
    expect(jobStatusWord({ state: 'review', status: 'unread', followUp: true })).toBe('To review');
    expect(jobStatusWord({ state: 'review', status: 'idle' })).toBe('To review');
    expect(jobStatusWord({ state: 'review', status: 'idle', followUp: true })).toBe('Follow-up');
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
