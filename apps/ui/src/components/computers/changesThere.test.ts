import { describe, expect, it } from 'vitest';
import { REMOTE_FEATURE_CHANGES_EDIT, type Computer } from '@seshboard/protocol/client';
import { commitNote, editsChanges, stagedCommits } from './changesThere.ts';

const computer = (over: Partial<Computer> = {}) => ({ name: 'Studio Mac', state: 'connected', access: 'full', features: [REMOTE_FEATURE_CHANGES_EDIT], ...over }) as Computer;

describe('stagedCommits', () => {
  it('takes staged files only after an answer that never came, until one does', async () => {
    const commit = stagedCommits();
    const asked: boolean[] = [];
    const answer = (staged: boolean) => (asked.push(staged), Promise.resolve());
    await commit([{ staged: false }], answer);
    await expect(commit([{ staged: true }, { staged: false }], (staged) => (asked.push(staged), Promise.reject(new Error('timed out'))))).rejects.toThrow('timed out');
    await commit([{ staged: false }], answer);
    await expect(commit([{ staged: false }], (staged) => (asked.push(staged), Promise.reject(new Error('timed out'))))).rejects.toThrow('timed out');
    await commit([{ staged: false }], answer);
    await commit([{ staged: false }], answer);
    expect(asked).toEqual([false, true, true, false, true, false]);
  });
});

describe('Changes of a session on another computer', () => {
  it('can be staged and reverted only while it is connected and gives Full access', () => {
    expect(editsChanges(computer())).toBe(true);
    for (const over of [{ access: 'sessions' }, { access: null }, { features: [] }, { state: 'offline' }] as Array<Partial<Computer>>) expect(editsChanges(computer(over))).toBe(false);
  });

  it('say what Commit takes: an older Seshboard commits everything', () => {
    expect(commitNote(computer({ access: 'sessions' }))).toContain('what is staged on Studio Mac');
    expect(commitNote(computer({ features: [] }))).toBe('Commits every change on Studio Mac. It doesn’t push.');
  });
});
