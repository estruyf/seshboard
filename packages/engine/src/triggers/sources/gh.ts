import type { RunResult } from '../../git/pullRequest.ts';
import { failureOf } from '../../git/github.ts';

/** Runs gh in a folder (no shell, the login shell's environment) and gives its result. */
export type GhRun = (args: string[], cwd: string, timeoutMs?: number) => Promise<RunResult>;

/**
 * A source's answer: what it found, or why it couldn't look. `notFound`: gh said the issue, pull request or workflow
 * asked about isn't there (deleted, transferred, renamed), so asking again won't help. `unreachable`: gh or GitHub
 * couldn't be asked at all (offline, gh missing or signed out), so the answer says nothing about what was asked; a
 * rate limit is the same (`rateLimited`).
 */
export type SourceRead<T> = { ok: true; value: T } | { ok: false; message: string; rateLimited: boolean; notFound?: boolean; unreachable?: boolean };

/** gh's answers for an issue, a pull request or a workflow that isn't there (not for a repository: that is the project's). */
const NOT_FOUND = /could not resolve to an? (issue|pull ?request)|could not find any workflows? named|could not resolve to a unique workflow/i;

/** A gh call that failed, in words a paused trigger can show: "gh is signed out", "Repository not found". */
export function readFailure(result: RunResult): { ok: false; message: string; rateLimited: boolean; notFound?: boolean; unreachable?: boolean } {
  const output = `${result.stderr}\n${result.stdout}`;
  const failure = failureOf(result);
  if (failure.reason === 'rate-limited') return { ok: false, message: 'GitHub asked to slow down (rate limit)', rateLimited: true };
  if (failure.reason === 'not-signed-in') return { ok: false, message: 'gh is signed out', rateLimited: false, unreachable: true };
  if (failure.reason === 'no-gh') return { ok: false, message: "GitHub CLI (gh) isn't installed", rateLimited: false, unreachable: true };
  if (failure.reason === 'offline') return { ok: false, message: "Couldn't reach GitHub", rateLimited: false, unreachable: true };
  if (/could not resolve to a repository|repository not found|not a git repository|no git remotes|none of the git remotes/i.test(output)) return { ok: false, message: 'Repository not found', rateLimited: false };
  if (NOT_FOUND.test(output)) return { ok: false, message: 'No longer on GitHub', rateLimited: false, notFound: true };
  return { ok: false, message: failure.message.replace(/\.$/, ''), rateLimited: false };
}

/** A list answer: what it found, and whether it was cut off at the limit (so items missing from it may still match). */
export interface ListRead<T> {
  items: T[];
  full: boolean;
}

/**
 * Reads a list oldest first and, when that answer is full (`limit`), newest first as well, merged by `key`: the oldest
 * aren't cut off, and neither is what just came in. Only the middle of a very long list is left out.
 */
export async function bothEnds<T>(read: (order: 'oldest' | 'newest') => Promise<SourceRead<T[]>>, key: (item: T) => string, limit: number): Promise<SourceRead<ListRead<T>>> {
  const oldest = await read('oldest');
  if (!oldest.ok) return oldest;
  if (oldest.value.length < limit) return { ok: true, value: { items: oldest.value, full: false } };
  const newest = await read('newest');
  if (!newest.ok) return newest;
  const seen = new Set(oldest.value.map(key));
  return { ok: true, value: { items: [...oldest.value, ...newest.value.filter((item) => !seen.has(key(item)))], full: true } };
}

/** gh's JSON; null when it doesn't read. */
export function json(stdout: string): unknown {
  try {
    return JSON.parse(stdout) as unknown;
  } catch {
    return null;
  }
}

/** The project's repository and its default branch, from `gh repo view`. */
export async function readRepo(gh: GhRun, root: string): Promise<SourceRead<{ repo: string; defaultBranch: string | null }>> {
  const result = await gh(['repo', 'view', '--json', 'nameWithOwner,defaultBranchRef'], root, 15_000);
  if (result.code !== 0 || result.missing) return readFailure(result);
  const value = json(result.stdout) as { nameWithOwner?: unknown; defaultBranchRef?: { name?: unknown } | null } | null;
  if (typeof value?.nameWithOwner !== 'string') return { ok: false, message: "gh's answer didn't read", rateLimited: false };
  const branch = value.defaultBranchRef?.name;
  return { ok: true, value: { repo: value.nameWithOwner, defaultBranch: typeof branch === 'string' && branch ? branch : null } };
}

/** The account gh is signed in with. */
export async function readLogin(gh: GhRun, root: string): Promise<SourceRead<string>> {
  const result = await gh(['api', 'user', '--jq', '.login'], root, 15_000);
  if (result.code !== 0 || result.missing) return readFailure(result);
  const login = result.stdout.trim();
  return login ? { ok: true, value: login } : { ok: false, message: "gh's answer didn't read", rateLimited: false };
}
