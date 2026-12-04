import { describe, expect, it } from 'vitest';
import type { LiveSession, SessionSummary } from '@seshboard/protocol/client';
import type { SessionRowData } from './sessionsStore.ts';
import { attentionOf, byLongestWait, oldestRequest, waitingFor } from './attention.ts';
import type { WaitingRequest } from './sidebarOrder.ts';

const NOW = 1_000_000_000;
const MIN = 60_000;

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
