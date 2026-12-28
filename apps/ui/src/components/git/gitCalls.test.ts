import { describe, expect, it } from 'vitest';
import type { Contract, RpcClient } from '@seshboard/protocol/client';
import { checksOfNow, gitHere, gitThere, keepsStatus, failedText, openFrom } from './gitCalls.ts';

/** A client that notes what is asked, and can send an event. */
function fake() {
  const asked: unknown[] = [];
  let send: (payload: unknown) => void = () => {};
  const client = {
    call: async (method: string, params: unknown) => (asked.push([method, params]), { terminalId: 't1' }),
    on: (_name: string, listener: typeof send) => ((send = listener), () => {}),
  } as unknown as RpcClient<Contract>;
  return { asked, client, send: (payload: unknown) => send(payload) };
}

describe('checksOfNow', () => {
  it('leaves out a late answer about the pull request before', () => {
    expect(checksOfNow(8, 7, 8)).toBe(true);
    expect(checksOfNow(7, 7, 8)).toBe(false);
    // No checks yet: it is about the one that was asked for.
    expect(checksOfNow(null, 7, 7)).toBe(true);
    expect(checksOfNow(null, 7, 8)).toBe(false);
  });
});

describe('failedText', () => {
  it('does not call a step without an answer failed', () => {
    const lost = Object.assign(new Error('timed out'), { code: 'TIMEOUT' });
    expect(failedText('push on Studio Mac', lost)).toMatch(/^Asked to push on Studio Mac, but no answer came\. It may have gone through/);
    expect(failedText('read the logs', lost, false)).toBe("Couldn't read the logs: timed out");
    expect(failedText('push', new Error('No upstream'))).toBe("Couldn't push: No upstream");
  });
});

describe('openFrom', () => {
  it('lets the other computer’s localhost page open there first, and shows any other as it is', () => {
    const shown: string[] = [];
    const there = { openPage: (url: string, show: (url: string) => void) => url.startsWith('http://localhost') && (show('http://localhost:4001/'), true) };
    openFrom(there, 'http://localhost:3000/', (url) => shown.push(url));
    openFrom(there, 'https://github.com/o/r/pull/1', (url) => shown.push(url));
    openFrom(undefined, 'http://localhost:3000/', (url) => shown.push(url));
    expect(shown).toEqual(['http://localhost:4001/', 'https://github.com/o/r/pull/1', 'http://localhost:3000/']);
  });
});

describe('the git button’s requests', () => {
  it('go to the session’s computer by its id, never with a folder', async () => {
    const { asked, client, send } = fake();
    const git = gitThere(client, { computerId: 'pc', sessionId: 's1' });
    await git.call('git.sync', { action: 'pull' });
    expect(asked).toEqual([['computers.call', { computerId: 'pc', method: 'git.sync', params: { action: 'pull', sessionId: 's1' } }]]);
    expect(git.terminal('t1')).toBe('remote:pc:t1');
    // Another computer's pull request is not this one's.
    const heard: unknown[] = [];
    git.onPr((progress) => heard.push(progress.jobId));
    send({ computerId: 'other', name: 'git.pr', payload: { jobId: 'a' } });
    send({ computerId: 'pc', name: 'git.pr', payload: { jobId: 'b' } });
    expect(heard).toEqual(['b']);
  });

  it('are the app’s own for a session here, with its folder and the project’s base', async () => {
    const { asked, client, send } = fake();
    const git = gitHere(client, 's1', '/repo', 'dev');
    expect(await git.call('git.status', {})).toEqual({ status: { terminalId: 't1' }, readOnly: false });
    await git.call('git.prDraft', { base: 'main' });
    expect(asked).toEqual([
      ['worktree.status', { cwd: '/repo' }],
      ['git.prDraft', { base: 'main', sessionId: 's1', cwd: '/repo', projectBase: 'dev' }],
    ]);
    expect(git.terminal('t1')).toBe('t1');
    const heard: unknown[] = [];
    git.onPr((progress) => heard.push(progress.jobId));
    send({ jobId: 'a' });
    expect(heard).toEqual(['a']);
  });

  it('leave the button as it is while its computer isn’t reached, not when git says no', () => {
    expect(keepsStatus({ code: 'UNAVAILABLE' }, true)).toBe(true);
    expect(keepsStatus({ code: 'TIMEOUT' }, true)).toBe(true);
    expect(keepsStatus({ code: 'GIT_FAILED' }, true)).toBe(false);
    expect(keepsStatus({ code: 'NOT_FOUND' }, true)).toBe(false);
    expect(keepsStatus({ code: 'TIMEOUT' }, false)).toBe(false);
  });
});
