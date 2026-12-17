import type { FollowUp } from '@seshboard/protocol/client';
import type { RowStatus } from './sidebarRows.ts';

export { doneAtOf, doneKey, followUpOf, type FollowUp, type FollowUpAction, type FollowUpKind } from '@seshboard/protocol/client';

/*
 * To review and To follow up for the jobs a companion started (#424): a job that finishes its turn is unread, so it
 * waits in To review until you read it. Read while it is open, it stays there until you leave it. Once read, it goes to
 * Done today, unless it still has work pending (`followUpOf`): then it waits in To follow up until the work clears or
 * you close it with Done. Pure, so tests import it.
 */

/** Where a finished job stands: To review (unread, or read while open), To follow up (read, work pending), or neither. */
export type JobReview = 'to-review' | 'follow-up' | null;

/**
 * A job's review state from its row's status. `held`: read while you look at it (`heldRead.ts`), so it stays in To
 * review until you leave it. A job that runs, waits on you or failed is none of these: its own group shows it.
 */
export function jobReviewOf(status: RowStatus | undefined, held: boolean, followUp: FollowUp | null): JobReview {
  if (status === 'unread') return 'to-review';
  if (status !== 'idle' && status !== null && status !== undefined) return null;
  if (held) return 'to-review';
  return followUp ? 'follow-up' : null;
}
