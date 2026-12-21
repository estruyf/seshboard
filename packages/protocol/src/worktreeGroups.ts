import type { WorktreeEntry } from './worktrees.ts';

// Which group a worktree belongs in and why, in plain TypeScript (no zod): the Worktrees tab shows it and the engine's
// clean-up on a schedule removes by it, so the two never disagree about what is safe to remove.

/** No activity for this many days, and a pushed worktree counts as probably done. */
export const WORKTREE_INACTIVE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The worktree overview's groups. Reading holds the worktrees whose changes and commits are still being
 * read (a repository with dozens of them lists at once and fills in): nothing is decided about them until they are in.
 */
export type WorktreeGroup = 'main' | 'safe' | 'done' | 'keep' | 'stale' | 'reading';

/**
 * The facts of this worktree are not in yet, so none of what follows from them can be judged. A missing folder is no
 * exception: its branch may still hold commits nobody pushed, and deleting the branch with it would lose them.
 */
export const isPendingWorktree = (entry: WorktreeEntry) => entry.factsPending === true;

/** Something the facts rest on couldn't be read, or isn't read yet: never a reason to call it clean, pushed or safe to delete a branch of. */
export const worktreeMayHoldWork = (entry: WorktreeEntry) => isPendingWorktree(entry) || entry.unreadable === true;

/** How the sessions in a worktree stand, from the sidebar's rows. */
export interface WorktreeSessions {
  /** Sessions working there (or waiting for you). */
  busy: number;
  /** Of those, the ones waiting for you. */
  needsYou: number;
  /** A Claude Code process is open there, idle. */
  open: number;
  total: number;
}
export const NO_WORKTREE_SESSIONS: WorktreeSessions = { busy: 0, needsYou: 0, open: 0, total: 0 };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Merged by ancestry, or its pull request was merged (a squash merge leaves the branch's own commits behind). Not while its facts are unknown. */
export const isMergedWorktree = (entry: WorktreeEntry) => !isPendingWorktree(entry) && (entry.merged || entry.pr?.state === 'merged');

/** Why a worktree can't be picked for clean-up; null when it can. The engine refuses the same. */
export function worktreeLockReason(entry: WorktreeEntry, sessions: WorktreeSessions): string | null {
  if (entry.isMain) return 'The main checkout is never removed';
  if (entry.isLocked) return `Locked by git${entry.lockReason ? `: ${entry.lockReason}` : ''}`;
  // Never pickable on placeholders (a missing folder too: its branch may hold commits): not known yet.
  if (isPendingWorktree(entry)) return 'Still reading its changes';
  if (entry.missing) return null;
  if (sessions.busy > 0) return 'A session is working here';
  if (entry.uncommitted > 0) return `${plural(entry.uncommitted, 'uncommitted change', 'uncommitted changes')}: commit or revert first`;
  return null;
}

/** Which group a worktree belongs in, and (for Keep) the reason. */
export function classifyWorktree(entry: WorktreeEntry, sessions: WorktreeSessions, now: number, inactiveDays = WORKTREE_INACTIVE_DAYS): { group: WorktreeGroup; reason: string | null } {
  if (entry.isMain) return { group: 'main', reason: null };
  if (entry.missing) return { group: 'stale', reason: null };
  if (isPendingWorktree(entry)) return { group: 'reading', reason: null };
  const clean = entry.uncommitted === 0 && !entry.unreadable && sessions.busy === 0 && !entry.isLocked;
  const inactive = entry.lastActivity === null || now - entry.lastActivity >= inactiveDays * DAY_MS;
  // Only worktrees Claude Code made are suggested; others are listed, and removed only when you pick them.
  if (clean && entry.underClaudeDir) {
    if (isMergedWorktree(entry) || entry.ahead === 0) return { group: 'safe', reason: null };
    if ((entry.pushed || entry.pr?.state === 'open') && inactive) return { group: 'done', reason: null };
  }
  return { group: 'keep', reason: keepReason(entry, sessions, inactive, inactiveDays) };
}

function keepReason(entry: WorktreeEntry, sessions: WorktreeSessions, inactive: boolean, inactiveDays: number): string {
  if (sessions.busy > 0) return 'A session is working here';
  if (entry.uncommitted > 0) return plural(entry.uncommitted, 'uncommitted change', 'uncommitted changes');
  if (entry.isLocked) return 'Locked by git';
  if (entry.unreadable) return "Couldn't read all of it: check before removing";
  if (entry.unpushed > 0) return entry.unpushed === 1 ? "1 commit isn't pushed anywhere" : `${entry.unpushed} commits aren't pushed anywhere`;
  if (!entry.underClaudeDir) return 'Outside .claude/worktrees';
  if (!inactive) return `Active in the last ${inactiveDays} days`;
  return 'Not merged';
}

/** Bytes as Finder shows them (decimal): "0 B", "612 MB", "3.7 GB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${value >= 100 || unit < 2 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, '')} ${units[unit]}`;
}

/** The toast and the notification after a clean-up: "Removed 3 worktrees, freed 1.2 GB". */
export function removedWorktreesMessage(removed: number, bytes: number): string {
  const what = `Removed ${plural(removed, 'worktree', 'worktrees')}`;
  return bytes > 0 ? `${what}, freed ${formatBytes(bytes)}` : what;
}
