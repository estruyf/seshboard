import { describe, expect, it } from 'vitest';
import type { SyncIssue, SyncStatus } from '@seshboard/protocol/client';
import { SyncAlerts } from './syncAlerts.ts';

const issue = (kind: SyncIssue['kind'], key: string): SyncIssue => ({ key, kind, label: key, detail: null, itemId: null, projectId: null });
const status = (issues: SyncIssue[], state: SyncStatus['state'] = 'idle'): SyncStatus => ({ state, backend: { kind: 'git', location: 'x' }, encrypted: false, deviceId: 'd', deviceName: 'Mac', lastSyncAt: 1, cloneDir: '/h/.seshboard/sync', lastError: null, waiting: 0, items: 0, issues, profileNames: {} });

describe('SyncAlerts', () => {
  it('notifies each issue once, projects not here as one, and again once it comes back after a fix', () => {
    const saved: string[][] = [];
    const alerts = new SyncAlerts([], (keys) => saved.push(keys));
    const first = alerts.onStatus(status([issue('projectNotHere', 'a'), issue('projectNotHere', 'b'), issue('missingToken', 't')]));
    expect(first.map((e) => e.title)).toEqual(['Sync needs you: t', 'Sync needs you: 2 projects are not on this device']);
    expect(first.every((e) => e.kind === 'sync-issue' && e.sync)).toBe(true);
    // A third project: still the same notification, not a new one.
    expect(alerts.onStatus(status([issue('projectNotHere', 'a'), issue('projectNotHere', 'b'), issue('projectNotHere', 'c'), issue('missingToken', 't')]))).toEqual([]);
    // The token is added, then missing again: it notifies again.
    expect(alerts.onStatus(status([issue('projectNotHere', 'a'), issue('projectNotHere', 'b')]))).toEqual([]);
    expect(alerts.onStatus(status([issue('projectNotHere', 'a'), issue('projectNotHere', 'b'), issue('missingToken', 't')])).map((e) => e.title)).toEqual(['Sync needs you: t']);
    expect(saved.at(-1)?.sort()).toEqual(['projects-not-here', 't']);
  });

  it('remembers what it notified across a restart, and forgets it all when sync is turned off', () => {
    const alerts = new SyncAlerts(['t']);
    expect(alerts.onStatus(status([issue('missingToken', 't')]))).toEqual([]);
    expect(alerts.onStatus(status([], 'off'))).toEqual([]);
    expect(alerts.onStatus(status([issue('missingToken', 't')]))).toHaveLength(1);
  });
});
