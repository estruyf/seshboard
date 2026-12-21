import { removedWorktreesMessage, type WorktreeCleanupRun } from '@seshboard/protocol/client';
import type { AttentionEvent } from './attention.ts';

/**
 * What a clean-up of worktrees (#545) tells you, as one notification: "Removed 6 worktrees, freed 4.2 GB". Nothing when
 * nothing went. One you ran yourself says so in the window, so it only notifies once you are looking elsewhere.
 */
export function worktreeAlerts(run: Pick<WorktreeCleanupRun, 'how' | 'removed' | 'freedBytes' | 'items'>, focused: boolean): AttentionEvent[] {
  if (run.removed === 0 || (run.how === 'hand' && focused)) return [];
  const projects = [...new Set(run.items.filter((i) => i.result === 'removed').map((i) => i.project))];
  return [{ kind: 'worktrees-cleaned', sessionId: '', worktrees: true, title: removedWorktreesMessage(run.removed, run.freedBytes), body: `In ${projects.length > 3 ? `${projects.slice(0, 2).join(', ')} and ${projects.length - 2} more projects` : projects.join(', ')}.` }];
}
