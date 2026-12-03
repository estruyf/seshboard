import { describe, expect, it } from 'vitest';
import type { RemoteRowInfo } from './remoteRows.ts';
import type { SessionRowData } from './sessionsStore.ts';
import { buildComputerRows, computerGroupKey } from './sidebarComputerRows.ts';
import type { SidebarListRow } from './sidebarRows.ts';

const NOW = Date.UTC(2026, 11, 3, 12);

const row = (id: string, overrides: Partial<SessionRowData> = {}): SessionRowData => ({
  id,
  title: id,
  projectRoot: '/p/a',
  updatedAt: NOW - 60_000,
  branch: null,
  isWorktree: false,
  live: null,
  summary: null,
  pinned: false,
  archivedAt: null,
  restoredAt: null,
  unread: false,
  inApp: false,
  error: false,
  profileId: 'default',
  ...overrides,
});

const remote = (computerId: string, overrides: Partial<RemoteRowInfo> = {}): RemoteRowInfo => ({
  computerId,
  computerName: computerId,
  sessionId: 's',
  projectId: 'p',
  projectName: 'p',
  status: null,
  waitingTool: null,
  workingSince: null,
  profile: null,
  offline: false,
  lastSeen: null,
  ...overrides,
});

const shape = (rows: SidebarListRow[]) =>
  rows.map((r) => (r.kind === 'computer' ? `# ${r.name} (${r.count})${r.open ? '' : ' folded'}` : r.kind === 'session' ? r.data.id : r.kind === 'project-summary' ? `~ ${r.parts.map((p) => p.text).join(', ')}` : r.kind));

describe('buildComputerRows', () => {
  const computers = [
    { id: 'vps', name: 'vps', offline: false },
    { id: 'macbook', name: 'macbook', offline: true },
  ];

  it('lists this computer first, then the paired ones by name, each with its sessions', () => {
    const rows = buildComputerRows([row('local-1'), row('remote-1', { remote: remote('vps') }), row('remote-2', { remote: remote('macbook') })], [], { thisName: 'This Mac', computers, archivedOpen: false });
    expect(shape(rows)).toEqual(['# This Mac (1)', 'local-1', '# macbook (1)', 'remote-2', '# vps (1)', 'remote-1']);
    expect(rows.find((r) => r.kind === 'computer' && r.name === 'macbook')).toMatchObject({ offline: true, computerId: 'macbook' });
    expect(rows[0]).toMatchObject({ computerId: null, first: true });
  });

  it('keeps a paired computer with no sessions, so a session can start there', () => {
    expect(shape(buildComputerRows([row('a')], [], { thisName: 'This Mac', computers: [computers[0]!], archivedOpen: false }))).toEqual(['# This Mac (1)', 'a', '# vps (0)']);
  });

  it('shows no header when there is only this computer and nothing in it', () => {
    expect(buildComputerRows([], [], { thisName: 'This Mac', archivedOpen: false })).toEqual([]);
  });

  it('folds a computer to its summary and keeps the open session', () => {
    const rows = buildComputerRows([row('a', { unread: true }), row('b')], [], { thisName: 'This Mac', folded: new Set([computerGroupKey('local')]), selectedId: 'b', archivedOpen: false });
    expect(shape(rows)).toEqual(['# This Mac (2) folded', '~ 1 to review, 1 open', 'b']);
  });

  it('leaves out this computer when the filter hides it', () => {
    expect(shape(buildComputerRows([row('r', { remote: remote('vps') })], [], { thisName: 'This Mac', thisHidden: true, computers: [computers[0]!], archivedOpen: false }))).toEqual(['# vps (1)', 'r']);
  });

  it('adds Done after the computers while it is open', () => {
    expect(shape(buildComputerRows([row('a')], [row('old')], { thisName: 'This Mac', archivedOpen: true }))).toEqual(['# This Mac (1)', 'a', 'archived', 'old']);
  });
});
