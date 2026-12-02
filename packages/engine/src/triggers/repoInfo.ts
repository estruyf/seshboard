import type { TriggerRepoInfo } from '@seshboard/protocol';
import { json, readLogin, readRepo, type GhRun } from './sources/gh.ts';
import { readCollaborators } from './sources/issues.ts';

/** Labels read for a repository: enough for any repository a trigger watches, without a long gh call. */
export const REPO_LABELS_MAX = 200;
/** Labels and workflows Fit with AI reads to check names against: a repository with more is checked only so far. */
export const FIT_LIST_MAX = 1_000;

/** A list read from the repository; `complete` is false when it reached the limit, so a name not in it may still exist. */
export interface RepoList {
  names: string[];
  complete: boolean;
}

/** The names in gh's JSON list, once each; null when it doesn't read. */
function namesIn(stdout: string): string[] | null {
  const raw = json(stdout);
  if (!Array.isArray(raw)) return null;
  return [...new Set(raw.flatMap((l) => (typeof (l as { name?: unknown })?.name === 'string' ? [(l as { name: string }).name] : [])))];
}

/** The repository's label names, up to `limit`; null when gh can't tell (which is not the same as no labels). */
export async function readLabelList(gh: GhRun, root: string, limit: number): Promise<RepoList | null> {
  const result = await gh(['label', 'list', '--json', 'name', '--limit', String(limit)], root, 15_000);
  if (result.code !== 0 || result.missing) return null;
  const names = namesIn(result.stdout);
  return names ? { names: names.slice(0, limit), complete: names.length < limit } : null;
}

/** The repository's workflow names, up to `limit`; null when gh can't tell. */
export async function readWorkflowList(gh: GhRun, root: string, limit: number): Promise<RepoList | null> {
  const result = await gh(['workflow', 'list', '--all', '--json', 'name', '--limit', String(limit)], root, 15_000);
  if (result.code !== 0 || result.missing) return null;
  const names = namesIn(result.stdout);
  return names ? { names: names.slice(0, limit), complete: names.length < limit } : null;
}

/**
 * Whether a name can be a branch at all, by the rules refs follow (git check-ref-format): no `..`, no control
 * characters, spaces or `~ ^ : ? * [ \`, no `@{`, not `@`, no `/` at either end or twice in a row, no part that starts
 * with `.` or ends with `.lock`, and no `.` at the end.
 */
export function validBranchName(name: string): boolean {
  if (!name || name === '@' || name.length > 250) return false;
  if (/[\x00-\x20\x7f~^:?*[\\]/.test(name) || name.includes('..') || name.includes('@{') || name.includes('//')) return false;
  if (name.startsWith('/') || name.endsWith('/') || name.endsWith('.')) return false;
  return name.split('/').every((part) => !part.startsWith('.') && !part.endsWith('.lock'));
}

/**
 * Whether the repository has this branch; null when gh can't tell (signed out, offline). A name that can't be a branch
 * isn't there, without asking.
 */
export async function branchExists(gh: GhRun, root: string, branch: string): Promise<boolean | null> {
  if (!validBranchName(branch)) return false;
  const path = branch.split('/').map(encodeURIComponent).join('/');
  const result = await gh(['api', `repos/{owner}/{repo}/branches/${path}`, '--jq', '.name'], root, 15_000);
  if (result.code === 0 && !result.missing) return true;
  return /HTTP 404|Branch not found/i.test(`${result.stderr}\n${result.stdout}`) ? false : null;
}

/**
 * What the trigger editor (and Duplicate to…) shows about a project's repository; each part that gh can't answer is
 * left empty, with the reason in `problem` when it's the repository or the login. Whether each list was read and is
 * complete is said apart (`workflowsRead`, `workflowsComplete`, `labelsRead`, `labelsComplete`): an empty list that
 * wasn't read, or one cut off at its limit, says nothing about a name missing from it. Workflows are read as Fit with
 * AI reads them (`--all`, up to `FIT_LIST_MAX`); labels up to `REPO_LABELS_MAX`.
 */
export async function readRepoInfo(gh: GhRun, root: string): Promise<TriggerRepoInfo> {
  const repo = await readRepo(gh, root);
  if (!repo.ok) return { repo: null, login: null, defaultBranch: null, workflows: [], labels: [], collaborators: null, problem: repo.message, workflowsRead: false, workflowsComplete: false, labelsRead: false, labelsComplete: false };
  const [login, workflows, labels, collaborators] = await Promise.all([readLogin(gh, root), readWorkflowList(gh, root, FIT_LIST_MAX), readLabelList(gh, root, REPO_LABELS_MAX), readCollaborators(gh, root)]);
  return {
    repo: repo.value.repo,
    login: login.ok ? login.value : null,
    defaultBranch: repo.value.defaultBranch,
    workflows: workflows?.names ?? [],
    labels: labels?.names ?? [],
    collaborators,
    problem: login.ok ? null : login.message,
    workflowsRead: workflows !== null,
    workflowsComplete: workflows?.complete ?? false,
    labelsRead: labels !== null,
    labelsComplete: labels?.complete ?? false,
  };
}

/** The repository as Fit with AI checks against it: a list that wasn't read is null, never empty. */
export interface FitRepo {
  repo: string | null;
  defaultBranch: string | null;
  /** Why the repository couldn't be read; null when it was. */
  problem: string | null;
  labels: RepoList | null;
  workflows: RepoList | null;
}

/** Reads the repository for Fit with AI: its default branch, and its labels and workflows up to `FIT_LIST_MAX`. */
export async function readFitRepo(gh: GhRun, root: string): Promise<FitRepo> {
  const repo = await readRepo(gh, root);
  if (!repo.ok) return { repo: null, defaultBranch: null, problem: repo.message, labels: null, workflows: null };
  const [labels, workflows] = await Promise.all([readLabelList(gh, root, FIT_LIST_MAX), readWorkflowList(gh, root, FIT_LIST_MAX)]);
  return { repo: repo.value.repo, defaultBranch: repo.value.defaultBranch, problem: null, labels, workflows };
}
