import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { baseBranch, commitAll, countNewLines, fileDiff, git, insideRepo, listBranches, listChanges, removeWorktree, revert, setProjectDefaultBranch, stage, stageForCommit, switchBranch, syncCommand, updateCheckout, worktreeStatus } from './gitChanges.ts';

let repo: string;
const write = (path: string, text: string) => writeFileSync(join(repo, path), text);
const run = (...args: string[]) => git(repo, args);

beforeEach(async () => {
  repo = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-git-')));
  await run('init', '-q', '-b', 'main');
  await run('config', 'user.email', 'test@example.com');
  await run('config', 'user.name', 'Test');
  // Files come back as written, whatever the user's global config says (Git for Windows turns this on).
  await run('config', 'core.autocrlf', 'false');
  write('a.txt', 'one\ntwo\n');
  write('b.txt', 'keep\n');
  await run('add', '.');
  await run('commit', '-qm', 'initial');
});

afterEach(() => rmSync(repo, { recursive: true, force: true }));

/** Reverts, and returns what went to the Trash with what was in it then. */
async function reverted(paths: string[]): Promise<Record<string, string>> {
  const trashed: Record<string, string> = {};
  await revert(repo, paths, async (files) => {
    for (const file of files) {
      trashed[relative(repo, file).split(sep).join('/')] = readFileSync(file, 'utf8');
      rmSync(file);
    }
  });
  return trashed;
}

describe('listChanges', () => {
  // Git for Windows leaves these out without a word unless core.longpaths is on.
  it('lists a new file whose path is longer than Windows\' 260 characters', async () => {
    const deep = Array.from({ length: 12 }, (_, i) => `folder-with-a-long-name-${i}`).join('/');
    mkdirSync(join(repo, deep), { recursive: true });
    write(`${deep}/file.txt`, 'x\n');
    expect(join(repo, deep, 'file.txt').length).toBeGreaterThan(260);
    expect((await listChanges(repo, 'uncommitted')).files.map((f) => f.path)).toEqual([`${deep}/file.txt`]);
  });

  it('lists uncommitted changes with line counts, staging and new files', async () => {
    write('a.txt', 'one\nTWO\nthree\n');
    write('new.txt', 'hello\nworld\n');
    rmSync(join(repo, 'b.txt'));
    await run('add', 'a.txt');
    const changes = await listChanges(repo, 'uncommitted');
    expect(changes.branch).toBe('main');
    expect(changes.files).toEqual([
      { path: 'a.txt', status: 'modified', additions: 2, deletions: 1, staged: true },
      { path: 'b.txt', status: 'deleted', additions: 0, deletions: 1, staged: false },
      { path: 'new.txt', status: 'untracked', additions: 2, deletions: 0, staged: false },
    ]);
  });

  it('compares a branch with where it left main, commits and uncommitted work together', async () => {
    await run('checkout', '-qb', 'feature');
    write('a.txt', 'one\ntwo\nthree\n');
    await run('commit', '-qam', 'more');
    write('b.txt', 'changed\n');
    expect(await baseBranch(repo)).toBe('main');
    const changes = await listChanges(repo, 'branch');
    expect(changes.baseBranch).toBe('main');
    expect(changes.files.map((f) => [f.path, f.status, f.additions, f.deletions])).toEqual([
      ['a.txt', 'modified', 1, 0],
      ['b.txt', 'modified', 1, 1],
    ]);
  });
});

describe('baseBranch', () => {
  afterEach(() => setProjectDefaultBranch(() => null));

  it("prefers the project's own default branch while it exists, else the usual one", async () => {
    await run('branch', 'dev');
    setProjectDefaultBranch((cwd) => (cwd === repo ? 'dev' : null));
    expect(await baseBranch(repo)).toBe('dev');
    setProjectDefaultBranch(() => 'gone');
    expect(await baseBranch(repo)).toBe('main');
  });
});

describe('fileDiff, stage and revert', () => {
  it('diffs tracked and new files', async () => {
    write('a.txt', 'one\nTWO\n');
    write('new.txt', 'hi\n');
    expect((await fileDiff(repo, 'uncommitted', 'a.txt')).diff).toContain('-two\n+TWO');
    expect((await fileDiff(repo, 'uncommitted', 'new.txt')).diff).toContain('+hi');
  });

  it('stages, unstages and reverts; new files are handed back for the Trash', async () => {
    write('a.txt', 'changed\n');
    write('new.txt', 'hi\n');
    await stage(repo, ['a.txt', 'new.txt'], true);
    expect((await listChanges(repo, 'uncommitted')).files.every((f) => f.staged)).toBe(true);
    await stage(repo, ['a.txt'], false);
    expect((await listChanges(repo, 'uncommitted')).files.find((f) => f.path === 'a.txt')?.staged).toBe(false);

    expect(await reverted(['a.txt', 'new.txt'])).toEqual({ 'new.txt': 'hi\n' });
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('one\ntwo\n');
    expect((await listChanges(repo, 'uncommitted')).files).toEqual([]);
  });

  describe('reverts nothing new without the Trash', () => {
    const kept = () => readFileSync(join(repo, 'a.txt'), 'utf8');

    it('a new file under the old name of a renamed one', async () => {
      await run('mv', 'a.txt', 'moved.txt');
      write('a.txt', 'new here\n');
      expect(await reverted(['moved.txt'])).toEqual({ 'moved.txt': 'one\ntwo\n', 'a.txt': 'new here\n' });
      expect(kept()).toBe('one\ntwo\n');
    });

    it('a file git no longer tracks', async () => {
      await run('rm', '-q', '--cached', 'a.txt');
      write('a.txt', 'edited\n');
      expect(await reverted(['a.txt'])).toEqual({ 'a.txt': 'edited\n' });
      expect(kept()).toBe('one\ntwo\n');
    });

    it('new files in a folder where a file was, staged or not', async () => {
      rmSync(join(repo, 'a.txt'));
      mkdirSync(join(repo, 'a.txt'));
      write('a.txt/one', '1');
      write('a.txt/two', '2');
      expect(await reverted(['a.txt'])).toEqual({ 'a.txt/one': '1', 'a.txt/two': '2' });
      expect(kept()).toBe('one\ntwo\n');
      rmSync(join(repo, 'a.txt'));
      mkdirSync(join(repo, 'a.txt'));
      write('a.txt/one', '1');
      await run('add', '-A');
      expect(await reverted(['a.txt'])).toEqual({ 'a.txt/one': '1' });
      expect(kept()).toBe('one\ntwo\n');
      expect((await listChanges(repo, 'uncommitted')).files).toEqual([]);
    });

    it('a new file where a folder was, staged or not', async () => {
      mkdirSync(join(repo, 'lib'));
      write('lib/x.txt', 'x');
      await run('add', '.');
      await run('commit', '-qm', 'lib');
      for (const staged of [false, true])
        for (const path of ['lib/x.txt', 'lib']) {
          rmSync(join(repo, 'lib'), { recursive: true });
          write('lib', 'a file now');
          if (staged) await run('add', '-A');
          expect(await reverted([path])).toEqual({ lib: 'a file now' });
          // What was in the folder isn't taken out of the index.
          if (!staged) expect((await run('diff', '--cached', '--name-only')).trim()).toBe('');
          await run('restore', '--source=HEAD', '--staged', '--worktree', '.');
        }
    });

    it('a file whose name changed only in its case comes back under its old name', async () => {
      await run('mv', 'a.txt', 'A.txt');
      expect(await reverted(['A.txt'])).toEqual({ 'A.txt': 'one\ntwo\n' });
      expect(kept()).toBe('one\ntwo\n');
      expect((await listChanges(repo, 'uncommitted')).files).toEqual([]);
    });

    it('a repository in the place of a file, or of the folder it was in: refused', async () => {
      mkdirSync(join(repo, 'lib'));
      write('lib/x.txt', 'x');
      await run('add', '.');
      await run('commit', '-qm', 'lib');
      for (const [path, place] of [['a.txt', 'a.txt'], ['lib/x.txt', 'lib']] as const)
        for (const deep of ['', '/deep']) {
          if (deep && place === 'lib') continue;
          rmSync(join(repo, place), { recursive: true });
          mkdirSync(join(repo, place + deep), { recursive: true });
          await git(join(repo, place + deep), ['init', '-q']);
          write(`${place + deep}/x.txt`, 'its own');
          await expect(reverted([path, 'b.txt'])).rejects.toThrow(`${place + deep} is a repository of its own`);
          expect(readFileSync(join(repo, place + deep, 'x.txt'), 'utf8')).toBe('its own');
          expect(existsSync(join(repo, place + deep, '.git'))).toBe(true);
        }
    });

    it('a new file that has the name but for its case, where the disk ignores that', async () => {
      const ignoresCase = existsSync(join(repo, 'A.TXT'));
      await run('rm', '-q', 'a.txt');
      write('A.TXT', 'another\n');
      expect(Object.values(await reverted(['a.txt']))).toEqual(ignoresCase ? ['another\n'] : []);
      expect(kept()).toBe('one\ntwo\n');
      if (!ignoresCase) expect(readFileSync(join(repo, 'A.TXT'), 'utf8')).toBe('another\n');
    });

    it('a folder whose name changed only in its case: each file once', async () => {
      mkdirSync(join(repo, 'Dir'));
      write('Dir/x.txt', 'x');
      await run('add', '.');
      await run('commit', '-qm', 'Dir');
      await run('mv', 'Dir', 'tmp');
      await run('mv', 'tmp', 'dir');
      expect(Object.values(await reverted(['dir/x.txt']))).toEqual(['x']);
      expect(readFileSync(join(repo, 'Dir', 'x.txt'), 'utf8')).toBe('x');
    });

    // Links need a right on Windows that a person seldom has.
    it.skipIf(process.platform === 'win32')('and never a file that is only reached through a link', async () => {
      mkdirSync(join(repo, 'dir'));
      write('dir/x.txt', 'new');
      await run('add', '.');
      renameSync(join(repo, 'dir'), join(repo, 'other'));
      symlinkSync('other', join(repo, 'dir'));
      expect(await reverted(['dir/x.txt'])).toEqual({});
      expect(readFileSync(join(repo, 'other', 'x.txt'), 'utf8')).toBe('new');
      expect((await run('diff', '--cached', '--name-only')).trim()).toBe('');
    });

    it('a new file edited after it was staged, also before the first commit, and a new submodule stays on disk', async () => {
      write('new.txt', 'staged');
      await run('add', 'new.txt');
      write('new.txt', 'edited');
      expect(await reverted(['new.txt'])).toEqual({ 'new.txt': 'edited' });
      mkdirSync(join(repo, 'sub'));
      await git(join(repo, 'sub'), ['init', '-q']);
      await git(join(repo, 'sub'), ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'sub']);
      await run('add', 'sub');
      expect(await reverted(['sub'])).toEqual({});
      expect(existsSync(join(repo, 'sub', '.git'))).toBe(true);
      expect((await run('diff', '--cached', '--name-only')).trim()).toBe('');
      // One HEAD has, with a new commit in it: its folder stays, and nothing is refused.
      await run('add', 'sub');
      await run('commit', '-qm', 'sub');
      await git(join(repo, 'sub'), ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'more']);
      write('b.txt', 'edited');
      expect(await reverted(['sub', 'b.txt'])).toEqual({});
      expect(readFileSync(join(repo, 'b.txt'), 'utf8')).toBe('keep\n');
      await run('update-ref', '-d', 'HEAD');
      expect(await reverted(['a.txt'])).toEqual({ 'a.txt': 'one\ntwo\n' });
    });

    it('and says where the new files are when git stops after that', async () => {
      write('new.txt', 'hi\n');
      write('a.txt', 'edited\n');
      write('.git/index.lock', '');
      await expect(reverted(['a.txt', 'new.txt'])).rejects.toThrow(/index\.lock[\s\S]*The new files are in the Trash already/);
      expect(kept()).toBe('edited\n');
      rmSync(join(repo, '.git', 'index.lock'));
      expect(await reverted(['a.txt'])).toEqual({});
    });

    it('nothing at all when the Trash refuses, or a repository inside this one is named', async () => {
      write('a.txt', 'edited\n');
      write('new.txt', 'hi\n');
      await run('add', 'new.txt');
      await expect(revert(repo, ['a.txt', 'new.txt'], () => Promise.reject(new Error('no Trash')))).rejects.toThrow('no Trash');
      mkdirSync(join(repo, 'nested'));
      await git(join(repo, 'nested'), ['init', '-q']);
      write('nested/x', 'x');
      expect((await listChanges(repo, 'uncommitted')).files.map((f) => f.path)).toEqual(['a.txt', 'nested/', 'new.txt']);
      await expect(reverted(['a.txt', 'new.txt', 'nested/'])).rejects.toThrow('nested/ is a repository of its own');
      expect(kept()).toBe('edited\n');
      expect((await run('diff', '--cached', '--name-only')).trim()).toBe('new.txt');
    });

    it('and takes files in parts, and a staged one that is gone from disk', async () => {
      const names = Array.from({ length: 450 }, (_, i) => `n${i}.txt`);
      // The same text in each, so git writes one object and not 450: on a busy Windows runner that took `git add` past its 20s.
      for (const name of names) write(name, 'new\n');
      await stage(repo, names, true);
      expect((await listChanges(repo, 'uncommitted')).files.filter((f) => f.staged)).toHaveLength(450);
      rmSync(join(repo, 'n0.txt'));
      expect(Object.keys(await reverted(names))).toHaveLength(449);
      expect((await listChanges(repo, 'uncommitted')).files).toEqual([]);
    });
  });

  it('refuses paths outside the repository', async () => {
    expect(() => insideRepo(repo, '../outside.txt')).toThrow();
    expect(() => insideRepo(repo, '/etc/passwd')).toThrow();
    await expect(fileDiff(repo, 'uncommitted', '../x')).rejects.toThrow();
  });

  it('takes paths literally, so a glob character never matches other files', async () => {
    write('ab.txt', 'tracked\n');
    await run('add', 'ab.txt');
    await run('commit', '-qm', 'ab');
    // Windows doesn't allow * in a file name; [b] is a glob that matches ab.txt too.
    const name = process.platform === 'win32' ? 'a[b].txt' : 'a*.txt';
    write(name, 'new\n');
    expect(await reverted([name])).toEqual({ [name]: 'new\n' });
    // ab.txt is untouched and nothing is staged.
    expect((await run('status', '--porcelain=v1', '--untracked-files=no')).trim()).toBe('');
    write(name, 'new\n');
    await stage(repo, [name], true);
    expect((await run('diff', '--cached', '--name-only')).trim()).toBe(name);
  });

  it('brings back a file whose deletion is staged, and shows its diff', async () => {
    await run('rm', '-q', 'b.txt');
    expect((await fileDiff(repo, 'uncommitted', 'b.txt')).diff).toContain('-keep');
    expect(await reverted(['b.txt'])).toEqual({});
    expect(readFileSync(join(repo, 'b.txt'), 'utf8')).toBe('keep\n');
    expect((await listChanges(repo, 'uncommitted')).files).toEqual([]);
  });

  it('undoes a staged rename: the old file comes back and the new one goes to the Trash', async () => {
    await run('mv', 'a.txt', 'moved.txt');
    expect((await listChanges(repo, 'uncommitted')).files.map((f) => [f.path, f.status])).toEqual([['moved.txt', 'renamed']]);
    expect((await fileDiff(repo, 'uncommitted', 'moved.txt')).diff).toMatch(/rename from a\.txt\nrename to moved\.txt/);
    expect(await reverted(['moved.txt'])).toEqual({ 'moved.txt': 'one\ntwo\n' });
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('one\ntwo\n');
    expect((await listChanges(repo, 'uncommitted')).files).toEqual([]);
  });

  it('lists a worktree rename (intent to add) once, without its old path as another file', async () => {
    await run('mv', 'a.txt', 'moved.txt');
    await run('reset', '-q');
    await run('add', '-N', 'moved.txt');
    const files = (await listChanges(repo, 'uncommitted')).files;
    expect(files.map((f) => [f.path, f.status])).toEqual([['moved.txt', 'renamed']]);
  });

  it('unstages in a repository without commits', async () => {
    const empty = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-git-empty-')));
    try {
      await git(empty, ['init', '-q', '-b', 'main']);
      writeFileSync(join(empty, 'first.txt'), 'x\n');
      await stage(empty, ['first.txt'], true);
      expect((await listChanges(empty, 'uncommitted')).files).toMatchObject([{ path: 'first.txt', status: 'added', staged: true }]);
      await stage(empty, ['first.txt'], false);
      expect((await listChanges(empty, 'uncommitted')).files).toMatchObject([{ path: 'first.txt', status: 'untracked', additions: 1 }]);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  it('ignores diff settings that would break the parsed diff', async () => {
    await run('config', 'diff.external', 'false');
    await run('config', 'color.ui', 'always');
    await run('config', 'diff.suppressBlankEmpty', 'true');
    write('a.txt', 'one\n\ntwo\nthree\n');
    await run('commit', '-qam', 'blank line');
    write('a.txt', 'one\n\ntwo\nTHREE\n');
    const { diff } = await fileDiff(repo, 'uncommitted', 'a.txt');
    expect(diff).not.toContain('\u001b[');
    // The blank context line keeps its leading space.
    expect(diff).toContain(' one\n \n two\n-three\n+THREE\n');
    expect((await listChanges(repo, 'uncommitted')).files).toMatchObject([{ path: 'a.txt', additions: 1, deletions: 1 }]);
  });

  it('counts the lines of new files like git does', async () => {
    write('two.txt', 'a\nb\n');
    write('open.txt', 'a\nb');
    write('empty.txt', '');
    writeFileSync(join(repo, 'bin.dat'), Buffer.from([1, 0, 2, 10, 3]));
    expect((await countNewLines(join(repo, 'two.txt'))).lines).toBe(2);
    expect((await countNewLines(join(repo, 'open.txt'))).lines).toBe(2);
    expect((await countNewLines(join(repo, 'empty.txt'))).lines).toBe(0);
    expect((await countNewLines(join(repo, 'bin.dat'))).lines).toBe(0);
    const files = (await listChanges(repo, 'uncommitted')).files;
    expect(files.map((f) => [f.path, f.additions])).toEqual([
      ['bin.dat', 0],
      ['empty.txt', 0],
      ['open.txt', 2],
      ['two.txt', 2],
    ]);
  });
});

describe('worktrees', () => {
  it('reports where a worktree stands, and removes it with its branch', async () => {
    const path = join(repo, '.claude', 'worktrees', 'feature');
    await run('worktree', 'add', '-q', '-b', 'worktree-feature', path);
    writeFileSync(join(path, 'a.txt'), 'one\ntwo\nthree\n');
    await git(path, ['commit', '-qam', 'more']);
    writeFileSync(join(path, 'scratch.txt'), 'x');

    const status = await worktreeStatus(path);
    expect(status).toMatchObject({
      path,
      root: repo,
      isWorktree: true,
      branch: 'worktree-feature',
      baseBranch: 'main',
      ahead: 1,
      behind: 0,
      uncommitted: 1,
      upstream: null,
      unpushed: null,
      behindUpstream: null,
      hasRemote: false,
      pushRemote: null,
      mainCheckout: { branch: 'main', dirty: false },
    });
    expect((await worktreeStatus(repo)).isWorktree).toBe(false);

    // git refuses while there are uncommitted files.
    await expect(removeWorktree(status, true)).rejects.toThrow();
    rmSync(join(path, 'scratch.txt'));
    await removeWorktree(await worktreeStatus(path), true);
    expect(existsSync(path)).toBe(false);
    expect((await run('branch', '--list', 'worktree-feature')).trim()).toBe('');
  });
});

describe('sync', () => {
  it('counts commits ahead of and behind the upstream, and builds pull, push and PR commands', async () => {
    const remote = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-remote-')));
    try {
      await git(remote, ['init', '-q', '--bare', '-b', 'main']);
      await run('remote', 'add', 'origin', remote);
      await run('push', '-q', '-u', 'origin', 'main');
      // Someone else pushes a commit; this checkout fetches it but hasn't merged it.
      const other = join(remote, 'clone');
      await git(remote, ['clone', '-q', remote, other]);
      await git(other, ['-c', 'user.email=o@example.com', '-c', 'user.name=O', 'commit', '-q', '--allow-empty', '-m', 'theirs']);
      await git(other, ['push', '-q']);
      await run('fetch', '-q');
      write('a.txt', 'mine\n');
      await run('commit', '-qam', 'mine');

      const status = await worktreeStatus(repo);
      expect(status).toMatchObject({ upstream: 'origin/main', unpushed: 1, behindUpstream: 1, pushRemote: 'origin' });
      const quote = (v: string) => `'${v}'`;
      expect(syncCommand(status, 'pull', quote)).toEqual({ command: 'git pull' });
      expect(syncCommand(status, 'push', quote)).toEqual({ command: 'git push' });

      await run('switch', '-q', '-c', 'feature');
      const feature = await worktreeStatus(repo);
      expect(feature).toMatchObject({ upstream: null, unpushed: null, behindUpstream: null });
      expect(syncCommand(feature, 'pull', quote)).toMatchObject({ code: 'NO_UPSTREAM' });
      expect(syncCommand(feature, 'push', quote)).toEqual({ command: "git push -u 'origin' 'feature'" });
    } finally {
      rmSync(remote, { recursive: true, force: true });
    }
  });

  it('refuses without a remote', async () => {
    expect(syncCommand(await worktreeStatus(repo), 'push', (v) => v)).toMatchObject({ code: 'NO_REMOTE' });
    expect(syncCommand(await worktreeStatus(repo), 'fetch', (v) => v)).toMatchObject({ code: 'NO_REMOTE' });
  });

  it('fetches and fast-forwards without a terminal, and refuses to merge', async () => {
    const remote = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-remote-')));
    const env = { HOME: process.env.HOME ?? '', PATH: process.env.PATH ?? '' };
    const theirs = async (message: string) => {
      await git(other, ['-c', 'user.email=o@example.com', '-c', 'user.name=O', 'commit', '-q', '--allow-empty', '-m', message]);
      await git(other, ['push', '-q']);
    };
    const other = join(remote, 'clone');
    try {
      await git(remote, ['init', '-q', '--bare', '-b', 'main']);
      await run('remote', 'add', 'origin', remote);
      await run('push', '-q', '-u', 'origin', 'main');
      await git(remote, ['clone', '-q', remote, other]);
      await theirs('theirs');

      // Until a fetch, this checkout doesn't know the upstream moved on.
      expect((await worktreeStatus(repo)).behindUpstream).toBe(0);
      await updateCheckout(repo, 'fetch', env);
      expect((await worktreeStatus(repo)).behindUpstream).toBe(1);
      await updateCheckout(repo, 'pull', env);
      expect(await worktreeStatus(repo)).toMatchObject({ behindUpstream: 0, unpushed: 0 });

      // Both sides have a commit: pulling would merge, which is left to a terminal.
      await theirs('theirs again');
      write('a.txt', 'mine\n');
      await run('commit', '-qam', 'mine');
      await expect(updateCheckout(repo, 'pull', env)).rejects.toThrow(/both moved on/);
      expect(await worktreeStatus(repo)).toMatchObject({ behindUpstream: 1, unpushed: 1 });
    } finally {
      rmSync(remote, { recursive: true, force: true });
    }
  });

  it('fetches with a remote, also on a detached HEAD', async () => {
    await run('remote', 'add', 'origin', repo);
    await run('switch', '-q', '--detach');
    expect(syncCommand(await worktreeStatus(repo), 'fetch', (v) => v)).toEqual({ command: 'git fetch' });
  });
});

describe('stageForCommit', () => {
  it('keeps what is staged, and stages everything when nothing is', async () => {
    write('a.txt', 'changed\n');
    write('new.txt', 'new\n');
    await run('add', 'a.txt');
    expect(await stageForCommit(repo)).toBe(1);
    expect((await run('diff', '--cached', '--name-only')).trim()).toBe('a.txt');

    await run('restore', '--staged', 'a.txt');
    expect(await stageForCommit(repo)).toBe(2);
    expect((await run('diff', '--cached', '--name-only')).trim().split('\n')).toEqual(['a.txt', 'new.txt']);
  });

  it('stages nothing on a clean checkout', async () => {
    expect(await stageForCommit(repo)).toBe(0);
  });
});

describe('commitAll', () => {
  it('commits every change, new files too, and gives the commit', async () => {
    write('a.txt', 'one\nTWO\n');
    write('new.txt', 'hello\n');
    const result = await commitAll(repo, 'Change a', {});
    expect(result).toMatchObject({ ok: true, files: 2 });
    expect(result.ok && result.sha).toBe((await run('rev-parse', 'HEAD')).trim());
    expect((await run('log', '-1', '--format=%s')).trim()).toBe('Change a');
    expect((await listChanges(repo, 'uncommitted')).files).toEqual([]);
  });

  it('gives the end of what a failing hook printed, and commits nothing', async () => {
    const hook = join(repo, '.git', 'hooks', 'pre-commit');
    writeFileSync(hook, '#!/bin/sh\necho "lint: 2 problems"\necho "src/a.ts:1 no-console" >&2\nexit 1\n', { mode: 0o755 });
    write('a.txt', 'changed\n');
    const before = (await run('rev-parse', 'HEAD')).trim();
    const result = await commitAll(repo, 'Change a', {});
    expect(result.ok).toBe(false);
    if (!result.ok && process.platform !== 'win32') expect(result.output).toContain('no-console');
    expect((await run('rev-parse', 'HEAD')).trim()).toBe(before);
  });

  it('commits only what is staged when asked to, and never the rest once that is gone', async () => {
    write('a.txt', 'one\nTWO\n');
    write('new.txt', 'hello\n');
    await stage(repo, ['a.txt'], true);
    expect(await commitAll(repo, 'Only a', {}, true)).toMatchObject({ ok: true, files: 1 });
    expect((await listChanges(repo, 'uncommitted')).files.map((f) => f.path)).toEqual(['new.txt']);
    // Pressed again after an answer that never came: the first one went through.
    expect(await commitAll(repo, 'Only a', {}, true)).toMatchObject({ ok: false, output: expect.stringContaining('Nothing is staged any more') });
    expect((await listChanges(repo, 'uncommitted')).files).toMatchObject([{ path: 'new.txt', staged: false }]);
    // Seen without staged files: part of one can be staged, which the list doesn't say, and then only that goes.
    write('a.txt', 'ONE\nTWO\n');
    await stage(repo, ['a.txt'], true);
    write('a.txt', 'ONE\nTWO\nthree\n');
    expect(await commitAll(repo, 'Part of a', {}, false)).toMatchObject({ ok: true, files: 1 });
    expect((await listChanges(repo, 'uncommitted')).files.map((f) => f.path)).toEqual(['a.txt', 'new.txt']);
    expect(await commitAll(repo, 'The rest', {}, false)).toMatchObject({ ok: true, files: 2 });
  });

  it('says when there is nothing to commit', async () => {
    expect(await commitAll(repo, 'Nothing', {})).toEqual({ ok: false, output: 'There is nothing to commit.' });
  });
});

describe('branches', () => {
  it('marks the branches checked out in another worktree, from the main checkout and from the worktree', async () => {
    await run('branch', 'feature');
    const tree = join(repo, '.claude', 'worktrees', 'tidy');
    await run('worktree', 'add', '-q', '-b', 'worktree-tidy', tree);
    const fromMain = await listBranches(repo);
    expect(fromMain.current).toBe('main');
    expect(fromMain.branches).toEqual(expect.arrayContaining(['main', 'feature', 'worktree-tidy']));
    expect(fromMain.checkedOutElsewhere).toEqual(['worktree-tidy']);
    const fromTree = await listBranches(tree);
    expect(fromTree.current).toBe('worktree-tidy');
    expect(fromTree.checkedOutElsewhere).toEqual(['main']);
    // Detached here: every branch checked out anywhere is elsewhere.
    await run('switch', '-q', '--detach');
    expect((await listBranches(repo)).checkedOutElsewhere).toEqual(['worktree-tidy']);
  });

  it('still lists the branches with a git older than 2.23, which rejects %(worktreepath)', async () => {
    await run('branch', 'feature');
    await run('worktree', 'add', '-q', '-b', 'worktree-tidy', join(repo, '.claude', 'worktrees', 'tidy'));
    const asked: string[][] = [];
    const oldGit: typeof git = (cwd, args, options) => {
      asked.push(args);
      if (args.some((arg) => arg.includes('%(worktreepath)'))) return Promise.reject(new Error('fatal: unknown field name: worktreepath'));
      return git(cwd, args, options);
    };
    const listed = await listBranches(repo, oldGit);
    expect(listed.current).toBe('main');
    expect(listed.branches).toEqual(expect.arrayContaining(['main', 'feature', 'worktree-tidy']));
    // The marks come from `git worktree list` instead.
    expect(listed.checkedOutElsewhere).toEqual(['worktree-tidy']);
    expect(asked.some((args) => args[0] === 'worktree')).toBe(true);
    // Without `git worktree list` too, the branches still load, unmarked.
    const older: typeof git = (cwd, args, options) => (args[0] === 'worktree' ? Promise.reject(new Error('unknown command')) : oldGit(cwd, args, options));
    expect(await listBranches(repo, older)).toMatchObject({ current: 'main', branches: expect.arrayContaining(['main', 'feature', 'worktree-tidy']), checkedOutElsewhere: [] });
  });

  it('says the folder is gone, not that git is missing, when the folder was moved away', async () => {
    const gone = join(repo, 'moved');
    mkdirSync(gone);
    rmSync(gone, { recursive: true });
    await expect(git(gone, ['status'])).rejects.toThrow(`Folder not found: ${gone}`);
    await expect(listBranches(gone)).rejects.toThrow(/Folder not found/);
    await expect(worktreeStatus(gone)).rejects.toThrow(/Folder not found/);
    // A missing folder isn't an allowed exit code either.
    await expect(git(gone, ['rev-parse', '--verify', '--quiet', 'HEAD'], { allowExitCodes: [1] })).rejects.toThrow(/Folder not found/);
    await expect(git(join(repo, 'a.txt'), ['status'])).rejects.toThrow(`Not a folder: ${join(repo, 'a.txt')}`);
  });

  it('lists local branches and switches without losing uncommitted work', async () => {
    await run('branch', 'feature');
    expect(await listBranches(repo)).toEqual({ current: 'main', branches: expect.arrayContaining(['main', 'feature']), checkedOutElsewhere: [] });
    write('scratch.txt', 'mine\n');
    await switchBranch(repo, 'feature');
    expect((await listBranches(repo)).current).toBe('feature');
    expect(readFileSync(join(repo, 'scratch.txt'), 'utf8')).toBe('mine\n');
    await switchBranch(repo, 'feature');

    // A change git would overwrite: it refuses, and the file is untouched.
    await run('switch', '-q', 'main');
    await run('switch', '-qc', 'other');
    write('a.txt', 'committed on other\n');
    await run('commit', '-qam', 'other');
    await run('switch', '-q', 'main');
    write('a.txt', 'uncommitted\n');
    await expect(switchBranch(repo, 'other')).rejects.toThrow();
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('uncommitted\n');
    await expect(switchBranch(repo, '--orphan')).rejects.toThrow(/Not a branch/);
  });

  it('switches to a branch only a remote has, as a new branch that tracks it', async () => {
    await run('branch', 'era2');
    await run('branch', 'dev');
    // A fresh clone: only the default branch is local; era2 is on origin, dev on origin and a second remote.
    const clone = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-clone-')));
    try {
      await git(tmpdir(), ['clone', '-q', repo, clone]);
      await git(clone, ['remote', 'add', 'aaa', repo]);
      await git(clone, ['fetch', '-q', 'aaa']);
      expect((await listBranches(clone)).branches).toEqual(['main']);

      await switchBranch(clone, 'era2');
      expect((await listBranches(clone)).current).toBe('era2');
      expect((await git(clone, ['rev-parse', '--abbrev-ref', 'era2@{upstream}'])).trim()).toBe('origin/era2');
      // On two remotes, where `git switch dev` alone refuses: origin's.
      await switchBranch(clone, 'dev');
      expect((await git(clone, ['rev-parse', '--abbrev-ref', 'dev@{upstream}'])).trim()).toBe('origin/dev');
      await expect(switchBranch(clone, 'nowhere')).rejects.toThrow(/No branch nowhere/);
    } finally {
      rmSync(clone, { recursive: true, force: true });
    }
  });
});
