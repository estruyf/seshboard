import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';

/** The last git change queued for each repository, by its main checkout's folder. */
const tails = new Map<string, Promise<unknown>>();

/**
 * Runs `fn` after the git changes queued before it for the same repository, one at a time: fetches into a branch,
 * `worktree add` and `worktree remove`. Several starts from one trigger check (or New session twice) would otherwise
 * run them side by side, and git then trips over its own lock files (`index.lock`, `config.lock`, a ref's lock) or
 * slows each other down past their time limits. Reads never wait here. `root` is the main checkout's folder.
 */
export function withRepoLock<T>(root: string, fn: () => Promise<T>): Promise<T> {
  const key = repoKey(root);
  const before = tails.get(key) ?? Promise.resolve();
  const result = before.then(fn, fn);
  const tail = result.then(
    () => {},
    () => {},
  );
  tails.set(key, tail);
  // The last one out leaves nothing behind.
  void tail.then(() => {
    if (tails.get(key) === tail) tails.delete(key);
  });
  return result;
}

/**
 * One repository's key, however its folder is spelled: git's own paths are real paths (`/private/var`, no links), while
 * a project's folder may come through a link.
 */
function repoKey(root: string): string {
  try {
    return realpathSync.native(root);
  } catch {
    return resolve(root);
  }
}

/** git's answer when another git process holds one of the repository's lock files. */
export const isGitLockError = (message: string): boolean =>
  /\.lock'?:? File exists|Unable to create '[^']*\.lock'|cannot lock ref|could not lock config file|Another git process seems to be running/i.test(message);
