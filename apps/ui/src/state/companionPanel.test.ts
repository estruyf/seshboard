import { describe, expect, it } from 'vitest';
import type { RemoteSession } from '@seshboard/protocol/client';
import { companionPanel, doneTodayRows, jobRowAction, panelGroups, panelRows, panelSelection } from './companionPanel.ts';
import { remoteRows } from './remoteRows.ts';
import type { SessionRowData } from './sessionsStore.ts';
import { rowStatus, type RowStatus } from './sidebarRows.ts';

const now = new Date(2026, 11, 7, 15, 0).getTime();
const today = new Date(2026, 11, 7, 9, 0).getTime();
const started = (sessionId: string, startedAt = today) => ({ sessionId, title: sessionId, projectRoot: `/p/${sessionId}`, startedAt, kind: 'worker' as const });
const status: Record<string, RowStatus> = { works: 'running' };
const at: Record<string, number> = { works: today + 4 };

describe('sessions it started on another computer', () => {
  // As start_session on another computer records it: the sidebar's key for a remote row.
  const key = 'remote:1673b1a5-43a2-4c01-9fcd-7e5f62a385c1:1a4eab4f-df39-408a-8d41-0333e61c26ef';
  const there = (status: RemoteSession['status'], extra: Partial<RemoteSession> = {}): RemoteSession => ({
    id: '1a4eab4f-df39-408a-8d41-0333e61c26ef',
    title: 'Fix the build',
    projectId: 'p1',
    projectName: 'intranet',
    branch: 'main',
    status,
    updatedAt: today + 30,
    unread: false,
    pinned: false,
    model: null,
    permissionMode: null,
    profile: null,
    ...extra,
  });
  const mystic = { id: '1673b1a5-43a2-4c01-9fcd-7e5f62a385c1', name: 'mystic', state: 'connected' as const, lastSeen: null };
  const companion = { sessionId: 'chat', started: [started('works'), { ...started(key), title: 'Fix the build', projectRoot: '/Users/me/intranet' }] };
  const local = new Map<string, SessionRowData>();
  const name = (root: string) => root.split('/').pop()!;
  const panelWith = (rows: readonly SessionRowData[]) => {
    const byId = new Map(rows.map((r) => [r.id, r]));
    return companionPanel(companion, (id) => (byId.has(id) ? rowStatus(byId.get(id)!) : status[id]), (id) => byId.get(id)?.updatedAt ?? at[id] ?? null, [], now);
  };

  it('lists one that runs there under Running, with its computer', () => {
    const rows = remoteRows([mystic], new Map([[mystic.id, { sessions: [there('working')], prompts: [] }]]));
    const panel = panelWith(rows);
    expect(panel.running.map((s) => s.sessionId)).toEqual([key, 'works']);
    expect(panel.running[0]).toMatchObject({ computerId: mystic.id, at: today + 30, status: 'running' });
    expect(panel.running[1]?.computerId).toBeNull();
    expect(panelRows(companion.started, local, rows, [mystic], name).get(key)?.remote?.computerName).toBe('mystic');
  });

  it('puts one that waits on a prompt there under Needs you', () => {
    const rows = remoteRows([mystic], new Map([[mystic.id, { sessions: [there('working')], prompts: [{ requestId: 'q', sessionId: there('working').id, toolName: 'Bash', title: null, input: {}, createdAt: today }] as never }]]));
    expect(panelWith(rows).needs.map((s) => s.sessionId)).toEqual([key]);
  });

  it('keeps the status it last had while its computer is offline', () => {
    const away = { ...mystic, state: 'offline' as const, lastSeen: today };
    const rows = remoteRows([away], new Map([[mystic.id, { sessions: [there('working')], prompts: [] }]]));
    expect(panelWith(rows).running.map((s) => s.sessionId)).toContain(key);
    expect(panelRows(companion.started, local, rows, [away], name).get(key)?.remote?.offline).toBe(true);
  });

  it('keeps a row for it when no list here holds it, under its computer', () => {
    const away = { ...mystic, state: 'offline' as const, lastSeen: today };
    const row = panelRows(companion.started, local, [], [away], name).get(key);
    expect(row).toMatchObject({ id: key, title: 'Fix the build', updatedAt: today });
    expect(row?.remote).toMatchObject({ computerId: mystic.id, computerName: 'mystic', sessionId: there('idle').id, projectName: 'intranet', offline: true, status: null });
    // No state known: it shows by when it was started.
    expect(panelWith([]).doneToday.map((s) => s.sessionId)).toContain(key);
  });

  it('leaves out a local session not listed yet, as before', () => {
    expect(panelRows(companion.started, local, [], [mystic], name).has('works')).toBe(false);
  });
});


describe('the panel of the simpler view (board 11)', () => {
  it('selects its header while the chat shows everything, and a job while its thread or its session shows', () => {
    expect(panelSelection('chat', null, 'chat')).toEqual({ everything: true, job: null });
    expect(panelSelection('chat', 'docs', 'chat')).toEqual({ everything: false, job: 'docs' });
    expect(panelSelection('chat', null, 'docs')).toEqual({ everything: false, job: 'docs' });
    expect(panelSelection(null, null, null)).toEqual({ everything: false, job: null });
  });

  it('hides Needs you while nothing waits', () => {
    const none = { own: [], needs: [], running: [1], doneToday: [] };
    expect(panelGroups(none)).toEqual(['running']);
    expect(panelGroups({ ...none, own: [1] })).toEqual(['needs-you', 'running']);
    expect(panelGroups({ own: [], needs: [1], running: [], doneToday: [1] })).toEqual(['needs-you', 'done-today']);
  });

  it('shows the first three of Done today, then Show n more', () => {
    expect(doneTodayRows([1, 2, 3, 4, 5], false)).toEqual({ shown: [1, 2, 3], more: 2 });
    expect(doneTodayRows([1, 2, 3, 4, 5], true)).toEqual({ shown: [1, 2, 3, 4, 5], more: 0 });
    expect(doneTodayRows([1, 2], false)).toEqual({ shown: [1, 2], more: 0 });
  });

  it('a click on a job picks its thread and never opens the session; a double-click and ↗ do', () => {
    expect(jobRowAction('click')).toBe('pick');
    expect(jobRowAction('double-click')).toBe('open');
    expect(jobRowAction('open-button')).toBe('open');
  });
});
