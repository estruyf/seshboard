import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { git } from '../git/gitChanges.ts';
import { folderInstead, moveNotice, repositoryOf, sameRepository } from './folderMove.ts';

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((fn) => fn()));

const temp = (prefix: string) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

/** A repository with one commit, as a session's project. */
async function repository(): Promise<string> {
  const repo = temp('seshboard-folder-move-');
  await git(repo, ['init', '-q', '-b', 'main']);
  writeFileSync(join(repo, 'a.txt'), 'a\n');
  await git(repo, ['add', '.']);
  await git(repo, ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'one']);
  return repo;
}

describe('folderInstead', () => {
  it('takes the main checkout for a worktree under .claude/worktrees that git removed', async () => {
    const repo = await repository();
    const worktree = join(repo, '.claude', 'worktrees', 'keen-falcon');
    await git(repo, ['worktree', 'add', '-q', '-b', 'keen-falcon', worktree]);
    await git(repo, ['worktree', 'remove', worktree]);
    expect(existsSync(worktree)).toBe(false);
    expect(folderInstead(worktree, { home: temp('seshboard-home-') })).toBe(repo);
    // It only looks: the removed folder is never made again.
    expect(existsSync(worktree)).toBe(false);
  });

  it('takes the project for a worktree outside the repository, then the nearest folder above that is still there', async () => {
    const repo = await repository();
    const outside = temp('seshboard-worktrees-');
    const worktree = join(outside, 'feature');
    await git(repo, ['worktree', 'add', '-q', '-b', 'feature', worktree]);
    await git(repo, ['worktree', 'remove', worktree]);
    const home = temp('seshboard-home-');
    expect(folderInstead(worktree, { home, projectRoot: repo })).toBe(repo);
    expect(folderInstead(worktree, { home })).toBe(outside);
    // A project that is gone too counts for nothing.
    expect(folderInstead(join(outside, 'a', 'b'), { home, projectRoot: join(outside, 'gone') })).toBe(outside);
  });

  it('falls back to the home folder when nothing above is there', () => {
    const home = temp('seshboard-home-');
    expect(folderInstead('/gone/deeper', { home, exists: () => false })).toBe(home);
  });
});

describe('sameRepository', () => {
  it('counts the main checkout and its worktrees as one repository, and another repository not', async () => {
    const repo = await repository();
    const worktree = join(repo, '.claude', 'worktrees', 'w1');
    await git(repo, ['worktree', 'add', '-q', '-b', 'w1', worktree]);
    const outside = join(temp('seshboard-worktrees-'), 'w2');
    await git(repo, ['worktree', 'add', '-q', '-b', 'w2', outside]);
    const other = await repository();
    const home = temp('seshboard-home-');
    expect(repositoryOf(worktree, home)).toBe(repo);
    expect(sameRepository(worktree, repo, home)).toBe(true);
    expect(sameRepository(outside, worktree, home)).toBe(true);
    expect(sameRepository(join(repo, 'src'), repo, home)).toBe(true);
    expect(sameRepository(other, repo, home)).toBe(false);
    // A folder outside git is a repository of its own.
    const plain = temp('seshboard-plain-');
    mkdirSync(join(plain, 'sub'));
    expect(sameRepository(plain, repo, home)).toBe(false);
  });
});

describe('moveNotice', () => {
  it('says which folder was removed and where the session runs now', () => {
    expect(moveNotice('/r/.claude/worktrees/w1', '/r', 'removed', 0)).toMatchObject({ type: 'system', message: { content: 'Folder /r/.claude/worktrees/w1 was removed, now running in /r' } });
    expect(moveNotice('/r/.claude/worktrees/w1', '/r', 'asked', 0)).toMatchObject({ message: { content: 'Moved from /r/.claude/worktrees/w1, now running in /r' } });
  });
});
