import type { WakeFire } from '@seshboard/protocol';

/*
 * The events a companion wakes on (#424, Wakes on), each worked out from what Seshboard already knows: its jobs' states,
 * CI runs, pull requests, the commits since the last beta, failed triggers and schedules, and its open questions. One
 * small pure function per event; the engine gathers the inputs and fires each key once.
 */

const HOUR = 3_600_000;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** A job of the companion's waiting under To follow up, and since when (it went quiet with work pending). */
export interface FollowUpJob {
  sessionId: string;
  title: string;
  projectRoot: string | null;
  since: number;
  /** What is pending, in words ("Not pushed"). */
  label: string;
}

/** A job in To follow up longer than `hours`: once per job and quiet spell. */
export function followUpFires(jobs: readonly FollowUpJob[], hours: number, now: number): WakeFire[] {
  return jobs
    .filter((j) => now - j.since >= hours * HOUR)
    .map((j) => ({
      event: 'follow-up',
      key: `follow-up:${j.sessionId}:${j.since}`,
      title: `“${j.title}” waits in To follow up`,
      line: `${j.label}, for ${plural(Math.floor((now - j.since) / HOUR), 'hour', 'hours')}.`,
      sessionId: j.sessionId,
      projectRoot: j.projectRoot,
      url: null,
    }));
}

/** A finished CI run of a project: its workflow (the step), branch, when, and whether it failed. */
export interface CiRun {
  id: string;
  name: string;
  branch: string;
  at: number;
  failed: boolean;
  url: string | null;
}

/** The same CI step failing twice in a row on a branch: once per failing run. */
export function ciTwiceFires(projectRoot: string, runs: readonly CiRun[]): WakeFire[] {
  const byStep = new Map<string, CiRun[]>();
  for (const run of runs) byStep.set(`${run.branch}\n${run.name}`, [...(byStep.get(`${run.branch}\n${run.name}`) ?? []), run]);
  const fires: WakeFire[] = [];
  for (const list of byStep.values()) {
    const [last, before] = [...list].sort((a, b) => b.at - a.at);
    if (!last?.failed || !before?.failed) continue;
    fires.push({ event: 'ci-twice', key: `ci-twice:${projectRoot}:${last.id}`, title: `${last.name} failed twice on ${last.branch}`, line: 'The same CI step failed in its last two runs.', sessionId: null, projectRoot, url: last.url });
  }
  return fires;
}

/** An open pull request of the project's, by someone else. */
export interface PullRequestInfo {
  number: number;
  title: string;
  author: string;
  createdAt: number;
  url: string | null;
}

/** New pull requests from others: opened after `since` (when the event was turned on), once each. */
export function newPrFires(projectRoot: string, prs: readonly PullRequestInfo[], since: number): WakeFire[] {
  return prs
    .filter((pr) => pr.createdAt > since)
    .map((pr) => ({ event: 'new-prs', key: `new-prs:${projectRoot}#${pr.number}`, title: `New pull request #${pr.number} from ${pr.author}`, line: pr.title, sessionId: null, projectRoot, url: pr.url }));
}

/** The commits on a project since its last beta tag (null tag: none yet, counted from the start). */
export interface BetaCount {
  tag: string | null;
  commits: number;
}

/** Commits since the last beta reach `threshold`: once per beta. */
export function betaFires(projectRoot: string, name: string, count: BetaCount | null, threshold: number): WakeFire[] {
  if (!count || count.commits < threshold) return [];
  return [{ event: 'beta-commits', key: `beta-commits:${projectRoot}:${count.tag ?? 'none'}`, title: `${plural(count.commits, 'commit', 'commits')} since ${count.tag ?? 'the last beta'} in ${name}`, line: 'Time for a new beta.', sessionId: null, projectRoot, url: null }];
}

/** A trigger or schedule run that failed. */
export interface AutomationFailure {
  kind: 'trigger' | 'schedule';
  id: string;
  name: string;
  projectRoot: string | null;
  at: number;
  error: string | null;
}

/** A trigger or schedule failed after `since`: once per failed run. */
export function automationFires(failures: readonly AutomationFailure[], since: number): WakeFire[] {
  return failures
    .filter((f) => f.at > since)
    .map((f) => ({ event: 'automation-failed', key: `automation-failed:${f.kind}:${f.id}:${f.at}`, title: `The ${f.kind} “${f.name}” failed`, line: f.error ?? 'Its last run failed.', sessionId: null, projectRoot: f.projectRoot, url: null }));
}

/** An open question of the companion's (ask_user). */
export interface OpenQuestion {
  id: string;
  question: string;
  askedAt: number;
  job: string | null;
}

/** A question unanswered for `hours`: one reminder each. */
export function questionFires(questions: readonly OpenQuestion[], hours: number, now: number): WakeFire[] {
  return questions
    .filter((q) => now - q.askedAt >= hours * HOUR)
    .map((q) => ({ event: 'question-unanswered', key: `question-unanswered:${q.id}`, title: 'A question still waits for you', line: q.question, sessionId: q.job, projectRoot: null, url: null }));
}

/** `gh run list --json databaseId,workflowName,headBranch,conclusion,updatedAt,url` as CI runs: finished ones only. */
export function readCiRuns(json: string): CiRun[] {
  try {
    const rows = JSON.parse(json) as Array<{ databaseId?: unknown; workflowName?: unknown; headBranch?: unknown; conclusion?: unknown; updatedAt?: unknown; url?: unknown; status?: unknown }>;
    return rows.flatMap((r) => {
      if (typeof r.databaseId !== 'number' && typeof r.databaseId !== 'string') return [];
      if (typeof r.conclusion !== 'string' || !r.conclusion) return [];
      const at = Date.parse(String(r.updatedAt));
      return [{ id: String(r.databaseId), name: String(r.workflowName ?? 'CI'), branch: String(r.headBranch ?? ''), at: Number.isFinite(at) ? at : 0, failed: r.conclusion === 'failure' || r.conclusion === 'timed_out', url: typeof r.url === 'string' ? r.url : null }];
    });
  } catch {
    return [];
  }
}

/** `gh pr list --json number,title,author,createdAt,url` as pull requests. */
export function readPullRequests(json: string): PullRequestInfo[] {
  try {
    const rows = JSON.parse(json) as Array<{ number?: unknown; title?: unknown; author?: { login?: unknown } | null; createdAt?: unknown; url?: unknown }>;
    return rows.flatMap((r) => (typeof r.number === 'number' ? [{ number: r.number, title: String(r.title ?? ''), author: String(r.author?.login ?? 'someone'), createdAt: Date.parse(String(r.createdAt)) || 0, url: typeof r.url === 'string' ? r.url : null }] : []));
  } catch {
    return [];
  }
}
