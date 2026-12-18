import type { FollowUp } from '@seshboard/protocol/client';
import type { RowStatus } from './sidebarRows.ts';

export { doneAtOf, doneKey, followUpOf, type FollowUp, type FollowUpAction, type FollowUpKind } from '@seshboard/protocol/client';

/*
 * To review and To follow up for the jobs a companion started (#424): a job that finishes its turn is unread, so it
 * waits in To review until you read it. Read while it is open, it stays there until you leave it. Once read, it goes to
 * Done today, unless it still has work pending (`followUpOf`): then it waits in To follow up until the work clears or
 * you close it with Done. Done is the session's own (`markedDoneAt`): marked Done anywhere, the job is done; reopened,
 * it is back where these rules put it. Pure, so tests import it.
 */

/**
 * Where a finished job stands: To review (unread, or read while open), To follow up (read, work pending), done (its
 * session marked Done, whatever it has pending or whether you read it), or none of these.
 */
export type JobReview = 'to-review' | 'follow-up' | 'done' | null;

/**
 * A job's review state from its row's status. `held`: read while you look at it (`heldRead.ts`), so it stays in To
 * review until you leave it. `done`: its session is marked Done (`markedDoneAt`). A job that runs, waits on you or failed
 * is none of these: its own group shows it.
 */
export function jobReviewOf(status: RowStatus | undefined, held: boolean, followUp: FollowUp | null, done = false): JobReview {
  if (status !== 'unread' && status !== 'idle' && status !== null && status !== undefined) return null;
  if (done) return 'done';
  if (status === 'unread') return 'to-review';
  if (held) return 'to-review';
  return followUp ? 'follow-up' : null;
}

/**
 * Up to when you read a job's session, wherever you read it (its row, Home, the phone, the computer it runs on). A
 * finished session that is not unread was read or watched to its end, and a report only comes at a turn's end, which
 * makes it unread: so all its news so far is read (`Infinity`). Otherwise, when you last viewed it, or null.
 */
export function readThrough(status: RowStatus | undefined, viewedAt: number | null | undefined): number | null {
  // Idle between turns (`idle`), or closed (`null`): neither is unread, running, waiting or failed.
  if (status === 'idle' || status === null) return Number.POSITIVE_INFINITY;
  return viewedAt ?? null;
}
