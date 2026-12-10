/**
 * "PR merged moves to Done" (session triage): which sessions a merged pull request moves to Done. Pure, so every case
 * can be tested; the engine applies it after a look at loose ends (`looseEndsWatcher.ts`), with no window open too.
 *
 * Whose is the pull request: the newest session on its branch, as for loose ends (`looseEnds.ts`), or the session a
 * pipeline run started from. A run row of its own (a run started from New session) takes the merge of the branch its
 * step sessions worked on: `runCandidate` makes it a candidate, so the same rules apply to it.
 */
import { listedInMainList } from '@seshboard/protocol';
import type { RepoFacts } from './looseEnds.ts';

/** A session of the repository, with what decides whether a merge may move it. */
export interface MergeCandidate {
  id: string;
  branch: string | null;
  updatedAt: number;
  /** In the main list now (not in Done already). */
  listed: boolean;
  pinned: boolean;
  working: boolean;
  /** Needs you, or failed. */
  attention: boolean;
  /** Running in Seshboard. */
  openInApp: boolean;
  restoredAt: number | null;
  /** The pull request whose merge moved it before: that merge is handled. */
  donePr: number | null;
  /** It still has loose ends (files not committed, say): work not finished, so it stays where it is. */
  looseEnds: boolean;
}

/** A run row of its own, with what decides whether a merge may move it. */
export interface RunToMove {
  id: string;
  /** Still going, waiting or paused: the run is work in progress. */
  goesOn: boolean;
  updatedAt: number;
  archivedAt: number | null;
  restoredAt: number | null;
  donePr?: number | null;
}

/**
 * The run row as a candidate. Its step sessions (`steps`) say whether anything of it works, waits for you or is open
 * in Seshboard, and carry its newest activity. Pinned when a step is (a pinned session never moves on a merge); it has no branch of its own, its steps' branches lead to it.
 */
export function runCandidate(run: RunToMove, steps: readonly MergeCandidate[], looseEnds: boolean, now: number, archiveAfterDays: number): MergeCandidate {
  const any = (key: 'pinned' | 'working' | 'attention' | 'openInApp') => steps.some((s) => s[key]);
  const updatedAt = Math.max(run.updatedAt, ...steps.map((s) => s.updatedAt));
  const working = run.goesOn || any('working');
  const attention = any('attention');
  const openInApp = any('openInApp');
  const pinned = any('pinned');
  const listed = listedInMainList({ attention, working, pinned, archivedAt: run.archivedAt, restoredAt: run.restoredAt, unread: false, updatedAt, openInApp, keep: looseEnds }, now, archiveAfterDays);
  return { id: run.id, branch: null, updatedAt, listed, pinned, working, attention, openInApp, restoredAt: run.restoredAt, donePr: run.donePr ?? null, looseEnds };
}

export interface MergedMove {
  sessionId: string;
  pr: number;
}

/**
 * The sessions to move to Done for the merged pull requests in `repo`. Left alone: pinned, working, waiting or failed,
 * running in Seshboard, with loose ends left, already in Done, reopened by you after the merge or active since, and a merge already handled
 * (its number in `donePr`), so Reopen sticks.
 */
export function mergedMoves(repo: Pick<RepoFacts, 'baseBranch' | 'pullRequests'>, sessions: readonly MergeCandidate[], ownerOf: (sessionId: string) => string = (id) => id): MergedMove[] {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const moves = new Map<string, number>();
  for (const [branch, pr] of repo.pullRequests ?? []) {
    if (pr.state !== 'merged' || branch === repo.baseBranch || !pr.mergedAt) continue;
    const mergedAt = pr.mergedAt;
    const newest = sessions.filter((s) => s.branch === branch).reduce<MergeCandidate | null>((best, s) => (!best || s.updatedAt > best.updatedAt ? s : best), null);
    if (!newest) continue;
    const owner = byId.get(ownerOf(newest.id));
    if (!owner || moves.has(owner.id)) continue;
    if (owner.donePr === pr.number || !owner.listed) continue;
    if (owner.pinned || owner.working || owner.attention || owner.openInApp || owner.looseEnds) continue;
    if ((owner.restoredAt !== null && owner.restoredAt >= mergedAt) || owner.updatedAt > mergedAt) continue;
    moves.set(owner.id, pr.number);
  }
  return [...moves].map(([sessionId, pr]) => ({ sessionId, pr }));
}
