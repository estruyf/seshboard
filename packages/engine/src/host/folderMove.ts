import { statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { RawSessionMessage } from '../claude/transcript.ts';
import { createProjectResolver } from '../claude/projectResolver.ts';

/*
 * A session whose folder is gone (an agent ran `git worktree remove` on its own worktree) goes on in a folder that is
 * still there, and an agent can move its session before it removes its worktree (switch_folder). Pure, apart from
 * looking at the disk, with tests next to it. The removed folder is never made again.
 */

/** Whether `path` is a folder that is there now. */
export const isFolder = (path: string): boolean => {
  try {
    return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
  } catch {
    return false;
  }
};

/**
 * Where a session goes on when `gone` is no longer there: the main checkout of the repository it belonged to (a
 * worktree under `.claude/worktrees/` is found by its path, as the sidebar groups it), else `projectRoot` (the project
 * the session is filed under), else the nearest folder above it that is still there, else the home folder.
 */
export function folderInstead(gone: string, options: { home: string; projectRoot?: string | null; exists?: (path: string) => boolean }): string {
  const exists = options.exists ?? isFolder;
  const from = resolve(gone);
  // A resolver of its own: the engine's caches what it found while the worktree was still there.
  const root = createProjectResolver(options.home).resolve(from).root;
  for (const candidate of [root, options.projectRoot]) {
    if (candidate && resolve(candidate) !== from && exists(candidate)) return resolve(candidate);
  }
  for (let dir = dirname(from); dirname(dir) !== dir; dir = dirname(dir)) {
    if (exists(dir)) return dir;
  }
  return options.home;
}

/** The main checkout a folder belongs to (a worktree folds into its repository), or the folder itself outside git. */
export function repositoryOf(folder: string, home: string): string {
  return resolve(createProjectResolver(home).resolve(resolve(folder)).root);
}

/** Whether two folders are checkouts of the same repository (the main checkout or any of its worktrees). */
export const sameRepository = (a: string, b: string, home: string): boolean => repositoryOf(a, home) === repositoryOf(b, home);

/** The line a session shows when it moved: where from, where to, and why. */
export function moveNotice(from: string, to: string, why: 'removed' | 'asked', at: number): RawSessionMessage {
  const text = why === 'removed' ? `Folder ${from} was removed, now running in ${to}` : `Moved from ${from}, now running in ${to}`;
  return { type: 'system', uuid: `folder-move:${at}`, message: { content: text }, parent_tool_use_id: null, timestamp: new Date(at).toISOString() };
}
