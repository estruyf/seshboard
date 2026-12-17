import { describe, expect, it } from 'vitest';
import type { LiveSession, SessionSummary } from '@seshboard/protocol/client';
import type { SessionRowData } from './sessionsStore.ts';
import { attentionOf, byLongestWait, nextWaiting, oldestRequest, waitingFor } from './attention.ts';
import type { RemoteRowInfo } from './remoteRows.ts';
import { isActive } from './sidebarRows.ts';
import type { WaitingRequest } from './sidebarOrder.ts';

const NOW = 1_000_000_000;
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

const row = (id: string, over: Partial<SessionRowData> = {}): SessionRowData => ({
  id,
  title: id,
  projectRoot: '/work/app',
  updatedAt: NOW - 10 * MIN,
  branch: null,
  isWorktree: false,
  live: null,
  summary: null,
  pinned: false,
  archivedAt: null,
  restoredAt: null,
  unread: false,
  inApp: true,
  error: false,
  profileId: 'default',
  ...over,
});
const live = (status: LiveSession['status'], background: unknown[] = []) => ({ status, origin: 'app', background }) as unknown as LiveSession;
const request = (sessionId: string, toolName: string, createdAt: number): WaitingRequest => ({ sessionId, toolName, input: {}, createdAt });

describe('attentionOf', () => {
  it('reads every row status', () => {
    expect(attentionOf(row('a', { live: live('needs-you') }), [request('a', 'AskUserQuestion', 1)])).toBe('question');
    expect(attentionOf(row('a', { live: live('needs-you') }), [request('a', 'Bash', 1)])).toBe('permission');
    expect(attentionOf(row('a', { live: live('needs-you') }), [request('a', 'ExitPlanMode', 1)])).toBe('permission');
    expect(attentionOf(row('a', { live: live('needs-you') }), [])).toBe('permission');
    expect(attentionOf(row('a', { error: true }), [])).toBe('error');
    expect(attentionOf(row('a', { unread: true }), [])).toBe('review');
    expect(attentionOf(row('a', { live: live('running') }), [])).toBeNull();
    expect(attentionOf(row('a', { live: live('idle', [{}]) }), [])).toBeNull();
    expect(attentionOf(row('a', { live: live('idle') }), [])).toBeNull();
    expect(attentionOf(row('a'), [])).toBeNull();
  });
  it('the oldest of several requests decides, and other sessions\' requests are ignored', () => {
    const waiting = row('a', { live: live('needs-you') });
    expect(attentionOf(waiting, [request('a', 'Bash', 20), request('a', 'AskUserQuestion', 10), request('b', 'Bash', 1)])).toBe('question');
    expect(attentionOf(waiting, [request('a', 'Bash', 5), request('a', 'AskUserQuestion', 10)])).toBe('permission');
    expect(oldestRequest('a', [request('a', 'Bash', 5), request('a', 'AskUserQuestion', 3)])?.toolName).toBe('AskUserQuestion');
  });
  it('a snoozed review is off the list of waits', () => {
    const summary = { remindAt: NOW + MIN, remindedAt: null } as SessionSummary;
    expect(attentionOf(row('a', { unread: true, summary }), [])).toBeNull();
  });
});

describe('waitingFor', () => {
  it('times a question and an OK from the oldest request', () => {
    expect(waitingFor(row('a', { live: live('needs-you') }), [request('a', 'AskUserQuestion', NOW - 31 * MIN)], NOW)).toEqual({ state: 'question', since: NOW - 31 * MIN, ms: 31 * MIN });
    expect(waitingFor(row('a', { live: live('needs-you') }), [request('a', 'Bash', NOW - 22 * MIN)], NOW)?.ms).toBe(22 * MIN);
  });
  it('without a request, an OK waits since the last activity', () => {
    expect(waitingFor(row('a', { live: live('needs-you') }), [], NOW)).toEqual({ state: 'permission', since: NOW - 10 * MIN, ms: 10 * MIN });
  });
  it('times a review and an error from the last activity', () => {
    expect(waitingFor(row('a', { unread: true, updatedAt: NOW - 7 * MIN }), [], NOW)).toEqual({ state: 'review', since: NOW - 7 * MIN, ms: 7 * MIN });
    expect(waitingFor(row('a', { error: true, updatedAt: NOW - 12 * MIN }), [], NOW)).toEqual({ state: 'error', since: NOW - 12 * MIN, ms: 12 * MIN });
  });
  it('keeps a job a companion started out of Waiting for you once read, though it has work to follow up', () => {
    const job = { startedByCompanion: 'nova' } as Partial<SessionSummary>;
    // Unread: it waits as a review. Read, its pending work (uncommitted changes) is for the companion's To follow up only.
    expect(waitingFor(row('j', { unread: true, updatedAt: NOW - 7 * MIN, summary: { ...row('j').summary!, ...job, unread: true } }), [], NOW)?.state).toBe('review');
    expect(waitingFor(row('j', { unread: false, updatedAt: NOW - 7 * MIN, summary: { ...row('j').summary!, ...job, unread: false } }), [], NOW)).toBeNull();
  });
  it('is null for a row that does not wait', () => {
    expect(waitingFor(row('a', { live: live('running') }), [], NOW)).toBeNull();
  });
});

describe('byLongestWait', () => {
  const rows = [
    row('review', { unread: true, updatedAt: NOW - 7 * MIN }),
    row('question', { live: live('needs-you') }),
    row('error', { error: true, updatedAt: NOW - 12 * MIN }),
  ];
  const requests = [request('question', 'AskUserQuestion', NOW - 31 * MIN)];
  it('puts the longest wait first and adds up the total', () => {
    const { rows: sorted, totalMs } = byLongestWait(rows, requests, NOW, true);
    expect(sorted.map((r) => r.id)).toEqual(['question', 'error', 'review']);
    expect(totalMs).toBe(50 * MIN);
  });
  it('keeps the order without waiting time', () => {
    expect(byLongestWait(rows, requests, NOW, false)).toEqual({ rows, totalMs: null });
  });
});

describe('a row in Done does not wait', () => {
  const ARCHIVE_DAYS = 3;
  const remote = (status: RemoteRowInfo['status'], done: RemoteRowInfo['done'] = null) =>
    ({ computerId: 'm1', computerName: 'mystic', sessionId: 's', projectId: 'p', projectName: 'app', status, waitingTool: null, workingSince: null, profile: null, offline: false, lastSeen: null, done }) as RemoteRowInfo;

  it('unread and marked done by hand: no review, and "Next:" skips it', () => {
    const done = row('done', { unread: true, updatedAt: NOW - 28 * DAY, archivedAt: NOW - 27 * DAY });
    expect(isActive(done, NOW, ARCHIVE_DAYS)).toBe(false);
    expect(waitingFor(done, [], NOW)).toBeNull();
    expect(attentionOf(done, [])).toBeNull();
    const other = row('other', { unread: true, updatedAt: NOW - 5 * MIN });
    expect(nextWaiting([done, other], [], null, NOW)?.row.id).toBe('other');
    expect(nextWaiting([done], [], null, NOW)).toBeNull();
    expect(byLongestWait([done, other], [], NOW, true).totalMs).toBe(5 * MIN);
  });
  it('marked done, then new activity: back in the list, and it waits again', () => {
    const back = row('back', { unread: true, updatedAt: NOW - 10 * MIN, archivedAt: NOW - DAY });
    expect(isActive(back, NOW, ARCHIVE_DAYS)).toBe(true);
    expect(waitingFor(back, [], NOW)?.state).toBe('review');
  });
  it('unread past the archive days: unread keeps it in the list, so it still waits, as the sidebar shows it', () => {
    const old = row('old', { unread: true, updatedAt: NOW - 30 * DAY });
    expect(isActive(old, NOW, ARCHIVE_DAYS)).toBe(true);
    expect(waitingFor(old, [], NOW)).toEqual({ state: 'review', since: NOW - 30 * DAY, ms: 30 * DAY });
  });
  it('unread past the archive days and marked done: not waiting', () => {
    const old = row('old', { unread: true, updatedAt: NOW - 30 * DAY, archivedAt: NOW - 29 * DAY });
    expect(isActive(old, NOW, ARCHIVE_DAYS)).toBe(false);
    expect(waitingFor(old, [], NOW)).toBeNull();
  });
  it('another computer\'s session in Done (by hand or by age) does not wait; one it lists does', () => {
    expect(waitingFor(row('r1', { remote: remote('unread', { inactive: false, steps: 0 }) }), [], NOW)).toBeNull();
    expect(waitingFor(row('r2', { remote: remote('unread', { inactive: true, steps: 0 }) }), [], NOW)).toBeNull();
    expect(waitingFor(row('r3', { remote: remote('error', { inactive: false, steps: 0 }) }), [], NOW)).toBeNull();
    expect(waitingFor(row('r4', { remote: remote('unread') }), [], NOW)?.state).toBe('review');
  });
  it('a question still waits, whatever the row\'s archive state', () => {
    const asked = row('asked', { live: live('needs-you'), archivedAt: NOW });
    expect(waitingFor(asked, [request('asked', 'AskUserQuestion', NOW - MIN)], NOW)?.state).toBe('question');
  });
});
