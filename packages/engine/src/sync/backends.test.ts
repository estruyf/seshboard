import { describe, expect, it } from 'vitest';
import { pathInside } from '@seshboard/protocol';
import { gitProblem, repoVisibility, type GitRunner } from './backends.ts';
import { fromProjectRef, toProjectRef } from './seshboardItems.ts';
import { copyBase } from './syncStore.ts';

describe('Git for sync', () => {
  it('tells offline from a sign-in problem', () => {
    expect(gitProblem(new Error('fatal: unable to access \'https://github.com/a/b.git/\': Could not resolve host: github.com'))).toMatchObject({ offline: true, signIn: false });
    expect(gitProblem(new Error('fatal: could not read Username for \'https://github.com\': terminal prompts disabled'))).toMatchObject({ offline: false, signIn: true });
    expect(gitProblem(new Error('git@github.com: Permission denied (publickey).'))).toMatchObject({ signIn: true });
    expect(gitProblem(new Error('remote: Repository not found.'))).toMatchObject({ offline: false, signIn: false, message: expect.stringMatching(/isn’t there/) });
  });

  it('calls a repository public only when it answers without any sign-in', async () => {
    const calls: string[][] = [];
    const answers = (ok: boolean): GitRunner => async (_cwd, args) => {
      calls.push(args);
      if (!ok) throw new Error('fatal: could not read Username: terminal prompts disabled');
      return 'abc\tHEAD\n';
    };
    expect(await repoVisibility('git@github.com:acme/app.git', { git: answers(true), gh: null, cwd: '/tmp' })).toBe('public');
    // Over https with every credential helper turned off, whatever the remote's own form.
    expect(calls[0]).toEqual(['-c', 'credential.helper=', 'ls-remote', '--quiet', 'https://github.com/acme/app.git', 'HEAD']);
    expect(await repoVisibility('https://github.com/acme/private', { git: answers(false), gh: null, cwd: '/tmp' })).toBe('private');
    expect(await repoVisibility('/srv/git/sync.git', { git: answers(true), gh: null, cwd: '/tmp' })).toBe('local');
  });
});

describe('the sync location', () => {
  it('knows a cloud drive’s second copy of a file', () => {
    const has = (name: string) => name === 'abc.json';
    expect(copyBase('abc (Elio’s MacBook conflicted copy 2026-11-28).json', has)).toBe('abc.json');
    expect(copyBase('abc 2.json', has)).toBe('abc.json');
    expect(copyBase('abc (1).json', has)).toBe('abc.json');
    expect(copyBase('abd 2.json', has)).toBeNull();
  });

  it('writes a folder in a synced entry by project id, read back on a Mac and on Windows', () => {
    const mac = { idOf: (path: string) => (pathInside(path, '/Users/me/acme') !== null ? { projectId: 'github.com/acme/app', rest: pathInside(path, '/Users/me/acme')! } : null) };
    const ref = toProjectRef('/Users/me/acme/.claude/worktrees/x', mac);
    expect(ref).toBe('seshboard-project:github.com%2Facme%2Fapp/.claude/worktrees/x');
    expect(toProjectRef('/Users/me/elsewhere', mac)).toBeNull();
    const windows = { pathOf: (id: string) => (id === 'github.com/acme/app' ? 'C:\\Users\\me\\src\\acme' : null) };
    expect(fromProjectRef(ref!, windows)).toBe('C:\\Users\\me\\src\\acme\\.claude\\worktrees\\x');
    expect(fromProjectRef('seshboard-project:github.com%2Fother%2Frepo', windows)).toBeNull();
    // From Windows to a Mac: the folder inside is written with /.
    const win = { idOf: (path: string) => (pathInside(path, 'C:\\src\\acme') !== null ? { projectId: 'github.com/acme/app', rest: pathInside(path, 'C:\\src\\acme')! } : null) };
    expect(fromProjectRef(toProjectRef('C:\\src\\acme\\apps\\web', win)!, { pathOf: () => '/Users/me/acme' })).toBe('/Users/me/acme/apps/web');
  });
});
