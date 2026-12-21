import { z } from 'zod';

// Cleaning up finished worktrees on a schedule (#545): what is stored and sent. The choices and the next run are in
// `worktreeCleanup.ts`, without zod, for the UI.

/** Settings › Projects and sessions › Clean up worktrees. Read field by field: one that doesn't fit is its default. */
export const WorktreeCleanupSettings = z.object({
  /** Off until you turn it on. */
  enabled: z.boolean().default(false).catch(false),
  repeat: z.enum(['daily', 'weekly']).default('weekly').catch('weekly'),
  /** The day of a weekly run, 0 (Sunday) to 6 (Saturday). */
  day: z.number().int().min(0).max(6).default(1).catch(1),
  /** The local time, `HH:MM`. */
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default('09:00').catch('09:00'),
  /** Only worktrees without activity for this many days. */
  afterDays: z.union([z.literal(3), z.literal(7), z.literal(14), z.literal(30)]).default(14).catch(14),
  /** Delete the branch with the worktree, after saving a recovery ref. */
  deleteBranches: z.boolean().default(false).catch(false),
});
export type WorktreeCleanupSettings = z.infer<typeof WorktreeCleanupSettings>;

/** A change of the settings: what it leaves out stays. A value that doesn't fit is refused, not replaced. */
export const WorktreeCleanupChange = z.object({
  enabled: z.boolean().optional(),
  repeat: z.enum(['daily', 'weekly']).optional(),
  day: z.number().int().min(0).max(6).optional(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Pick a time').optional(),
  afterDays: z.union([z.literal(3), z.literal(7), z.literal(14), z.literal(30)]).optional(),
  deleteBranches: z.boolean().optional(),
});
export type WorktreeCleanupChange = z.infer<typeof WorktreeCleanupChange>;

/**
 * Why a worktree stays. The first ones are the group rule's, the rest are the clean-up's own: it never asks, so it is
 * stricter than the Worktrees tab.
 */
export const WorktreeSkipCode = z.enum([
  'NOT_READ', // Its changes or commits couldn't be read.
  'OUTSIDE', // Not under .claude/worktrees.
  'STALE', // Its folder is gone; git still lists it.
  'LOCKED',
  'SESSION_BUSY',
  'SESSION_OPEN',
  'UNCOMMITTED',
  'NOT_MERGED',
  'NOT_IN_PR', // Its pull request was merged, without all of these commits.
  'ACTIVE',
  'PINNED',
  'QUEUED',
  'REMINDER',
  'SCHEDULE',
  'IN_USE', // A terminal, a pipeline run, a trigger or a project uses the folder.
  'IGNORED_FILES',
  'CHANGED', // It changed between the look and its turn.
  'INTERRUPTED', // Seshboard quit while it was being removed.
  'FAILED', // Git refused.
]);
export type WorktreeSkipCode = z.infer<typeof WorktreeSkipCode>;

export const WorktreeCleanupItem = z.object({
  /** The repository's main checkout, and what its project is called. */
  root: z.string(),
  project: z.string(),
  path: z.string(),
  name: z.string(),
  branch: z.string().nullable(),
  /** `removing`: its turn now (or when Seshboard quit). `would`: the preview's, nothing happened. */
  result: z.enum(['would', 'removing', 'removed', 'skipped']),
  code: WorktreeSkipCode.nullable(),
  /** Why it was skipped, in a few words ("2 uncommitted changes"); names the file for `IGNORED_FILES`. */
  reason: z.string().nullable(),
  /** Its size on disk; null when it wasn't measured. */
  bytes: z.number().nullable(),
  branchDeleted: z.boolean(),
  /** The ref that keeps the deleted branch's commits. */
  recoveryRef: z.string().nullable(),
});
export type WorktreeCleanupItem = z.infer<typeof WorktreeCleanupItem>;

/** A project nothing was looked at in, and why ("Couldn't fetch: …", "Turned off for this project"). */
export const WorktreeCleanupProjectSkip = z.object({ root: z.string(), project: z.string(), reason: z.string() });
export type WorktreeCleanupProjectSkip = z.infer<typeof WorktreeCleanupProjectSkip>;

/** What would go now and what would stay. */
export const WorktreeCleanupPreview = z.object({ items: z.array(WorktreeCleanupItem), projects: z.array(WorktreeCleanupProjectSkip) });
export type WorktreeCleanupPreview = z.infer<typeof WorktreeCleanupPreview>;

/** How a run started: at its time, late (the computer was off or asleep), after one that was interrupted, or by you. */
export const WorktreeCleanupHow = z.enum(['schedule', 'missed', 'resumed', 'hand']);
export type WorktreeCleanupHow = z.infer<typeof WorktreeCleanupHow>;

/** One run, for the history. */
export const WorktreeCleanupRun = z.object({
  id: z.number().int(),
  startedAt: z.number(),
  /** Null while it runs. */
  finishedAt: z.number().nullable(),
  how: WorktreeCleanupHow,
  /** Seshboard quit (or crashed) before it was done. */
  interrupted: z.boolean(),
  removed: z.number().int(),
  freedBytes: z.number(),
  items: z.array(WorktreeCleanupItem),
  projects: z.array(WorktreeCleanupProjectSkip),
});
export type WorktreeCleanupRun = z.infer<typeof WorktreeCleanupRun>;

/** What every window shows: the settings, the next run (and whether you skipped it) and whether one runs now. */
export const WorktreeCleanupState = z.object({
  settings: WorktreeCleanupSettings,
  next: z.object({ at: z.number(), skipped: z.boolean() }).nullable(),
  running: z.boolean(),
});
export type WorktreeCleanupState = z.infer<typeof WorktreeCleanupState>;
