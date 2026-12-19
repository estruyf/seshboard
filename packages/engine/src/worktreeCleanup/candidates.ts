import { classifyWorktree, type WorktreeEntry, type WorktreeSkipCode } from '@seshboard/protocol';

// What the clean-up on a schedule (#545) may remove, without git, the engine or a clock: the Worktrees tab's "Safe to
// remove" (`classifyWorktree`), and on top of it everything nobody is there to be asked about. Whatever isn't known
// keeps the worktree.

/** What uses a worktree's folder here, as Seshboard knows it. */
export interface WorktreeUse {
  /** Sessions working there or waiting for you. */
  busy: number;
  /** Sessions open there, idle: in Seshboard, a terminal or an editor. */
  open: number;
  pinned: boolean;
  /** A message or session waits to start there, or resumes there once a usage limit resets. */
  queued: boolean;
  reminder: boolean;
  schedule: boolean;
  /** Something else that uses the folder, in words ("A terminal is running there"); null for nothing. */
  other: string | null;
}
export const NO_USE: WorktreeUse = { busy: 0, open: 0, pinned: false, queued: false, reminder: false, schedule: false, other: null };

/** What takes a closer look at one worktree, read only for those that pass everything else. */
export interface CloserLook {
  /** Ignored files that aren't in the main checkout as they are here (the first few), and how many there are. */
  lost: { files: string[]; total: number };
  /** Every commit of its own is in the base, or in the pull request that was merged. */
  merged: boolean;
}

export interface Skip {
  code: WorktreeSkipCode;
  reason: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const skip = (code: WorktreeSkipCode, reason: string): Skip => ({ code, reason });

/** Why a worktree stays, as far as its facts and Seshboard's own say; null when only the closer look is left. */
export function quickSkip(entry: WorktreeEntry, use: WorktreeUse, afterDays: number, now: number): Skip | null {
  const sessions = { busy: use.busy, needsYou: 0, open: use.open, total: use.busy + use.open };
  const { group, reason } = classifyWorktree(entry, sessions, now);
  if (group === 'stale') return skip('STALE', 'Its folder is gone; git still lists it');
  if (entry.isLocked) return skip('LOCKED', entry.lockReason ? `Locked by git: ${entry.lockReason}` : 'Locked by git');
  if (group === 'reading' || entry.unreadable) return skip('NOT_READ', 'Its changes couldn’t be read');
  if (!entry.underClaudeDir) return skip('OUTSIDE', 'Outside .claude/worktrees');
  if (use.busy > 0) return skip('SESSION_BUSY', 'A session is working there');
  if (entry.uncommitted > 0) return skip('UNCOMMITTED', reason ?? 'It has uncommitted changes');
  if (group !== 'safe') return skip('NOT_MERGED', group === 'done' || !reason ? 'Not merged' : reason);
  if (use.open > 0) return skip('SESSION_OPEN', 'A session is open there');
  if (entry.lastActivity === null || now - entry.lastActivity < afterDays * DAY_MS) {
    return skip('ACTIVE', entry.lastActivity === null ? 'Its last activity isn’t known' : `Active in the last ${afterDays} days`);
  }
  if (use.pinned) return skip('PINNED', 'A pinned session is there');
  if (use.queued) return skip('QUEUED', 'A queued message uses it');
  if (use.reminder) return skip('REMINDER', 'A session there has a reminder');
  if (use.schedule) return skip('SCHEDULE', 'A schedule uses it');
  if (use.other) return skip('IN_USE', use.other);
  return null;
}

/** Why a worktree that passed everything else stays after the closer look; one that wasn't taken keeps it. */
export function closerSkip(entry: WorktreeEntry, look: CloserLook | undefined): Skip | null {
  if (!look) return skip('NOT_READ', 'Its files couldn’t be read');
  if (entry.ahead !== 0 && !look.merged) return skip('NOT_IN_PR', entry.pr ? `It has commits that aren’t in pull request #${entry.pr.number}` : 'Not merged');
  const [first] = look.lost.files;
  if (look.lost.total > 0) return skip('IGNORED_FILES', `${first ?? 'An ignored file'}${look.lost.total > 1 ? ` and ${look.lost.total - 1} more` : ''} would be lost (git ignores ${look.lost.total > 1 ? 'them' : 'it'})`);
  return null;
}

export interface Candidates {
  remove: WorktreeEntry[];
  skipped: Array<{ entry: WorktreeEntry } & Skip>;
}

/**
 * Which worktrees of a repository go and which stay, with why. The main checkout isn't a worktree and is in neither.
 * `lookOf` is the closer look at a worktree that passed everything else; without one it stays.
 */
export function cleanupCandidates(
  entries: readonly WorktreeEntry[],
  sessions: { useOf(entry: WorktreeEntry): WorktreeUse; lookOf(entry: WorktreeEntry): CloserLook | undefined },
  settings: { afterDays: number },
  now: number,
): Candidates {
  const out: Candidates = { remove: [], skipped: [] };
  for (const entry of entries) {
    if (entry.isMain) continue;
    const why = quickSkip(entry, sessions.useOf(entry), settings.afterDays, now) ?? closerSkip(entry, sessions.lookOf(entry));
    if (why) out.skipped.push({ entry, ...why });
    else out.remove.push(entry);
  }
  return out;
}
