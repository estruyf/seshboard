import { describe, expect, it } from 'vitest';
import type { WorktreeCleanupItem } from '@seshboard/protocol/client';
import { worktreeAlerts } from './worktreeAlerts.ts';

const item = (project: string, result: WorktreeCleanupItem['result'] = 'removed'): WorktreeCleanupItem => ({ root: `/work/${project}`, project, path: `/work/${project}/w`, name: 'w', branch: null, result, code: null, reason: null, bytes: null, branchDeleted: false, recoveryRef: null });

describe('worktreeAlerts', () => {
  it('gives one notification for what went', () => {
    const events = worktreeAlerts({ how: 'schedule', removed: 2, freedBytes: 4_200_000_000, items: [item('app'), item('site'), item('docs', 'skipped')] }, true);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'worktrees-cleaned', worktrees: true, body: 'In app, site.' });
    expect(events[0]!.title).toMatch(/^Removed 2 worktrees, freed [34]\.\d GB$/);
  });
  it('names a few projects of many', () => {
    expect(worktreeAlerts({ how: 'missed', removed: 4, freedBytes: 0, items: ['a', 'b', 'c', 'd'].map((p) => item(p)) }, false)[0]!.body).toBe('In a, b and 2 more projects.');
  });
  it('says nothing when nothing went', () => {
    expect(worktreeAlerts({ how: 'schedule', removed: 0, freedBytes: 0, items: [item('app', 'skipped')] }, false)).toEqual([]);
  });
  it('leaves a run by hand to the window while you are looking at it', () => {
    const run = { how: 'hand' as const, removed: 1, freedBytes: 0, items: [item('app')] };
    expect(worktreeAlerts(run, true)).toEqual([]);
    expect(worktreeAlerts(run, false)).toHaveLength(1);
  });
});
