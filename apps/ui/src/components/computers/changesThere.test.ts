import { describe, expect, it } from 'vitest';
import { REMOTE_FEATURE_CHANGES_EDIT, type Computer } from '@seshboard/protocol/client';
import { commitCount, commitListed, commitNote, commitsOf, editsChanges, moveCommits, newestAnswer, stagedCommits, stagesFirst, whyNoEdits } from './changesThere.ts';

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
  const asked = async (over: Partial<Computer>, shown: { files: Array<{ staged: boolean }>; branch: string | null } | null) => {
    let params: object = {};
    await commitListed(computer(over), stagedCommits(), shown, read, async (p) => ((params = p), { ok: true }));
    return params;
  };

  it('goes by the list on screen, or reads it first without one', async () => {
    expect(await asked({}, { files: [{ staged: false }], branch: 'shown' })).toEqual({ staged: false, branch: 'shown' });
    expect(await asked({}, null)).toEqual({ staged: true, branch: 'read' });
  });

  it('says nothing about staged files to an older Seshboard', async () => {
    expect(await asked({ features: [] }, null)).toEqual({ branch: 'read' });
  });

  it('says how many files are left, from a list read after the commit', async () => {
    const left = async (ok: boolean, after: () => Promise<{ files: [] | [{ staged: boolean }]; branch: string | null }>) => (await commitListed(computer(), stagedCommits(), { files: [{ staged: false }], branch: 'main' }, after, async () => ({ ok }))).left;
    expect(await left(true, async () => ({ files: [], branch: 'main' }))).toBe(0);
    // Part of it was staged, which the list before doesn't say.
    expect(await left(true, async () => ({ files: [{ staged: false }], branch: 'main' }))).toBe(1);
    expect(await left(true, () => Promise.reject(new Error('gone')))).toBeNull();
    expect(await left(false, async () => ({ files: [], branch: 'main' }))).toBeNull();
  });
});

describe('commitsOf', () => {
  it('still knows of a lost answer when you come back to the session, also after /clear', async () => {
    const asked: boolean[] = [];
    await expect(commitsOf('remote:pc:s1')([{ staged: false }], () => Promise.reject(new Error('timed out')))).rejects.toThrow();
    moveCommits('remote:pc:s1', 'remote:pc:s2');
    for (const row of ['remote:pc:s1', 'remote:pc:s2']) await commitsOf(row)([{ staged: false }], async (staged) => asked.push(staged));
    expect(asked).toEqual([false, true]);
  });
});

describe('stagesFirst', () => {
  const pending = () => {
    let resolve!: () => void, reject!: (error: Error) => void;
    const answer = new Promise<void>((res, rej) => ([resolve, reject] = [res, rej]));
    return { answer, resolve, reject };
  };

  it('lets Commit wait for the files being staged, and says the list is from before until it comes in again', async () => {
    const stages = stagesFirst();
    expect(await stages.settled()).toBe(false);
    const one = pending();
    void stages.stage(one.answer);
    // A list asked for before.
    stages.listed();
    let settled: boolean | null = null;
    const waiting = stages.settled().then((stale) => (settled = stale));
    await new Promise((resolve) => setTimeout(resolve));
    expect(settled).toBeNull();
    const two = pending();
    void stages.stage(two.answer);
    one.resolve();
    await new Promise((resolve) => setTimeout(resolve));
    expect(settled).toBeNull();
    two.resolve();
    await waiting;
    expect(settled).toBe(true);
    expect(await stages.settled()).toBe(true);
    stages.listed();
    expect(await stages.settled()).toBe(false);
  });

  it('goes by a new list also when it came in while Commit waited, as what Commit saw is from before', async () => {
    const stages = stagesFirst();
    const one = pending();
    void stages.stage(one.answer).then(() => stages.listed());
    const waiting = stages.settled();
    one.resolve();
    expect(await waiting).toBe(true);
    expect(await stages.settled()).toBe(false);
  });

  it('stops the commit that waits when a file could not be staged, not a later one', async () => {
    const stages = stagesFirst();
    const one = pending();
    stages.stage(one.answer).catch(() => {});
    const waiting = stages.settled();
    one.reject(new Error('index.lock'));
    await expect(waiting).rejects.toThrow('Nothing is committed, as the files could not be staged: index.lock');
    expect(await stages.settled()).toBe(true);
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
    const some = [{ staged: true }, { staged: false }, { staged: false }];
    expect(commitNote(computer(), some)).toContain('Commits only what is staged on Studio Mac: 1 of 3 files.');
    expect(commitNote(computer({ features: [] }), some)).toContain('every change');
    expect([commitCount(computer(), some), commitCount(computer({ features: [] }), some), commitCount(computer(), [{ staged: false }])]).toEqual([1, 3, 1]);
  });

  it('say why files can’t be staged or reverted', () => {
    expect(whyNoEdits(computer())).toBeNull();
    expect(whyNoEdits(computer({ state: 'offline', access: 'sessions' }))).toBeNull();
    expect(whyNoEdits(computer({ access: 'sessions' }))).toContain('Full access on Studio Mac');
    expect(whyNoEdits(computer({ access: 'sessions', features: [] }))).toContain('Update Seshboard on Studio Mac');
  });
});
