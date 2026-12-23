import { existsSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { git } from '../git/gitChanges.ts';

/**
 * Restore on a collected Deleted block (Settings › Conversation › Collected): only what git can really bring back.
 * The block names the files in inline code (`src/a.ts`); each one that is gone now, inside the session's repository,
 * and that git has (the last commit's version for a delete not committed yet, else the version before the commit that
 * deleted it) can be restored. Nothing else is offered: the agent's own words on how to restore stay as they are.
 */

/** The paths a block names in inline code: no spaces, with a `/` or a `.`, not an option or a command. */
export function pathsIn(body: string): string[] {
  const paths = new Set<string>();
  for (const match of body.matchAll(/`([^`\n]+)`/g)) {
    const text = match[1]!.trim().replace(/:\d+(?::\d+)?$/, '');
    if (!text || /\s/.test(text) || text.startsWith('-') || text.length > 400) continue;
    if (!/[/.]/.test(text) || /^[a-z]+:\/\//i.test(text) || text.includes('*')) continue;
    paths.add(text);
  }
  return [...paths];
}

/** Where git has the file, as `git restore --source` takes it, and its path in the repository; null when it can't. */
export async function restoreSource(cwd: string, path: string): Promise<{ rev: string; top: string; rel: string } | null> {
  let top: string;
  try {
    top = (await git(cwd, ['rev-parse', '--show-toplevel'])).trim();
  } catch {
    return null;
  }
  const absolute = resolve(cwd, path);
  const rel = relative(top, absolute);
  // Only inside this repository, and only a file that is gone: never over a file that is there.
  if (!rel || rel.startsWith('..') || isAbsolute(rel) || existsSync(absolute)) return null;
  const has = async (rev: string) => {
    try {
      await git(top, ['cat-file', '-e', `${rev}:${rel.split('\\').join('/')}`]);
      return true;
    } catch {
      return false;
    }
  };
  if (await has('HEAD')) return { rev: 'HEAD', top, rel };
  let commit = '';
  try {
    commit = (await git(top, ['log', '-1', '--format=%H', '--diff-filter=D', '--', rel])).trim();
  } catch {
    return null;
  }
  if (!/^[0-9a-f]{7,64}$/.test(commit) || !(await has(`${commit}^`))) return null;
  return { rev: `${commit}^`, top, rel };
}

/** The paths of a block that can be restored now. */
export async function restorablePaths(cwd: string | null, body: string): Promise<string[]> {
  if (!cwd || !existsSync(cwd)) return [];
  const paths = pathsIn(body).slice(0, 20);
  const found = await Promise.all(paths.map(async (path) => ((await restoreSource(cwd, path)) ? path : null)));
  return found.filter((path): path is string => path !== null);
}

/**
 * Brings the file back into the working tree from git, leaving the index alone (`git restore --worktree`). Returns
 * where it is now. Throws when git can't (the file came back meanwhile, or git no longer has it).
 */
export async function restoreFile(cwd: string, path: string): Promise<string> {
  const source = await restoreSource(cwd, path);
  if (!source) throw new Error(`Git has no copy of ${path} to restore, or it is there already.`);
  await git(source.top, ['restore', `--source=${source.rev}`, '--worktree', '--', source.rel]);
  return join(source.top, source.rel);
}
