import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { pathsIn, restorablePaths, restoreFile } from './restore.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function repo(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-restore-')));
  dirs.push(dir);
  const run = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  run('init', '-q');
  run('config', 'user.email', 'test@example.com');
  run('config', 'user.name', 'Test');
  run('config', 'commit.gpgsign', 'false');
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'a.ts'), 'export const a = 1;\n');
  writeFileSync(join(dir, 'src', 'b.ts'), 'export const b = 2;\n');
  writeFileSync(join(dir, 'keep.md'), 'kept\n');
  run('add', '.');
  run('commit', '-q', '-m', 'first');
  return dir;
}

describe('paths in a Deleted block', () => {
  it('takes file paths from inline code, not commands or addresses', () => {
    expect(pathsIn('`src/a.ts` (96 lines). Restore with `git checkout HEAD~1 -- src/a.ts`. See `https://x.y/a.ts`, `--force`, `*.md` and `docs/x.md:12`.')).toEqual(['src/a.ts', 'docs/x.md']);
  });
});

describe('restoring from git', () => {
  it('brings back a file deleted and not committed, and one a commit deleted', async () => {
    const dir = repo();
    unlinkSync(join(dir, 'src', 'a.ts'));
    execFileSync('git', ['rm', '-q', 'src/b.ts'], { cwd: dir });
    execFileSync('git', ['commit', '-q', '-m', 'drop b'], { cwd: dir });
    const body = '`src/a.ts` and `src/b.ts` are gone, `keep.md` stays, `src/never.ts` never was.';
    expect(await restorablePaths(dir, body)).toEqual(['src/a.ts', 'src/b.ts']);
    expect(await restoreFile(dir, 'src/a.ts')).toBe(join(dir, 'src', 'a.ts'));
    expect(readFileSync(join(dir, 'src', 'a.ts'), 'utf8')).toBe('export const a = 1;\n');
    await restoreFile(dir, 'src/b.ts');
    expect(readFileSync(join(dir, 'src', 'b.ts'), 'utf8')).toBe('export const b = 2;\n');
    // The index is left alone: b.ts is a new file to git, not a staged one.
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' })).toContain('?? src/b.ts');
  });

  it('never writes over a file that is there, or outside the repository', async () => {
    const dir = repo();
    await expect(restoreFile(dir, 'keep.md')).rejects.toThrow(/no copy/);
    expect(await restorablePaths(dir, '`../outside.ts` and `/etc/hosts`')).toEqual([]);
    expect(await restorablePaths(null, '`src/a.ts`')).toEqual([]);
    expect(existsSync(join(dir, 'keep.md'))).toBe(true);
  });
});
