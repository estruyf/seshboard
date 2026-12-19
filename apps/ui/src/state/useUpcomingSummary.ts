import { useMemo } from 'react';
import { runningHere } from './schedules.ts';
import { useSchedules } from './schedulesStore.ts';
import { nextScheduledRun, upcomingCount, upcomingHint, upcomingNavLabel, type UpcomingHint } from './upcoming.ts';
import { useQueue } from './useQueue.ts';
import { useSessions } from './sessionsStore.ts';
import { useWorktreeCleanup } from './worktreeCleanupStore.ts';

/** What the Upcoming entry (sidebar row, rail button) shows: the count, its hint, and its label for screen readers. */
export interface UpcomingSummary {
  count: number;
  ready: number;
  hint: UpcomingHint | null;
  label: string;
}

/**
 * Upcoming's count and hint across every project, from the queue, the schedules, the reminders (Remind me later) and
 * the next clean-up of worktrees.
 * `now` moves the next run on.
 */
export function useUpcomingSummary(now: number): UpcomingSummary {
  const queue = useQueue();
  const all = useSchedules((s) => s.schedules);
  const computers = useSchedules((s) => s.computers);
  // What runs on this computer: one that runs elsewhere isn't planned here.
  const schedules = useMemo(() => runningHere(all, computers), [all, computers]);
  // The snoozed sessions' times, joined: a string only changes when a reminder does.
  const reminders = useSessions((s) => [...s.sessions.values()].flatMap((x) => (x.remindAt != null && x.remindedAt == null ? [x.remindAt] : [])).sort((a, b) => a - b).join(','));
  const cleanup = useWorktreeCleanup((s) => s.next);
  return useMemo(() => {
    const times = reminders ? reminders.split(',').map(Number) : [];
    const count = upcomingCount(queue.entries.length, schedules, now) + times.length + (cleanup ? 1 : 0);
    const scheduled = nextScheduledRun(schedules, now);
    const nextRun = [scheduled, times[0] ?? null, cleanup && !cleanup.skipped ? cleanup.at : null].filter((t): t is number => t !== null).reduce<number | null>((min, t) => (min === null || t < min ? t : min), null);
    const input = { ready: queue.readyCount, nextRun, count, now };
    return { count, ready: queue.readyCount, hint: upcomingHint(input), label: upcomingNavLabel(input) };
  }, [queue.entries.length, queue.readyCount, schedules, now, reminders, cleanup]);
}
