import { useMemo } from 'react';
import type { NamedCompanion } from '@seshboard/protocol/client';
import { engineConnection } from '../engine/connection.ts';
import { useCatchUp } from './catchUpStore.ts';
import { markJobDone, useCompanionSeen } from './companionSeenStore.ts';
import { carryHeldRead, holdRead, releaseRead, useHeldRead } from './heldRead.ts';
import { doneAtOf, followUpOf, jobReviewOf, type FollowUp, type FollowUpAction, type JobReview } from './jobReview.ts';
import { keepUnread, releaseUnread } from './keptUnread.ts';
import { useLooseEnds } from './looseEndsStore.ts';
import { requestGitStep } from './gitStepStore.ts';
import type { RowStatus } from './sidebarRows.ts';
import { useSessions } from './sessionsStore.ts';

/*
 * To review and Follow-up for a companion's jobs in the app (`jobReview.ts` has the rules): what each job's state is
 * now, and what To review's buttons do (read, Review later, Done, the pending step).
 */

export interface JobReviewInfo {
  review: JobReview;
  followUp: FollowUp | null;
}

const NO_ENDS: never[] = [];
const NONE_SET: ReadonlySet<string> = new Set();
const NONE_MAP = new Map<string, never>() as ReadonlyMap<string, never>;

/**
 * Each job's review state, by its session id, from its row's status (`statusOf`), the hold while it is open, what git
 * and its latest briefing say is pending, and Done. The git facts are the loose ends the engine already keeps (no look
 * of its own); only finished jobs ask for them.
 */
export function useJobReviews(companion: Pick<NamedCompanion, 'id' | 'started'> | null, statusOf: (sessionId: string) => RowStatus | undefined): ReadonlyMap<string, JobReviewInfo> {
  // A view that isn't a companion's subscribes to nothing that changes.
  const on = companion !== null;
  const held = useHeldRead((s) => (on ? s.ids : NONE_SET));
  const looseEnds = useLooseEnds((s) => (on ? s.byOwner : NONE_MAP));
  const cards = useCatchUp((s) => (on ? s.cards : NONE_MAP));
  const sessions = useSessions((s) => (on ? s.sessions : NONE_MAP));
  const seen = useCompanionSeen(companion?.id ?? null);
  return useMemo(() => {
    const out = new Map<string, JobReviewInfo>();
    for (const s of companion?.started ?? []) {
      if (s.kind !== 'worker' && s.kind !== 'orchestrator') continue;
      const status = statusOf(s.sessionId);
      // Only a finished job can be to review or a follow-up: the others skip git and the briefing altogether.
      if (status !== 'unread' && status !== 'idle' && status !== null && status !== undefined) {
        out.set(s.sessionId, { review: null, followUp: null });
        continue;
      }
      const followUp = followUpOf({
        looseEnds: looseEnds.get(s.sessionId) ?? NO_ENDS,
        catchUp: cards.get(s.sessionId) ?? null,
        doneAt: doneAtOf(seen, s.sessionId),
        updatedAt: sessions.get(s.sessionId)?.updatedAt ?? s.startedAt,
        merged: sessions.get(s.sessionId)?.mergedPr != null,
      });
      out.set(s.sessionId, { review: jobReviewOf(status, held.has(s.sessionId), followUp), followUp });
    }
    return out;
  }, [companion, statusOf, held, looseEnds, cards, sessions, seen]);
}

const client = () => {
  const state = engineConnection.getSnapshot();
  return state.status === 'connected' ? state.client : null;
};

/**
 * Opening a job's thread reads it: unread, it is marked read and held in To review until you leave the thread.
 * Returns the release, for when the thread closes or shows another job.
 */
export function readJob(job: string): () => void {
  const summary = useSessions.getState().sessions.get(job);
  if (summary?.unread) {
    useSessions.getState().patchSummary(job, { unread: false, viewedAt: Date.now() });
    void client()?.call('sessions.markViewed', { sessionId: job }).catch(() => {});
    holdRead(job);
  }
  return () => {
    releaseRead(job);
    releaseUnread(job);
  };
}

/** Review later: unread again, back in To review (as Mark as unread), and it stays so while it is open. */
export function reviewJobLater(job: string): void {
  keepUnread(job);
  useSessions.getState().patchSummary(job, { unread: true });
  void client()?.call('sessions.markUnviewed', { sessionId: job }).catch(() => {});
}

/** Done: read, out of To review at once, and its pending work closed on purpose (until something new happens in it). */
export function finishJob(companionId: string, job: string): void {
  releaseRead(job);
  releaseUnread(job);
  const summary = useSessions.getState().sessions.get(job);
  if (summary?.unread) {
    useSessions.getState().patchSummary(job, { unread: false, viewedAt: Date.now() });
    void client()?.call('sessions.markViewed', { sessionId: job }).catch(() => {});
  }
  markJobDone(companionId, job, Math.max(Date.now(), summary?.updatedAt ?? 0));
}

/** Opens a job's session from its thread or card: read there, it stays in To review while you look at it. */
export function openJobSession(job: string): void {
  carryHeldRead(job);
  useSessions.getState().select(job);
}

/** The pending step's button: opens the job's session and, for Commit… or Create PR…, the app's own dialog there. */
export function runFollowUp(job: string, action: FollowUpAction): void {
  if (action !== 'open') requestGitStep(job, action);
  openJobSession(job);
}
