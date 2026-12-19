import { createReadStream } from 'node:fs';
import { lstat, readlink, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import type { WorktreeEntry } from '@seshboard/protocol';
import { git } from '../git/gitChanges.ts';
import { ignoredFiles } from '../git/worktrees.ts';
import type { CloserLook } from './candidates.ts';

/** Past this many ignored files to compare, the worktree stays: nobody meant to keep that many by accident. */
const MAX_COMPARED = 5_000;

/** Whether two files hold the same bytes. */
async function sameBytes(a: string, b: string): Promise<boolean> {
  const left = createReadStream(a)[Symbol.asyncIterator]();
  const right = createReadStream(b)[Symbol.asyncIterator]();
  let x = Buffer.alloc(0);
  let y = Buffer.alloc(0);
  try {
    for (;;) {
      if (x.length === 0) {
        const next = await left.next();
        if (!next.done) x = next.value as Buffer<ArrayBuffer>;
      }
      if (y.length === 0) {
        const next = await right.next();
        if (!next.done) y = next.value as Buffer<ArrayBuffer>;
      }
      if (x.length === 0 || y.length === 0) return x.length === y.length;
      const size = Math.min(x.length, y.length);
      if (!x.subarray(0, size).equals(y.subarray(0, size))) return false;
      x = x.subarray(size);
      y = y.subarray(size);
    }
  } finally {
    await Promise.all([left.return?.(), right.return?.()]);
  }
}

/** Whether nothing is lost when `file` goes: the main checkout has the same one, or it is a link to the main checkout's. */
async function keptInMain(file: string, inMain: string): Promise<boolean> {
  try {
    const here = await lstat(file);
    if (here.isSymbolicLink()) {
      const there = await lstat(inMain).catch(() => null);
      if (there?.isSymbolicLink()) return (await readlink(file)) === (await readlink(inMain));
      return there !== null && (await realpath(file)) === (await realpath(inMain));
    }
    const there = await lstat(inMain);
    return here.isFile() && there.isFile() && here.size === there.size && (await sameBytes(file, inMain));
  } catch {
    // Not in the main checkout, or one of them can't be read.
    return false;
  }
}

/**
 * The ignored files that go for good with the worktree at `path`: not dependencies or build output (`ignoredFiles`),
 * and not the same in the main checkout. A folder git ignores as a whole is looked into; a repository inside one counts
 * as lost. Throws when git can't list them.
 */
export async function lostFiles(path: string, main: string): Promise<{ files: string[]; total: number }> {
  const shallow = await ignoredFiles(path, MAX_COMPARED);
  if (shallow.total > shallow.files.length) return { files: shallow.files.slice(0, 5), total: shallow.total };
  const files = shallow.files.some((f) => f.endsWith('/')) ? await ignoredFiles(path, MAX_COMPARED, { folders: false }) : shallow;
  if (files.total > files.files.length) return { files: shallow.files.slice(0, 5), total: files.total };
  const lost: string[] = [];
  for (const file of files.files) if (file.endsWith('/') || !(await keptInMain(join(path, file), join(main, file)))) lost.push(file);
  return { files: lost.slice(0, 5), total: lost.length };
}

/**
 * Whether every commit of a worktree is in what was merged. By ancestry the base has them all. A squash merge leaves
 * the branch's own commits behind, and the pull request is found by the branch's name: so its last commit has to be the
 * pull request's, or one before it. Commits made after the merge, or another branch that had the same name, keep it.
 */
export async function inMergedWork(root: string, entry: WorktreeEntry, env: Record<string, string>): Promise<boolean> {
  if (entry.merged || entry.ahead === 0) return true;
  const { pr, head } = entry;
  if (pr?.state !== 'merged' || !pr.headOid || !head) return false;
  if (pr.headOid === head) return true;
  if (!/^[0-9a-f]{40,64}$/.test(pr.headOid)) return false;
  const has = () => git(root, ['cat-file', '-e', `${pr.headOid}^{commit}`]).then(() => true, () => false);
  // "Update branch" on GitHub adds a commit this repository may never have fetched. One that can't be had keeps it.
  if (!(await has())) await git(root, ['fetch', '--quiet', '--no-tags', 'origin', pr.headOid], { env: { ...env, GIT_TERMINAL_PROMPT: '0' }, timeout: 60_000 }).catch(() => '');
  return git(root, ['merge-base', '--is-ancestor', head, pr.headOid]).then(() => true, () => false);
}

/** The closer look at one worktree; undefined when it couldn't be read. */
export async function lookCloser(root: string, entry: WorktreeEntry, env: Record<string, string>): Promise<CloserLook | undefined> {
  try {
    const merged = await inMergedWork(root, entry, env);
    return { merged, lost: await lostFiles(entry.path, root) };
  } catch {
    return undefined;
  }
}
