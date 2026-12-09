import { describe, expect, it } from 'vitest';
import { fitChips, jobChips, jobGroups, type JobItem } from './companionJobList.ts';

const now = new Date(2026, 11, 8, 15, 0).getTime();
const hour = 60 * 60_000;
const job = (id: string, status: JobItem['status'], at = now - hour, title = id): JobItem => ({ id, title, project: '/p/seshboard', status, at });

const jobs = [
  job('run-old', 'running', now - 3 * hour),
  job('asks', 'needs-you', now - 2 * hour),
  job('run-new', 'running', now - hour),
  job('review', 'unread', now - 4 * hour),
  ...Array.from({ length: 8 }, (_, i) => job(`done-${i}`, 'idle', now - (i + 1) * 60_000, `Done job ${i}`)),
  job('yesterday', 'idle', now - 20 * hour, 'Sync push fails'),
  job('last-week', null, now - 9 * 24 * hour),
];

describe('jobChips', () => {
  it('gives chips only to live jobs, Needs you before Running', () => {
    const row = jobChips(jobs, null, 10);
    expect(row.chips.map((j) => j.id)).toEqual(['review', 'asks', 'run-new', 'run-old']);
    expect(row).toMatchObject({ picked: null, folded: 0, total: jobs.length });
  });

  it('folds the last live chips into Jobs ▾ when they don’t fit', () => {
    const row = jobChips(jobs, null, 2);
    expect(row.chips.map((j) => j.id)).toEqual(['review', 'asks']);
    expect(row.folded).toBe(2);
    expect(jobChips(jobs, null, 0)).toMatchObject({ chips: [], folded: 4 });
  });

  it('adds a picked done job as a chip of its own, in one of the slots', () => {
    const row = jobChips(jobs, 'done-3', 3);
    expect(row.picked?.id).toBe('done-3');
    expect(row.chips.map((j) => j.id)).toEqual(['review', 'asks']);
    expect(row.folded).toBe(2);
  });

  it('keeps a picked live job on its own chip, and gives one folded away a chip', () => {
    expect(jobChips(jobs, 'asks', 3)).toMatchObject({ picked: null });
    const folded = jobChips(jobs, 'run-old', 2);
    expect(folded.picked?.id).toBe('run-old');
    expect(folded.chips.map((j) => j.id)).toEqual(['review']);
  });

  it('ignores a picked job it doesn’t know', () => {
    expect(jobChips(jobs, 'gone', 10).picked).toBeNull();
  });
});

describe('fitChips', () => {
  it('counts the chips that fit, with the gaps between them', () => {
    expect(fitChips([100, 120, 80], 400, 8)).toBe(3);
    expect(fitChips([100, 120, 80], 230, 8)).toBe(2);
    expect(fitChips([100, 120, 80], 99, 8)).toBe(0);
    expect(fitChips([], 50, 8)).toBe(0);
  });
});

describe('jobGroups', () => {
  it('groups by state with counts, Done today cut after five and Earlier folded', () => {
    const groups = jobGroups(jobs, '', now);
    expect(groups.map((g) => [g.id, g.jobs.length, g.first, g.more])).toEqual([
      ['needs-you', 2, 2, null],
      ['running', 2, 2, null],
      ['done-today', 8, 5, 'Show 3 more'],
      ['earlier', 2, 0, 'Earlier · 2'],
    ]);
    expect(groups[2]!.jobs.slice(0, 2).map((j) => j.id)).toEqual(['done-0', 'done-1']);
  });

  it('says This week when Earlier holds only this week’s jobs', () => {
    expect(jobGroups([job('yesterday', 'idle', now - 20 * hour)], '', now)[0]!.more).toBe('This week · 1');
  });

  it('leaves out empty groups', () => {
    expect(jobGroups([job('only', 'running')], '', now).map((g) => g.id)).toEqual(['running']);
    expect(jobGroups([], '', now)).toEqual([]);
  });

  it('finds jobs by title as you type, every match shown', () => {
    const groups = jobGroups(jobs, 'sync PUSH', now);
    expect(groups.map((g) => [g.id, g.jobs.map((j) => j.id), g.first, g.more])).toEqual([['earlier', ['yesterday'], 1, null]]);
    expect(jobGroups(jobs, 'done job', now)[0]).toMatchObject({ id: 'done-today', first: 8, more: null });
  });
});
