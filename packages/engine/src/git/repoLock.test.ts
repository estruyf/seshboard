import { describe, expect, it } from 'vitest';
import { gitFailure } from './gitChanges.ts';
import { isGitLockError, withRepoLock } from './repoLock.ts';

const later = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('withRepoLock', () => {
  it('runs the changes of one repository one at a time, in order, and other repositories meanwhile', async () => {
    const log: string[] = [];
    const change = (root: string, name: string, ms: number) =>
      withRepoLock(root, async () => {
        log.push(`${name} start`);
        await later(ms);
        log.push(`${name} end`);
        return name;
      });
    const results = await Promise.all([change('/r/a', 'a1', 30), change('/r/a', 'a2', 5), change('/r/b', 'b1', 5)]);
    expect(results).toEqual(['a1', 'a2', 'b1']);
    // a2 waits for a1; b1 doesn't wait for either.
    expect(log.indexOf('a2 start')).toBeGreaterThan(log.indexOf('a1 end'));
    expect(log.indexOf('b1 start')).toBeLessThan(log.indexOf('a1 end'));
  });

  it('goes on after a change that failed', async () => {
    const failed = withRepoLock('/r/c', async () => {
      throw new Error('fatal: no');
    });
    const next = withRepoLock('/r/c', async () => 'ok');
    await expect(failed).rejects.toThrow('fatal: no');
    await expect(next).resolves.toBe('ok');
  });
});

describe('isGitLockError', () => {
  it('knows git’s lock file errors', () => {
    expect(isGitLockError("fatal: Unable to create '/r/.git/index.lock': File exists.")).toBe(true);
    expect(isGitLockError('error: could not lock config file .git/config: File exists')).toBe(true);
    expect(isGitLockError("error: cannot lock ref 'refs/heads/main': Unable to create '/r/.git/refs/heads/main.lock': File exists.")).toBe(true);
    expect(isGitLockError("fatal: invalid reference: main")).toBe(false);
  });
});

describe('gitFailure', () => {
  const args = ['worktree', 'add', '--quiet', '/r/.claude/worktrees/w', 'main'];
  const failed = { killed: false, signal: null, code: 128, message: 'Command failed: git worktree add --quiet /r/.claude/worktrees/w main\n' };

  it('says what git printed', () => {
    expect(gitFailure(args, "fatal: invalid reference: main\n", failed, 20_000)).toBe('fatal: invalid reference: main');
  });

  it('says git ran out of time, which git never prints', () => {
    expect(gitFailure(args, '', { killed: true, signal: 'SIGTERM', code: null, message: 'Command failed: git worktree add' }, 20_000)).toBe('git worktree add took longer than 20s and was stopped.');
    expect(gitFailure(args, 'Updating files: 40%', { killed: true, signal: 'SIGTERM', code: null, message: 'Command failed' }, 120_000)).toBe('Updating files: 40%\ngit worktree add took longer than 120s and was stopped.');
  });

  it('leaves the login out of a remote written with one', () => {
    expect(gitFailure(['fetch', 'origin'], "fatal: repository 'https://me:ghp_secret@github.com/o/r.git/' not found", failed, 20_000)).toBe("fatal: repository 'https://github.com/o/r.git/' not found");
    expect(gitFailure(['fetch', 'origin'], 'fatal: Could not read from remote repository git@github.com:o/r.git', failed, 20_000)).toBe('fatal: Could not read from remote repository git@github.com:o/r.git');
  });

  it('says the exit code when git printed nothing, never only that a command failed', () => {
    expect(gitFailure(args, '', failed, 20_000)).toBe('git worktree add failed with exit code 128 and printed nothing.');
  });
});
