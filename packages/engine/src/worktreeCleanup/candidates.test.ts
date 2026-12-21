import { describe, expect, it } from 'vitest';
import type { WorktreeEntry } from '@seshboard/protocol';
import { cleanupCandidates, NO_USE, type CloserLook, type WorktreeUse } from './candidates.ts';

const NOW = Date.UTC(2026, 11, 19);
const DAY = 24 * 60 * 60 * 1000;
const ROOT = '/work/app';
const SHA = 'a'.repeat(40);

/** A worktree that may go: merged, clean, quiet for a month. */
function entry(name: string, patch: Partial<WorktreeEntry> = {}): WorktreeEntry {
  return {
    path: `${ROOT}/.claude/worktrees/${name}`,
    name,
    branch: `worktree-${name}`,
    head: SHA,
    isMain: false,
    isLocked: false,
    lockReason: null,
    missing: false,
    underClaudeDir: true,
    uncommitted: 0,
    ahead: 0,
    behind: 3,
    merged: true,
    pr: null,
    upstream: null,
    unpushed: 0,
    pushed: false,
    lastActivity: NOW - 30 * DAY,
    sessions: [],
    ...patch,
  };
}

const FINE: CloserLook = { lost: { files: [], total: 0 }, merged: true };
const judge = (e: WorktreeEntry, use: Partial<WorktreeUse> = {}, look: CloserLook | undefined = FINE, afterDays = 14) => {
  const { remove, skipped } = cleanupCandidates([e], { useOf: () => ({ ...NO_USE, ...use }), lookOf: () => look }, { afterDays }, NOW);
  expect(remove.length + skipped.length).toBe(e.isMain ? 0 : 1);
  return remove.length ? 'goes' : skipped[0] && { code: skipped[0].code, reason: skipped[0].reason };
};

describe('cleanupCandidates', () => {
  it('removes a merged worktree, and one without commits of its own', () => {
    expect(judge(entry('merged'))).toBe('goes');
    expect(judge(entry('empty', { merged: false }))).toBe('goes');
  });

  it('never lists the main checkout', () => {
    expect(judge(entry('app', { path: ROOT, isMain: true, underClaudeDir: false }))).toBeUndefined();
  });

  it.each<[string, Partial<WorktreeEntry>, string, string]>([
    ['its facts are not in yet', { factsPending: true }, 'NOT_READ', 'Its changes couldn’t be read'],
    ['git could not read it', { unreadable: true }, 'NOT_READ', 'Its changes couldn’t be read'],
    ['it is outside .claude/worktrees', { underClaudeDir: false }, 'OUTSIDE', 'Outside .claude/worktrees'],
    ['its folder is gone', { missing: true }, 'STALE', 'Its folder is gone; git still lists it'],
    ['it is locked', { isLocked: true }, 'LOCKED', 'Locked by git'],
    ['it is locked with a reason', { isLocked: true, lockReason: 'on a USB drive' }, 'LOCKED', 'Locked by git: on a USB drive'],
    ['it has changes', { uncommitted: 2 }, 'UNCOMMITTED', '2 uncommitted changes'],
    ['it has commits nobody has', { merged: false, ahead: 2, unpushed: 2 }, 'NOT_MERGED', "2 commits aren't pushed anywhere"],
    // "Probably done" is out of scope: pushed and quiet, but not merged.
    ['it is only probably done', { merged: false, ahead: 2, pushed: true }, 'NOT_MERGED', 'Not merged'],
    ['there is no base to compare with', { merged: false, ahead: null }, 'NOT_MERGED', 'Not merged'],
    ['it was used lately', { lastActivity: NOW - 13 * DAY }, 'ACTIVE', 'Active in the last 14 days'],
    ['its last activity is not known', { lastActivity: null }, 'ACTIVE', 'Its last activity isn’t known'],
  ])('keeps a worktree when %s', (_why, patch, code, reason) => {
    expect(judge(entry('w', patch))).toEqual({ code, reason });
  });

  it.each<[string, Partial<WorktreeUse>, string]>([
    ['a session works there', { busy: 1 }, 'SESSION_BUSY'],
    ['a session is open there', { open: 1 }, 'SESSION_OPEN'],
    ['a pinned session is there', { pinned: true }, 'PINNED'],
    ['a queued message uses it', { queued: true }, 'QUEUED'],
    ['a session there has a reminder', { reminder: true }, 'REMINDER'],
    ['a schedule uses it', { schedule: true }, 'SCHEDULE'],
    ['a terminal runs there', { other: 'A terminal is running there' }, 'IN_USE'],
  ])('keeps a worktree while %s', (_why, use, code) => {
    expect(judge(entry('w'), use)).toMatchObject({ code });
  });

  it('counts the days you set, to the moment', () => {
    const quiet = entry('w', { lastActivity: NOW - 7 * DAY });
    expect(judge(quiet, {}, FINE, 7)).toBe('goes');
    expect(judge(entry('w', { lastActivity: NOW - 7 * DAY + 1 }), {}, FINE, 7)).toMatchObject({ code: 'ACTIVE' });
    expect(judge(quiet, {}, FINE, 14)).toMatchObject({ code: 'ACTIVE' });
  });

  it('names the ignored file that would be lost', () => {
    expect(judge(entry('w'), {}, { ...FINE, lost: { files: ['.env'], total: 1 } })).toEqual({ code: 'IGNORED_FILES', reason: '.env would be lost (git ignores it)' });
    expect(judge(entry('w'), {}, { ...FINE, lost: { files: ['.env', 'notes.txt'], total: 3 } })).toEqual({ code: 'IGNORED_FILES', reason: '.env and 2 more would be lost (git ignores them)' });
  });

  it('keeps one whose files it could not look at', () => {
    const { skipped } = cleanupCandidates([entry('w')], { useOf: () => NO_USE, lookOf: () => undefined }, { afterDays: 14 }, NOW);
    expect(skipped[0]).toMatchObject({ code: 'NOT_READ', reason: 'Its files couldn’t be read' });
  });

  it('takes a squash merge from its pull request, and only with every commit in it', () => {
    const squashed = entry('w', { merged: false, ahead: 2, unpushed: 2, pr: { number: 12, state: 'merged', url: '', headOid: SHA } });
    expect(judge(squashed)).toBe('goes');
    expect(judge(squashed, {}, { ...FINE, merged: false })).toEqual({ code: 'NOT_IN_PR', reason: 'It has commits that aren’t in pull request #12' });
    // Without gh there is no pull request: git alone says it isn't merged.
    expect(judge({ ...squashed, pr: null })).toMatchObject({ code: 'NOT_MERGED' });
  });
});
