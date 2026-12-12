import type { CatchUp } from './catchUp.ts';
import type { GitLooseEnd } from './looseEnds.ts';

/*
 * What a companion's job (#424) still has pending once it finished: changes not committed or pushed, the session's own
 * next step, or a question back to you. Read with work pending, a job waits under To follow up; the app works it out
 * for its panel, the engine for the phone's. Done closes it on purpose. Plain TypeScript, no zod.
 */

/** What a job still has pending, most urgent first. */
export type FollowUpKind = 'question' | 'uncommitted' | 'unpushed' | 'next';

/** The app's own action for a pending step: Commit…, Create pull request…, or just opening the session. */
export type FollowUpAction = 'commit' | 'create-pr' | 'open';

export interface FollowUp {
  kind: FollowUpKind;
  /** The step in words, for the card: "Uncommitted changes", "Not pushed", "Next: commit the changes". */
  label: string;
  action: FollowUpAction;
  /** The button's words: "Commit…", "Create PR…", "Open session". */
  actionLabel: string;
}

/** "Commit the changes" as it follows "Next: ". */
const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

const ACTION_LABEL: Record<FollowUpAction, string> = { commit: 'Commit…', 'create-pr': 'Create PR…', open: 'Open session' };

const step = (kind: FollowUpKind, label: string, action: FollowUpAction): FollowUp => ({ kind, label, action, actionLabel: ACTION_LABEL[action] });

/**
 * What a job still has pending, or null. `looseEnds` is what the engine found the session left behind in git (its
 * worktree's uncommitted files, its branch's commits on no remote and not on the base branch); `catchUp` its latest
 * turn's briefing (its next step, and whether it asked you something back). `doneAt`: you closed it with Done at that
 * time, so nothing from before counts; new activity (`updatedAt` later) brings the guard back. `merged`: its pull request
 * merged and moved it to Done (`mergedPr`), so its commits landed: no Not pushed, and the briefing's next step is stale.
 */
export function followUpOf(input: {
  looseEnds: readonly GitLooseEnd[];
  catchUp: Pick<CatchUp, 'state' | 'need'> | null;
  doneAt: number | null;
  updatedAt: number;
  merged?: boolean;
}): FollowUp | null {
  if (input.doneAt !== null && input.doneAt >= input.updatedAt) return null;
  const need = input.catchUp?.state === 'finished' ? input.catchUp.need : null;
  // Its last reply asked you something (or its tests failed): the answer is yours to give, in the session.
  if (need?.kind === 'reply') return step('question', `Next: ${lowerFirst(need.title)}`, 'open');
  const uncommitted = input.looseEnds.find((e) => e.kind === 'uncommitted');
  if (uncommitted) return step('uncommitted', 'Uncommitted changes', 'commit');
  // Merged: what is left in git is uncommitted only (handled above), and the step written before the merge is done.
  if (input.merged) return null;
  const unpushed = input.looseEnds.find((e) => e.kind === 'unpushed');
  if (unpushed) return step('unpushed', 'Not pushed', 'create-pr');
  if (need?.kind === 'commit') return step('next', `Next: ${lowerFirst(need.title)}`, 'commit');
  if (need?.kind === 'review') return step('next', `Next: ${lowerFirst(need.title)}`, 'open');
  return null;
}

/** The key in a companion's seen map that holds when you closed a job with Done. */
export const doneKey = (job: string): string => `done:${job}`;

/** When you closed a job with Done, from its companion's seen map, or null. */
export const doneAtOf = (seen: Readonly<Record<string, number>>, job: string): number | null => seen[doneKey(job)] ?? null;

/** The key of when you last read a job (in its thread, its session or Done), in its companion's seen map. */
export const readKey = (job: string): string => `read:${job}`;

/** When you last read a job, from its companion's seen map, or null. */
export const readAtOf = (seen: Readonly<Record<string, number>>, job: string): number | null => seen[readKey(job)] ?? null;

/**
 * When a finished job last changed for you: its last activity, or later, when you read it or closed it with Done. A job
 * that finished yesterday and that you read today is in Done today, on this computer's sessions and other computers'.
 */
export const jobTouchedAt = (seen: Readonly<Record<string, number>>, job: string, updatedAt: number | null): number | null => {
  const latest = Math.max(updatedAt ?? 0, readAtOf(seen, job) ?? 0, doneAtOf(seen, job) ?? 0);
  return latest > 0 ? latest : null;
};
