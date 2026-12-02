import { forkRunsQuery, isPullRequestRun, RUN_FIELDS, runQuery, TRIGGER_LOG_LINES, type CiRunItem } from '@seshboard/protocol';
import { cleanLog, tail } from '../../git/prChecks.ts';
import { json, readFailure, type GhRun, type SourceRead } from './gh.ts';

/**
 * CI fails on a branch: the failed workflow runs on the branch, newest first, of the trigger's workflows (all of them
 * when it names none). A run of a pull request from a fork is left out, even when the fork's branch has the same name:
 * that code isn't on the branch the trigger watches, and its log is text someone outside the repository wrote. Which
 * runs are a fork's is asked only when a pull request's run is in the answer; when that can't be read, those runs wait
 * for the next check rather than start.
 */
export async function readFailedRuns(gh: GhRun, root: string, branch: string, workflows: readonly string[]): Promise<SourceRead<CiRunItem[]>> {
  const result = await gh(runQuery(branch), root, 20_000);
  if (result.code !== 0 || result.missing) return readFailure(result);
  const raw = json(result.stdout);
  if (!Array.isArray(raw)) return { ok: false, message: "gh's answer didn't read", rateLimited: false };
  const wanted = new Set(workflows.map((w) => w.toLowerCase()));
  const ownRuns = await ownPullRequestRuns(gh, root, branch, raw);
  const runs = raw.flatMap((r): CiRunItem[] => {
    const run = r as (Partial<CiRunItem> & { event?: string }) | null;
    if (run && isPullRequestRun(run.event) && typeof run.databaseId === 'number' && !ownRuns.has(run.databaseId)) return [];
    if (!run || typeof run.databaseId !== 'number' || typeof run.workflowName !== 'string' || typeof run.headSha !== 'string' || typeof run.url !== 'string') return [];
    if (wanted.size > 0 && !wanted.has(run.workflowName.toLowerCase())) return [];
    return [
      {
        databaseId: run.databaseId,
        number: typeof run.number === 'number' ? run.number : undefined,
        workflowName: run.workflowName,
        headSha: run.headSha,
        headBranch: typeof run.headBranch === 'string' ? run.headBranch : branch,
        url: run.url,
        createdAt: typeof run.createdAt === 'string' ? run.createdAt : '',
        displayTitle: typeof run.displayTitle === 'string' ? run.displayTitle : '',
      },
    ];
  });
  return { ok: true, value: runs };
}

/** The latest finished run of a workflow on a branch, and how it ended. */
export interface LatestRun extends CiRunItem {
  conclusion: string;
}

/** How many runs are read to find a workflow's latest finished one: its own, or (by name) the branch's of all workflows. */
const LATEST_RUNS = 50;

/**
 * The latest finished run of a workflow on a branch, read again before a waiting failure starts: still that failure,
 * passed on a re-run, or a later run (that passed, or failed again). Null when none of the runs read is one of it.
 * Asked with `--workflow`, so a busy branch's other workflows can't push its runs out of the answer. Only when gh says
 * the workflow isn't there or isn't unique (renamed, deleted, two of the name) are the branch's runs read and matched
 * by `workflowName`, as `readFailedRuns` does: otherwise that failure would wait for good.
 */
export async function readLatestRun(gh: GhRun, root: string, branch: string, workflow: string): Promise<SourceRead<LatestRun | null>> {
  const fields = ['--json', `${RUN_FIELDS},status,conclusion`, '--limit', String(LATEST_RUNS)];
  let result = await gh(['run', 'list', '--branch', branch, '--workflow', workflow, ...fields], root, 20_000);
  if (result.code !== 0 || result.missing) {
    const failure = readFailure(result);
    if (!failure.notFound) return failure;
    result = await gh(['run', 'list', '--branch', branch, ...fields], root, 20_000);
    if (result.code !== 0 || result.missing) return readFailure(result);
  }
  const raw = json(result.stdout);
  if (!Array.isArray(raw)) return { ok: false, message: "gh's answer didn't read", rateLimited: false };
  const wanted = workflow.toLowerCase();
  for (const r of raw) {
    const run = r as Partial<CiRunItem> & { status?: unknown; conclusion?: unknown };
    if (!run || typeof run.databaseId !== 'number' || typeof run.headSha !== 'string' || run.status !== 'completed') continue;
    if (typeof run.workflowName !== 'string' || run.workflowName.toLowerCase() !== wanted) continue;
    return {
      ok: true,
      value: {
        databaseId: run.databaseId,
        number: typeof run.number === 'number' ? run.number : undefined,
        workflowName: run.workflowName,
        headSha: run.headSha,
        headBranch: typeof run.headBranch === 'string' ? run.headBranch : branch,
        url: typeof run.url === 'string' ? run.url : '',
        createdAt: typeof run.createdAt === 'string' ? run.createdAt : '',
        displayTitle: typeof run.displayTitle === 'string' ? run.displayTitle : '',
        conclusion: typeof run.conclusion === 'string' ? run.conclusion.toLowerCase() : '',
      },
    };
  }
  return { ok: true, value: null };
}

/** The end of a failed run's log (`gh run view --log-failed`), its last `TRIGGER_LOG_LINES` lines; null when it can't be read. */
export async function readFailedLog(gh: GhRun, root: string, runId: string): Promise<string | null> {
  const result = await gh(['run', 'view', runId, '--log-failed'], root, 60_000);
  if (result.code !== 0 || result.missing) return null;
  const log = tail(cleanLog(result.stdout), TRIGGER_LOG_LINES);
  return log.trim() ? log : null;
}

/** The workflows of the project's repository, for the editor's chips. */
export async function readWorkflows(gh: GhRun, root: string): Promise<SourceRead<string[]>> {
  const result = await gh(['workflow', 'list', '--json', 'name', '--limit', '50'], root, 15_000);
  if (result.code !== 0 || result.missing) return readFailure(result);
  const raw = json(result.stdout);
  if (!Array.isArray(raw)) return { ok: false, message: "gh's answer didn't read", rateLimited: false };
  const names = raw.flatMap((w) => (typeof (w as { name?: unknown })?.name === 'string' ? [(w as { name: string }).name] : []));
  return { ok: true, value: [...new Set(names)] };
}

/**
 * The ids of the pull request runs in `raw` whose code is this repository's own, not a fork's. Empty when there are
 * none, or when gh can't say: then every pull request run is left out of this check.
 */
async function ownPullRequestRuns(gh: GhRun, root: string, branch: string, raw: readonly unknown[]): Promise<Set<number>> {
  const ids = raw.flatMap((r) => {
    const run = r as { databaseId?: unknown; event?: string } | null;
    return run && typeof run.databaseId === 'number' && isPullRequestRun(run.event) ? [run.databaseId] : [];
  });
  if (ids.length === 0) return new Set();
  const result = await gh(forkRunsQuery(branch), root, 20_000);
  if (result.code !== 0 || result.missing) return new Set();
  const forks = json(result.stdout);
  if (!Array.isArray(forks)) return new Set();
  const fromForks = new Set(forks.filter((id): id is number => typeof id === 'number'));
  return new Set(ids.filter((id) => !fromForks.has(id)));
}
