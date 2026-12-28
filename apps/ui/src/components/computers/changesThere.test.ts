import { describe, expect, it } from 'vitest';
import { REMOTE_FEATURE_CHANGES_EDIT, type Computer } from '@seshboard/protocol/client';
import { commitListed, commitNote, editsChanges, newestAnswer, stagedCommits } from './changesThere.ts';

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

  it('is not unsure after a clear no, unless it was before', async () => {
    const commit = stagedCommits();
    const asked: boolean[] = [];
    const fail = (code: string) => expect(commit([{ staged: false }], (staged) => (asked.push(staged), Promise.reject(Object.assign(new Error(code), { code }))))).rejects.toThrow(code);
    await fail('SESSION_BUSY');
    await fail('UNAVAILABLE');
    await fail('CHANGED');
    await fail('DISCONNECTED');
    await fail('SESSION_BUSY');
    await fail('TIMEOUT');
    // It looked there: nothing was staged.
    await fail('NOTHING_TO_COMMIT');
    await fail('TIMEOUT');
    expect(asked).toEqual([false, false, false, false, true, true, true, false]);
  });
});

describe('commitListed', () => {
  const read = async () => ({ files: [{ staged: true }], branch: 'read' });
  const commit = async (params: { staged?: boolean; branch: string | null }) => params;

  it('goes by the list on screen, or reads it first without one', async () => {
    expect(await commitListed(computer(), stagedCommits(), { files: [{ staged: false }], branch: 'shown' }, read, commit)).toEqual({ staged: false, branch: 'shown' });
    expect(await commitListed(computer(), stagedCommits(), null, read, commit)).toEqual({ staged: true, branch: 'read' });
  });

  it('says nothing about staged files to an older Seshboard', async () => {
    expect(await commitListed(computer({ features: [] }), stagedCommits(), null, read, commit)).toEqual({ branch: 'read' });
  });
});

describe('newestAnswer', () => {
  it('leaves out a slow answer to an earlier question, and any after drop', async () => {
    const read = newestAnswer();
    const got: string[] = [];
    const ask = () => {
      let resolve!: (text: string) => void, reject!: (error: Error) => void;
      read.ask(new Promise<string>((res, rej) => ([resolve, reject] = [res, rej])), (text) => got.push(text), (e) => got.push(`failed: ${e.message}`));
      return { resolve, reject };
    };
    const first = ask();
    const second = ask();
    second.resolve('second');
    await new Promise((resolve) => setTimeout(resolve));
    first.reject(new Error('first'));
    const third = ask();
    third.reject(new Error('third'));
    await new Promise((resolve) => setTimeout(resolve));
    const fourth = ask();
    read.drop();
    fourth.resolve('fourth');
    await new Promise((resolve) => setTimeout(resolve));
    expect(got).toEqual(['second', 'failed: third']);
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
