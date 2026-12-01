import type { TriggerRepoInfo } from '@seshboard/protocol';
import { readWorkflows } from './sources/ci.ts';
import { json, readLogin, readRepo, type GhRun } from './sources/gh.ts';
import { readCollaborators } from './sources/issues.ts';

/** Labels read for a repository: enough for any repository a trigger watches, without a long gh call. */
export const REPO_LABELS_MAX = 200;

/** The repository's label names (the first `REPO_LABELS_MAX`); empty when gh can't tell. */
export async function readLabels(gh: GhRun, root: string): Promise<string[]> {
  const result = await gh(['label', 'list', '--json', 'name', '--limit', String(REPO_LABELS_MAX)], root, 15_000);
  if (result.code !== 0 || result.missing) return [];
  const raw = json(result.stdout);
  if (!Array.isArray(raw)) return [];
  const names = raw.flatMap((l) => (typeof (l as { name?: unknown })?.name === 'string' ? [(l as { name: string }).name] : []));
  return [...new Set(names)].slice(0, REPO_LABELS_MAX);
}

/**
 * What the trigger editor (and Duplicate to…) shows about a project's repository; each part that gh can't answer is
 * left empty, with the reason in `problem` when it's the repository or the login.
 */
export async function readRepoInfo(gh: GhRun, root: string): Promise<TriggerRepoInfo> {
  const repo = await readRepo(gh, root);
  if (!repo.ok) return { repo: null, login: null, defaultBranch: null, workflows: [], labels: [], collaborators: null, problem: repo.message };
  const [login, workflows, labels, collaborators] = await Promise.all([readLogin(gh, root), readWorkflows(gh, root), readLabels(gh, root), readCollaborators(gh, root)]);
  return {
    repo: repo.value.repo,
    login: login.ok ? login.value : null,
    defaultBranch: repo.value.defaultBranch,
    workflows: workflows.ok ? workflows.value : [],
    labels,
    collaborators,
    problem: login.ok ? null : login.message,
  };
}
