import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { readRepoFile } from '../system/repoFile.ts';

export interface ProjectLocation {
  /** Main repository root (worktrees fold into it), or the cwd itself outside git. */
  root: string;
  /** The git directory for this checkout, when known. */
  gitDir: string | null;
  worktree: { name: string; path: string } | null;
}

export interface ProjectResolver {
  resolve(cwd: string): ProjectLocation;
  /** Current branch of a checkout (re-read every call; it changes). Short SHA when detached. */
  branch(location: ProjectLocation): string | null;
  clear(): void;
}

const CLAUDE_WORKTREE = /^(.*?)[\\/]\.claude[\\/]worktrees[\\/]([^\\/]+)/;

/**
 * The Claude Code worktree a folder is in, by its path alone. For one that was removed: while its repository is still
 * there, `resolve` finds that repository above it and says no worktree, unless it still has the answer from before.
 */
export function claudeWorktreeOf(cwd: string): { root: string; name: string; path: string } | null {
  const match = CLAUDE_WORKTREE.exec(cwd);
  return match && { root: match[1]!, name: match[2]!, path: match[0]! };
}

function readGitFile(dotGit: string, dir: string): string | null {
  try {
    const match = /^gitdir:\s*(.+)$/m.exec(readRepoFile(dotGit, 64 * 1024));
    if (!match) return null;
    // resolve() also turns the forward slashes git writes on Windows (`gitdir: C:/repo/.git/worktrees/w1`) into
    // backslashes, so the `\.git\worktrees\` marker below finds the main checkout.
    return resolve(dir, match[1]!.trim());
  } catch {
    return null;
  }
}

/**
 * `path`'s stat, or undefined when it is missing. A folder that refuses a look (no access, or on Windows one deleted
 * while something still has it open) counts as missing too, and `refused` hears of it: one such folder among the
 * sessions must not stop what reads them all, such as Usage and Activity.
 */
function look(path: string, refused: () => void) {
  try {
    return statSync(path, { throwIfNoEntry: false });
  } catch {
    refused();
    return undefined;
  }
}

function locate(cwd: string, home: string, refused: () => void): ProjectLocation {
  // Claude Code worktrees are recognised by path, so they still group correctly after being deleted.
  const claudeWorktree = claudeWorktreeOf(cwd);

  for (let dir = cwd; ; dir = dirname(dir)) {
    // Never treat the home directory as a project root for something below it (dotfile repos).
    if (dir === home && cwd !== home) break;
    const dotGit = join(dir, '.git');
    const stat = look(dotGit, refused);
    if (stat?.isDirectory()) {
      return { root: dir, gitDir: dotGit, worktree: null };
    }
    if (stat?.isFile()) {
      const gitDir = readGitFile(dotGit, dir);
      const marker = `${sep}.git${sep}worktrees${sep}`;
      const index = gitDir?.lastIndexOf(marker) ?? -1;
      if (gitDir && index !== -1) {
        return { root: gitDir.slice(0, index), gitDir, worktree: { name: basename(dir), path: dir } };
      }
      return { root: dir, gitDir, worktree: null };
    }
    if (dirname(dir) === dir) break;
  }

  if (claudeWorktree) {
    const { root, name, path } = claudeWorktree;
    return { root, gitDir: null, worktree: { name, path } };
  }
  return { root: cwd, gitDir: null, worktree: null };
}

function readBranch(gitDir: string): string | null {
  try {
    const head = readRepoFile(join(gitDir, 'HEAD'), 64 * 1024).trim();
    const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
    if (ref) return ref[1]!;
    return /^[0-9a-f]{7,}$/.test(head) ? head.slice(0, 7) : null;
  } catch {
    return null;
  }
}

/**
 * The git directory of a checkout whose top is `dir` itself (a `.git` folder, or a worktree's `.git` file), or null when
 * `dir` is not the top of one. Unlike `resolve`, it never looks at the folders above.
 */
export function ownGitDir(dir: string): string | null {
  try {
    const dotGit = join(dir, '.git');
    const stat = statSync(dotGit, { throwIfNoEntry: false });
    if (stat?.isDirectory()) return dotGit;
    return stat?.isFile() ? readGitFile(dotGit, dir) : null;
  } catch {
    return null;
  }
}

/** The branch checked out in a git directory: its name, a short SHA when detached, null when unreadable. */
export const branchOf = (gitDir: string): string | null => readBranch(gitDir);

export function createProjectResolver(home = homedir()): ProjectResolver {
  const cache = new Map<string, ProjectLocation>();
  return {
    resolve(cwd) {
      let location = cache.get(cwd);
      if (!location) {
        let sure = true;
        location = locate(cwd, home, () => (sure = false));
        // A folder that refused may answer later (access given in System Settings), so it is asked again.
        if (sure) cache.set(cwd, location);
      }
      return location;
    },
    branch: (location) => (location.gitDir ? readBranch(location.gitDir) : null),
    clear: () => cache.clear(),
  };
}
