import { describe, expect, it } from 'vitest';
import { doneKey, jobTouchedAt, readAtOf, readKey } from './companionFollowUp.ts';

describe('when a finished job last changed for you (Done today)', () => {
  const DAY = Date.UTC(2026, 11, 12);

  it('is its last activity until you read it or close it', () => {
    expect(jobTouchedAt({}, 'job', DAY - 3_600_000)).toBe(DAY - 3_600_000);
    expect(jobTouchedAt({}, 'job', null)).toBeNull();
  });

  it('is when you read it, for a job that finished yesterday', () => {
    expect(jobTouchedAt({ [readKey('remote:c:s')]: DAY + 60_000 }, 'remote:c:s', DAY - 3_600_000)).toBe(DAY + 60_000);
    expect(readAtOf({ [readKey('job')]: 5 }, 'job')).toBe(5);
  });

  it('is the latest of its activity, its read and Done', () => {
    expect(jobTouchedAt({ [doneKey('job')]: DAY + 120_000, [readKey('job')]: DAY + 60_000 }, 'job', DAY - 1)).toBe(DAY + 120_000);
  });
});
