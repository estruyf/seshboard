import { formatPast, removedWorktreesMessage, type WorktreeCleanupItem, type WorktreeCleanupPreview, type WorktreeCleanupRun, type WorktreeSize } from '@seshboard/protocol/client';
import { formatBytes } from './worktreeGroups.ts';

// What the scheduled worktree clean-up (#545) says about a preview and its past runs, without React or the stores.

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** "6 worktrees would go and free 4.2 GB. 3 stay." While sizes are still measured: "at least 1.1 GB so far". */
export function previewLine(preview: WorktreeCleanupPreview, sizes: ReadonlyMap<string, WorktreeSize>): string {
  const go = preview.items.filter((i) => i.result === 'would');
  const stay = preview.items.length - go.length;
  const rest = stay > 0 ? ` ${stay === 1 ? '1 stays' : `${stay} stay`}.` : '';
  if (go.length === 0) return `Nothing would go now.${rest}`;
  const known = go.flatMap((i) => sizes.get(i.path) ?? []);
  const bytes = known.reduce((sum, size) => sum + size.bytes, 0);
  const space = known.length < go.length ? (bytes > 0 ? ` and free at least ${formatBytes(bytes)} (still measuring)` : '. Measuring their size…') : ` and free ${formatBytes(bytes)}`;
  return `${count(go.length, 'worktree')} would go${space}${space.endsWith('…') ? '' : '.'}${rest}`;
}

/** A past run in one line: "Removed 6 worktrees, freed 4.2 GB", or that there was nothing to remove. */
export const runLine = (run: Pick<WorktreeCleanupRun, 'removed' | 'freedBytes'>): string => (run.removed > 0 ? removedWorktreesMessage(run.removed, run.freedBytes) : 'Nothing to remove');

/** When a run was and why then: "Mon 09:00", "Mon 11:12, late: the computer was off or asleep at its time". */
export function runWhen(run: Pick<WorktreeCleanupRun, 'startedAt' | 'how' | 'interrupted'>, now: number): string {
  const why = { schedule: '', missed: ', late: Seshboard was closed or the computer asleep', resumed: ', the rest of an interrupted run', hand: ', run by you' }[run.how];
  return `${formatPast(run.startedAt, now)}${why}${run.interrupted ? ', interrupted' : ''}`;
}

/** Items by project, in the order they came. */
export function byProject<T extends Pick<WorktreeCleanupItem, 'root' | 'project'>>(items: readonly T[]): Array<{ root: string; project: string; items: T[] }> {
  const groups = new Map<string, { root: string; project: string; items: T[] }>();
  for (const item of items) {
    const group = groups.get(item.root) ?? { root: item.root, project: item.project, items: [] };
    group.items.push(item);
    groups.set(item.root, group);
  }
  return [...groups.values()];
}
