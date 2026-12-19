import { nextRuns, type ScheduleRule } from './schedules.ts';
import type { WorktreeCleanupSettings } from './worktreeCleanupSchema.ts';

// Cleaning up finished worktrees on a schedule (#545), in plain TypeScript (no zod): the choices Settings offers, and
// when the next run is. What may go is the group rule (`worktreeGroups.ts`) and the engine's `cleanupCandidates`.

/** Days without activity before a worktree may go. */
export const CLEANUP_DAYS = [3, 7, 14, 30] as const;

export const DEFAULT_WORKTREE_CLEANUP: WorktreeCleanupSettings = { enabled: false, repeat: 'weekly', day: 1, time: '09:00', afterDays: 14, deleteBranches: false };

/** When it runs, as a schedule's rule: local time, so it follows the time zone and daylight saving as schedules do. */
export const cleanupRule = (settings: Pick<WorktreeCleanupSettings, 'repeat' | 'day' | 'time'>): ScheduleRule =>
  settings.repeat === 'daily' ? { kind: 'daily', time: settings.time } : { kind: 'weekly', days: [settings.day], time: settings.time };

/** The next run after `now`, or null while it is off. */
export const nextCleanup = (settings: WorktreeCleanupSettings, now: number): number | null => (settings.enabled ? (nextRuns(cleanupRule(settings), now, 1)[0]?.getTime() ?? null) : null);
