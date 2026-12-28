import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { canSymlink } from '../util/canSymlink.ts';
import { fitAnswer, inCheckout, projectFiles, sharedMatches, sharedRoot } from './projectFiles.ts';

const cleanups: string[] = [];
afterEach(() => {
  for (const dir of cleanups.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-project-files-')));
  cleanups.push(dir);
  return dir;
}

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'protocol.file.allow=always', ...args], { cwd, stdio: 'pipe' });

/** Files in `root`, by their path with `/`. */
function write(root: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

/** A home folder with a project in it, and something private beside the project. */
function project(options: { git?: boolean } = {}): { home: string; root: string } {
  const home = tempDir();
  const root = join(home, 'work', 'coach');
  write(home, { 'private.md': 'private', 'work/other/notes.md': 'another project' });
  write(root, { 'coach/workouts/ride.zwo': '<workout_file/>', 'README.md': '# Coach' });
  if (options.git !== false) git(root, 'init', '-q');
  return { home, root };
}

/** Which of `paths` open, by the path inside the project. */
const opened = async (root: string, home: string, ...paths: string[]) => (await projectFiles(paths, root, home)).map((file) => file !== null);

describe('projectFiles', () => {
  it('gives a file of the project by a relative, an absolute and a home path', async () => {
    const { home, root } = project();
    const ride = join(root, 'coach', 'workouts', 'ride.zwo');
    expect(await projectFiles(['coach/workouts/ride.zwo', './README.md', ride, '~/work/coach/README.md', 'coach/../README.md'], root, home)).toEqual([ride, join(root, 'README.md'), ride, join(root, 'README.md'), join(root, 'README.md')]);
  });

  it('refuses a folder, the project itself, a missing file and a path out of the project', async () => {
    const { home, root } = project();
    const out = ['coach', '.', root, 'gone.md', '../other/notes.md', '../../private.md', 'coach/../../../private.md', join(home, 'private.md'), '~/private.md', '/etc/hosts', `${root}-other/a.md`, 'README.md\0.png', ''];
    expect(await opened(root, home, ...out)).toEqual(out.map(() => false));
  });

  it('refuses a link that leads out, in the file or in a folder above it, and takes one that stays inside', async () => {
    if (!canSymlink()) return;
    const { home, root } = project();
    symlinkSync(join(home, 'private.md'), join(root, 'link.md'));
    symlinkSync(join(home, 'work', 'other'), join(root, 'out'));
    symlinkSync(join(root, 'README.md'), join(root, 'inside.md'));
    write(root, { '.env': 'KEY=1', 'dist/a.md': 'built' });
    symlinkSync(join(root, '.env'), join(root, 'settings.txt'));
    write(root, { '.gitignore': 'dist/\n' });
    symlinkSync(join(root, 'dist'), join(root, 'build'));
    expect(await opened(root, home, 'link.md', 'out/notes.md', 'settings.txt', 'build/a.md')).toEqual([false, false, false, false]);
    expect(await projectFiles(['inside.md'], root, home)).toEqual([join(root, 'README.md')]);
    // A session whose folder is itself a link: what is in it passes.
    symlinkSync(root, join(home, 'shortcut'));
    expect(await opened(join(home, 'shortcut'), home, 'README.md', join(home, 'shortcut', 'README.md'), join(root, 'README.md'))).toEqual([true, true, true]);
  });

  it('refuses what git ignores, unless it is tracked, and everything in .git', async () => {
    const { home, root } = project();
    write(root, { '.gitignore': 'dist/\n*.log\n', 'dist/page.html': '<p>', 'debug.log': 'x', 'kept.log': 'x', 'new.md': 'not added yet', 'sub/.gitignore': 'local.md\n', 'sub/local.md': 'x', '.git/info/exclude': 'mine.md\n', 'mine.md': 'x' });
    git(root, 'add', '-f', 'kept.log');
    expect(await opened(root, home, 'dist/page.html', 'debug.log', 'sub/local.md', 'mine.md', '.git/config', '.git/HEAD', '.GIT/config')).toEqual([false, false, false, false, false, false, false]);
    expect(await opened(root, home, 'kept.log', 'new.md', '.gitignore')).toEqual([true, true, true]);
  });

  it('refuses files that usually hold secrets, tracked by git or outside a repository', async () => {
    const files = { '.env': 'KEY=1', '.env.production': 'KEY=1', 'server.pem': 'x', 'id_rsa': 'x', 'config/credentials.json': '{}', 'deploy_key.txt': '-----BEGIN OPENSSH PRIVATE KEY-----\nb3Bl', '.env.example': 'KEY=' };
    for (const inGit of [true, false]) {
      const { home, root } = project({ git: inGit });
      write(root, files);
      if (inGit) git(root, 'add', '-f', '.');
      expect(await opened(root, home, ...Object.keys(files))).toEqual([false, false, false, false, false, false, true]);
    }
  });

  it('gives the files of a folder that isn’t a repository', async () => {
    const { home, root } = project({ git: false });
    expect(await opened(root, home, 'coach/workouts/ride.zwo', 'README.md', '../other/notes.md')).toEqual([true, true, false]);
  });

  it('shares a worktree’s own files, in a folder the main checkout ignores, and not those of the main checkout', async () => {
    const { home, root } = project();
    write(root, { '.gitignore': '.claude/worktrees/\n*.log\n' });
    git(root, 'add', '.');
    git(root, 'commit', '-qm', 'First');
    const tree = join(root, '.claude', 'worktrees', 'ride');
    git(root, 'worktree', 'add', '-q', tree);
    write(tree, { 'plan.md': '# Plan', 'debug.log': 'x' });
    expect(await opened(tree, home, 'plan.md', 'README.md', 'debug.log', join(root, 'README.md'), '../../../README.md')).toEqual([true, true, false, false, false]);
    // From the main checkout, the worktree is a folder git ignores.
    expect(await opened(root, home, '.claude/worktrees/ride/plan.md')).toEqual([false]);
  });

  it('asks the repository a file is in and those around it', async () => {
    const { home, root } = project();
    write(root, { '.gitignore': 'vendor/\n' });
    for (const inner of ['vendor/lib', 'packages/lib']) {
      write(root, { [`${inner}/a.md`]: 'x', [`${inner}/local.md`]: 'x', [`${inner}/.gitignore`]: 'local.md\n' });
      git(join(root, inner), 'init', '-q');
    }
    expect(await opened(root, home, 'vendor/lib/a.md', 'packages/lib/a.md', 'packages/lib/local.md')).toEqual([false, true, false]);
    // A submodule's files are asked of the submodule.
    const lib = tempDir();
    write(lib, { 'b.md': 'x', '.gitignore': '*.log\n' });
    git(lib, 'init', '-q');
    git(lib, 'add', '.');
    git(lib, 'commit', '-qm', 'First');
    git(root, 'submodule', 'add', '-q', lib, 'module');
    write(root, { 'module/c.log': 'x' });
    expect(await opened(root, home, 'module/b.md', 'module/c.log')).toEqual([true, false]);
  });

  it('refuses everything when git can’t say what it ignores', async () => {
    const { home, root } = project({ git: false });
    mkdirSync(join(root, '.git'));
    expect(await opened(root, home, 'README.md')).toEqual([false]);
  });

  it('shares nothing of a session in the home folder, above it, in a folder of keys, or without a folder', async () => {
    const { home } = project();
    write(home, { '.ssh/notes.md': 'x' });
    expect(await opened(home, home, 'private.md')).toEqual([false]);
    expect(await opened(dirname(home), home, join(home, 'private.md'))).toEqual([false]);
    expect(await opened(join(home, '.ssh'), home, 'notes.md')).toEqual([false]);
    expect(await projectFiles(['README.md'], null, home)).toEqual([null]);
    expect(await opened(join(home, 'gone'), home, 'README.md')).toEqual([false]);
  });
});

describe('browsing a folder', () => {
  it('shares no home folder, and no folder around it', async () => {
    const { home, root } = project();
    expect(await sharedRoot(root, home)).toBe(root);
    expect(await sharedRoot(home, home)).toBeNull();
    expect(await sharedRoot(dirname(home), home)).toBeNull();
    expect(await sharedRoot(null, home)).toBeNull();
  });

  it('knows a folder in a checkout, also when git can’t read that checkout', async () => {
    const dir = tempDir();
    mkdirSync(join(dir, 'src'));
    expect(await inCheckout(join(dir, 'src'))).toBe(false);
    writeFileSync(join(dir, '.git'), 'not what git writes');
    expect(await inCheckout(join(dir, 'src'))).toBe(true);
    expect(await inCheckout(dir)).toBe(true);
  });

  it('sends as many items as fit in one answer, and says when it cut', () => {
    // Each is 3 characters of JSON and a comma.
    expect(fitAnswer(['a', 'b', 'c'], 12)).toEqual({ items: ['a', 'b', 'c'], cut: false });
    expect(fitAnswer(['a', 'b', 'c'], 11)).toEqual({ items: ['a', 'b'], cut: true });
    // 2 million characters without a room given: more keeps a slow link busy for longer than it waits for a ping.
    expect(fitAnswer(Array.from({ length: 30 }, () => 'x'.repeat(100_000))).items).toHaveLength(19);
  });

  it.skipIf(process.platform === 'win32')('opens a few files at a time, however many a search found', async () => {
    const { home, root } = project({ git: false });
    const names = Array.from({ length: 400 }, (_, i) => `many/${i}.txt`);
    write(root, Object.fromEntries(names.map((name) => [name, 'token'])));
    const open = () => readdirSync('/dev/fd').length;
    const before = open();
    let most = 0;
    const timer = setInterval(() => (most = Math.max(most, open())), 0);
    const matches = names.map((path) => ({ path, line: 1, column: 1, length: 5, text: 'token', textStart: 0 }));
    const found = await sharedMatches({ matches, files: 400, truncated: false }, root, home).finally(() => clearInterval(timer));
    expect(found.matches).toHaveLength(400);
    expect(most - before).toBeLessThan(150);
  });
});
