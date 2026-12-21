import { describe, expect, it } from 'vitest';
import type { WorktreeCleanupItem, WorktreeSize } from '@seshboard/protocol/client';
import { byProject, previewLine, runLine, runWhen } from './cleanupText.ts';

const item = (path: string, result: WorktreeCleanupItem['result'], root = '/work/app'): WorktreeCleanupItem => ({ root, project: 'app', path, name: path, branch: path, result, code: null, reason: null, bytes: null, branchDeleted: false, recoveryRef: null });
const size = (path: string, bytes: number): [string, WorktreeSize] => [path, { path, bytes, at: 0 }];

describe('previewLine', () => {
  const items = [item('a', 'would'), item('b', 'would'), item('c', 'skipped')];
  it('adds up what would go, and says how many stay', () => {
    expect(previewLine({ items, projects: [] }, new Map([size('a', 1_000_000_000), size('b', 200_000_000), size('c', 9_000_000_000)]))).toMatch(/^2 worktrees would go and free 1\.\d GB\. 1 stays\.$/);
  });
  it('says so while sizes are still measured', () => {
    expect(previewLine({ items, projects: [] }, new Map())).toBe('2 worktrees would go. Measuring their size… 1 stays.');
    expect(previewLine({ items, projects: [] }, new Map([size('a', 1_000_000_000)]))).toContain('free at least');
  });
  it('says when nothing goes', () => {
    expect(previewLine({ items: [item('c', 'skipped'), item('d', 'skipped')], projects: [] }, new Map())).toBe('Nothing would go now. 2 stay.');
    expect(previewLine({ items: [], projects: [] }, new Map())).toBe('Nothing would go now.');
  });
});

describe('a past run', () => {
  const at = new Date(2026, 11, 14, 9, 0).getTime();
  const now = at + 3 * 86_400_000;
  it('says what went', () => {
    expect(runLine({ removed: 0, freedBytes: 0 })).toBe('Nothing to remove');
    expect(runLine({ removed: 1, freedBytes: 0 })).toMatch(/^Removed 1 worktree/);
  });
  it('says when, and why not at its time', () => {
    expect(runWhen({ startedAt: at, how: 'schedule', interrupted: false }, now)).toBe('Mon 09:00');
    expect(runWhen({ startedAt: at, how: 'missed', interrupted: false }, now)).toBe('Mon 09:00, late: Seshboard was closed or the computer asleep');
    expect(runWhen({ startedAt: at, how: 'hand', interrupted: true }, now)).toBe('Mon 09:00, run by you, interrupted');
  });
});

it('groups items by project, in order', () => {
  expect(byProject([item('a', 'would'), item('b', 'would', '/work/site'), item('c', 'would')]).map((g) => [g.root, g.items.map((i) => i.path)])).toEqual([
    ['/work/app', ['a', 'c']],
    ['/work/site', ['b']],
  ]);
});
