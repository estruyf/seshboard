import { describe, expect, it } from 'vitest';
import type { CatchUp } from '@seshboard/protocol/client';
import { doneAtOf, doneKey, followUpOf, jobReviewOf, readThrough } from './jobReview.ts';

const card = (kind: CatchUp['need']['kind'], title: string, state: CatchUp['state'] = 'finished') => ({ state, need: { kind, title, text: '' } });
const base = { looseEnds: [], catchUp: null, doneAt: null, updatedAt: 100 };

describe('followUpOf: what a job still has pending', () => {
  it('finds uncommitted changes in its worktree, with Commit…', () => {
    expect(followUpOf({ ...base, looseEnds: [{ kind: 'uncommitted', files: 3 }] })).toEqual({ kind: 'uncommitted', label: 'Uncommitted changes', action: 'commit', actionLabel: 'Commit…' });
  });

  it('finds commits on its branch that no remote has, with Create PR…', () => {
    expect(followUpOf({ ...base, looseEnds: [{ kind: 'unpushed', commits: 2 }] })).toEqual({ kind: 'unpushed', label: 'Not pushed', action: 'create-pr', actionLabel: 'Create PR…' });
  });

  it('takes the session’s own next step', () => {
    expect(followUpOf({ ...base, catchUp: card('commit', 'Commit the changes') })).toMatchObject({ kind: 'next', label: 'Next: commit the changes', action: 'commit' });
    expect(followUpOf({ ...base, catchUp: card('review', 'Review the changes') })).toMatchObject({ kind: 'next', label: 'Next: review the changes', action: 'open', actionLabel: 'Open session' });
  });

  it('finds a question back to you in its last message, before anything else', () => {
    expect(followUpOf({ ...base, looseEnds: [{ kind: 'uncommitted', files: 1 }], catchUp: card('reply', 'Answer Claude’s question') })).toEqual({ kind: 'question', label: 'Next: answer Claude’s question', action: 'open', actionLabel: 'Open session' });
  });

  it('puts git first over a next step that says the same', () => {
    expect(followUpOf({ ...base, looseEnds: [{ kind: 'unpushed', commits: 1 }], catchUp: card('commit', 'Commit the changes') })?.kind).toBe('unpushed');
  });

  it('has nothing pending for a clean finish, a failing check alone or a briefing still waiting', () => {
    expect(followUpOf(base)).toBeNull();
    expect(followUpOf({ ...base, catchUp: card('none', 'Nothing to do') })).toBeNull();
    expect(followUpOf({ ...base, looseEnds: [{ kind: 'checks-failing', pr: 4, failed: 1 }] })).toBeNull();
    expect(followUpOf({ ...base, catchUp: card('question', 'Answer', 'waiting') })).toBeNull();
  });

  it('drops Not pushed and a stale next step once its pull request merged, but keeps uncommitted changes and a question', () => {
    expect(followUpOf({ ...base, merged: true, looseEnds: [{ kind: 'unpushed', commits: 2 }] })).toBeNull();
    expect(followUpOf({ ...base, merged: true, catchUp: card('commit', 'Open a pull request') })).toBeNull();
    expect(followUpOf({ ...base, merged: true, looseEnds: [{ kind: 'uncommitted', files: 1 }] })?.kind).toBe('uncommitted');
    expect(followUpOf({ ...base, merged: true, catchUp: card('reply', 'Answer Claude’s question') })?.kind).toBe('question');
  });

  it('lets Done close it on purpose, until something new happens in it', () => {
    const pending = { ...base, looseEnds: [{ kind: 'uncommitted' as const, files: 1 }] };
    expect(followUpOf({ ...pending, doneAt: 100 })).toBeNull();
    expect(followUpOf({ ...pending, doneAt: 100, updatedAt: 150 })?.kind).toBe('uncommitted');
  });
});

describe('jobReviewOf: To review, then Done today or Follow-up', () => {
  const step = followUpOf({ ...base, looseEnds: [{ kind: 'uncommitted', files: 1 }] });

  it('puts a finished, unread job in To review', () => {
    expect(jobReviewOf('unread', false, null)).toBe('to-review');
    expect(jobReviewOf('unread', false, step)).toBe('to-review');
  });

  it('keeps it there while it is open and read, and lets it go to Done today once you leave', () => {
    expect(jobReviewOf('idle', true, null)).toBe('to-review');
    expect(jobReviewOf('idle', false, null)).toBeNull();
  });

  it('keeps a read job with work pending as a follow-up', () => {
    expect(jobReviewOf('idle', false, step)).toBe('follow-up');
    expect(jobReviewOf(null, false, step)).toBe('follow-up');
  });

  it('leaves a job that works, waits on you or failed to its own group', () => {
    for (const status of ['running', 'background', 'needs-you', 'error'] as const) expect(jobReviewOf(status, true, step)).toBeNull();
  });

  it('closes a job whose session is marked Done, unread, held or with work pending, but not one that works again', () => {
    expect(jobReviewOf('unread', false, step, true)).toBe('done');
    expect(jobReviewOf('idle', true, step, true)).toBe('done');
    expect(jobReviewOf(null, false, step, true)).toBe('done');
    // A message after Done brings it back: it works, so its own group shows it.
    expect(jobReviewOf('running', false, null, true)).toBeNull();
  });
});

describe('Done in the seen map', () => {
  it('keeps when you closed a job beside what you have seen', () => {
    expect(doneAtOf({ job: 40, [doneKey('job')]: 90 }, 'job')).toBe(90);
    expect(doneAtOf({ job: 40 }, 'job')).toBeNull();
  });
});

describe('readThrough: up to when you read a job’s session', () => {
  it('reads all of a finished session that is not unread, and up to the last view otherwise', () => {
    expect(readThrough('idle', null)).toBe(Number.POSITIVE_INFINITY);
    expect(readThrough(null, 5)).toBe(Number.POSITIVE_INFINITY);
    expect(readThrough('unread', 5)).toBe(5);
    expect(readThrough('running', 7)).toBe(7);
    expect(readThrough('unread', null)).toBeNull();
    expect(readThrough(undefined, undefined)).toBeNull();
  });
});
