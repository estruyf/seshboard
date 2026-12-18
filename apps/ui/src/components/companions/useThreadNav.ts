import { useEffect, useMemo } from 'react';
import { startOfDay } from '@seshboard/protocol/client';
import { keepThreadNav, useCompanionThread } from '../../state/companionThreadStore.ts';
import { useCompanionTray } from '../../state/companionTrayStore.ts';
import { useStableCallback } from '../../lib/useStableCallback.ts';
import type { ChatJob } from './companionReplyState.ts';
import { moveOn, navIds, navPlace, startNav, trayIds, type NavPlace } from './threadNav.ts';

/*
 * Previous, next and Done's move to the next job in a companion's open thread (#424), over the rules in `threadNav.ts`.
 * The run starts from the state the job is in when its thread opens (the tray state you opened it from), and is kept in
 * the thread store until a thread opens from somewhere else.
 */

export interface ThreadNavigation {
  /** "2 of 3" and the jobs either side; null with no thread open. */
  place: NavPlace | null;
  /** Opens another job of the run (Previous, Next). */
  go(job: string): void;
  /**
   * Done or Review later on `job`: opens the next job still in the run's state, or closes the thread and shows that
   * state in the tray when none is left. Nothing when `job` isn't the open thread's.
   */
  moveOn(job: string): void;
}

export function useThreadNav(companionId: string | null, chatSessionId: string, openJob: string | null, jobs: readonly ChatJob[], now: number): ThreadNavigation {
  const stored = useCompanionThread((s) => s.nav[chatSessionId] ?? null);
  const byId = useMemo(() => new Map(jobs.map((job) => [job.id, job])), [jobs]);
  const current = openJob ? byId.get(openJob) : undefined;
  const day = startOfDay(now);
  const nav = useMemo(() => {
    if (!openJob || !current) return null;
    // The store keeps a run only for the job it opened (`setThread` drops it when a thread opens from elsewhere).
    if (stored) return stored;
    return startNav(current.state, trayIds(jobs, current.state, day), openJob);
  }, [openJob, current, stored, jobs, day]);
  // Pinned once the thread opens, so a job that changes state while you look at it keeps the run it opened in.
  useEffect(() => {
    if (openJob && nav && nav !== stored) keepThreadNav(chatSessionId, openJob, nav);
  }, [chatSessionId, openJob, nav, stored]);
  const live = useMemo(() => (nav ? trayIds(jobs, nav.state, day) : []), [nav, jobs, day]);
  const ids = useMemo(() => (nav ? navIds(nav, live, (id) => byId.has(id)) : []), [nav, live, byId]);
  const place = openJob ? navPlace(ids, openJob) : null;
  const go = useStableCallback((job: string) => {
    if (nav) useCompanionThread.getState().setThread(chatSessionId, job, { ...nav, ids });
  });
  const moveOnFrom = useStableCallback((job: string) => {
    if (!nav || job !== useCompanionThread.getState().open[chatSessionId]) return;
    const step = moveOn(nav, job, live, (id) => byId.has(id));
    if (step.open) return useCompanionThread.getState().setThread(chatSessionId, step.open, step.nav);
    useCompanionThread.getState().setThread(chatSessionId, null);
    // None left: the tray shows that state, empty.
    if (companionId) {
      const needsYou = useCompanionTray.getState().choices[companionId]?.needsYou ?? jobs.filter((j) => j.state === 'needs-you').length;
      useCompanionTray.getState().choose(companionId, { open: true, state: nav.state, needsYou });
    }
  });
  return { place, go, moveOn: moveOnFrom };
}
