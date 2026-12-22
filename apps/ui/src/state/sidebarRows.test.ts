import { describe, expect, it } from 'vitest';
import type { LaterItem, LiveSession, SessionHostInfo } from '@seshboard/protocol/client';
import { toRows, useSessions, type SessionRowData } from './sessionsStore.ts';
import { useTilingArea } from './tilingArea.ts';
import type { QueueEntry } from './queue.ts';
import { holdRead, releaseRead } from './heldRead.ts';
import { archivedPlacement, archivedRevealTop, archivesOnMiddleClick, buildListRows, buildSessionList, doneReason, doneReasonLabel, markedDoneAt, groupLabel, groupSessions, headerSummary, inScope, isActive, quickestGroups, rowStatus, sessionGroup, sessionsByHeader, startupSession, triageOrder, waitingLabel } from './sidebarRows.ts';
import { closedSections, DEFAULT_SECTIONS, parseSections, toggleAllSections } from './sidebarSections.ts';

const NOW = Date.UTC(2026, 9, 5, 12);
const HOUR = 3_600_000;

const row = (id: string, overrides: Partial<SessionRowData> = {}): SessionRowData => ({
  id,
  title: id,
  projectRoot: '/p/a',
  updatedAt: NOW - HOUR,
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

const live = (status: LiveSession['status']): LiveSession => ({
  sessionId: 'x',
  pid: 1,
  cwd: null,
  projectRoot: '/p/a',
  status,
  rawStatus: status,
  name: null,
  origin: 'cli',
  startedAt: null,
  updatedAt: null,
  profileId: 'default',
});

/** The archive days these tests use: two, the 48 hours sessions were archived after before it was a setting. */
const DAYS = 2;
const old = NOW - DAYS * 24 * HOUR - HOUR;
const ids = (rows: SessionRowData[]) => rows.map((r) => r.id);

describe('rowStatus', () => {
  it('shows the most urgent state', () => {
    expect(rowStatus(row('a', { live: live('needs-you'), unread: true }))).toBe('needs-you');
    expect(rowStatus(row('a', { live: live('running') }))).toBe('running');
    expect(rowStatus(row('a', { error: true, unread: true }))).toBe('error');
    expect(rowStatus(row('a', { unread: true, live: live('idle') }))).toBe('unread');
    expect(rowStatus(row('a', { live: { ...live('idle'), background: ['npm run test:links'] } }))).toBe('background');
    expect(rowStatus(row('a', { live: { ...live('idle'), background: [] } }))).toBe('idle');
    expect(rowStatus(row('a', { live: live('idle') }))).toBe('idle');
    expect(rowStatus(row('a'))).toBeNull();
  });
});

describe('rowStatus with Highlights in replies', () => {
  const summary = (highlights: { decide: boolean; deleted: number; needs: string | null }) => ({ highlights }) as unknown as SessionRowData['summary'];
  it('is Needs you while its last reply has a block that marks it, not while it works again', () => {
    expect(rowStatus(row('a', { summary: summary({ decide: true, deleted: 0, needs: 'Decision' }), unread: true, live: live('idle') }))).toBe('needs-you');
    expect(rowStatus(row('a', { summary: summary({ decide: true, deleted: 0, needs: 'Decision' }), live: live('running') }))).toBe('running');
  });

  it('stays as it was with only Deleted blocks, or none', () => {
    expect(rowStatus(row('a', { summary: summary({ decide: false, deleted: 2, needs: null }), unread: true }))).toBe('unread');
  });
});

describe('isActive', () => {
  it('keeps recent, open, unread, pinned and failing sessions in the main list', () => {
    expect(isActive(row('a'), NOW, DAYS)).toBe(true);
    expect(isActive(row('a', { updatedAt: old }), NOW, DAYS)).toBe(false);
    expect(isActive(row('a', { updatedAt: old, unread: true }), NOW, DAYS)).toBe(true);
    expect(isActive(row('a', { updatedAt: old, pinned: true }), NOW, DAYS)).toBe(true);
    expect(isActive(row('a', { updatedAt: old, live: { ...live('idle'), origin: 'app' } }), NOW, DAYS)).toBe(true);
    // Idle in another Claude Code window (e.g. Claude desktop reopening it at launch) isn't news.
    expect(isActive(row('a', { updatedAt: old, live: live('idle') }), NOW, DAYS)).toBe(false);
    expect(isActive(row('a', { updatedAt: old, error: true }), NOW, DAYS)).toBe(true);
    // Marked done after it failed: it goes to Done. Done before a later failure: the failure brings it back.
    expect(isActive(row('a', { updatedAt: old, error: true, archivedAt: old + 1 }), NOW, DAYS)).toBe(false);
    expect(isActive(row('a', { updatedAt: old, error: true, archivedAt: old - 1 }), NOW, DAYS)).toBe(true);
  });

  it('honours archiving by hand until there is new activity, but never hides work in progress', () => {
    expect(isActive(row('a', { archivedAt: NOW - HOUR / 2 }), NOW, DAYS)).toBe(false);
    expect(isActive(row('a', { archivedAt: NOW - 2 * HOUR }), NOW, DAYS)).toBe(true);
    expect(isActive(row('a', { archivedAt: NOW, live: live('idle') }), NOW, DAYS)).toBe(false);
    expect(isActive(row('a', { archivedAt: NOW, live: live('needs-you') }), NOW, DAYS)).toBe(true);
    // Archiving a session that's working hides it until it finishes, despite its updates.
    expect(isActive(row('a', { archivedAt: NOW - HOUR, updatedAt: NOW, live: live('running') }), NOW, DAYS)).toBe(false);
    expect(isActive(row('a', { archivedAt: NOW - HOUR, updatedAt: NOW, live: live('idle') }), NOW, DAYS)).toBe(true);
  });

  it('keeps a session unarchived by hand in the main list until it has new activity', () => {
    expect(isActive(row('a', { updatedAt: old, restoredAt: old + HOUR }), NOW, DAYS)).toBe(true);
    expect(isActive(row('a', { updatedAt: old - 30 * 24 * HOUR, restoredAt: old }), NOW, DAYS)).toBe(true);
    // Activity since then: archived again after 48 quiet hours, like any session.
    expect(isActive(row('a', { updatedAt: old, restoredAt: old - HOUR }), NOW, DAYS)).toBe(false);
  });

  it('archives after the days set in Settings › Projects and sessions', () => {
    const day = 24 * HOUR;
    const quiet = row('a', { updatedAt: NOW - 4 * day });
    expect(isActive(quiet, NOW, 3)).toBe(false);
    expect(isActive(quiet, NOW, 5)).toBe(true);
    expect(isActive(row('a', { updatedAt: NOW - 2 * day }), NOW, 1)).toBe(false);
    expect(isActive(row('a', { updatedAt: NOW - 300 * day }), NOW, 365)).toBe(true);
  });
});

describe('archivesOnMiddleClick', () => {
  // Only indexed sessions have flags; the summary's fields don't matter here.
  const indexed = (id: string, overrides: Partial<SessionRowData> = {}) => row(id, { summary: { id } as SessionRowData['summary'], ...overrides });

  it('archives finished sessions in the main list only', () => {
    expect(archivesOnMiddleClick(indexed('a'), NOW, DAYS)).toBe(true);
    expect(archivesOnMiddleClick(indexed('a', { unread: true }), NOW, DAYS)).toBe(true);
    expect(archivesOnMiddleClick(indexed('a', { live: live('idle') }), NOW, DAYS)).toBe(true);
    expect(archivesOnMiddleClick(indexed('a', { pinned: true }), NOW, DAYS)).toBe(true);
    expect(archivesOnMiddleClick(indexed('a', { live: live('running') }), NOW, DAYS)).toBe(false);
    expect(archivesOnMiddleClick(indexed('a', { live: live('needs-you') }), NOW, DAYS)).toBe(false);
    expect(archivesOnMiddleClick(indexed('a', { live: { ...live('idle'), background: ['npm run dev'] } }), NOW, DAYS)).toBe(false);
    expect(archivesOnMiddleClick(indexed('a', { error: true }), NOW, DAYS)).toBe(false);
    expect(archivesOnMiddleClick(indexed('a', { archivedAt: NOW }), NOW, DAYS)).toBe(false);
    expect(archivesOnMiddleClick(row('a'), NOW, DAYS)).toBe(false);
  });
});

describe('buildSessionList', () => {
  const rows = [
    row('recent', { updatedAt: NOW - HOUR }),
    row('newest', { updatedAt: NOW - 60_000, projectRoot: '/p/b' }),
    row('pinned-old', { updatedAt: old, pinned: true }),
    row('old', { updatedAt: old, title: 'Fix login' }),
    row('older', { updatedAt: old - HOUR, projectRoot: '/p/b' }),
  ];

  it('puts pinned first, then newest, and the rest in Archived', () => {
    const list = buildSessionList(rows, { search: '', project: null, now: NOW, archiveAfterDays: DAYS });
    expect(ids(list.active)).toEqual(['pinned-old', 'newest', 'recent']);
    expect(ids(list.archived)).toEqual(['old', 'older']);
  });

  it('lists sessions archived by hand with the quiet ones, newest first', () => {
    const list = buildSessionList([...rows, row('gone-recent', { archivedAt: NOW })], { search: '', project: null, now: NOW, archiveAfterDays: DAYS });
    expect(ids(list.active)).toEqual(['pinned-old', 'newest', 'recent']);
    expect(ids(list.archived)).toEqual(['gone-recent', 'old', 'older']);
  });

  it('lists only Seshboard sessions in that scope', () => {
    const mixed = [row('mine', { inApp: true }), row('cli')];
    expect(ids(buildSessionList(mixed, { search: '', project: null, now: NOW, archiveAfterDays: DAYS, scope: 'switchboard' }).active)).toEqual(['mine']);
    expect(ids(buildSessionList(mixed, { search: '', project: null, now: NOW, archiveAfterDays: DAYS, scope: 'all' }).active)).toEqual(['mine', 'cli']);
    expect(inScope(row('cli'), 'switchboard')).toBe(false);
  });

  it('lists another provider\'s sessions started elsewhere only under all sessions', () => {
    const copilot = row('copilot');
    copilot.summary = { provider: 'copilot' } as NonNullable<typeof copilot.summary>;
    expect(inScope(copilot, 'switchboard')).toBe(false);
    expect(inScope(copilot, 'all')).toBe(true);
  });

  it('filters by project and by search', () => {
    expect(ids(buildSessionList(rows, { search: '', project: '/p/b', now: NOW, archiveAfterDays: DAYS }).active)).toEqual(['newest']);
    const found = buildSessionList(rows, { search: 'LOGIN', project: null, now: NOW, archiveAfterDays: DAYS });
    expect([...ids(found.active), ...ids(found.archived)]).toEqual(['old']);
  });
});

describe('doneReason', () => {
  const DAY = 24 * HOUR;
  it('says why a session is in Done: marked done by you, or inactive for so many days', () => {
    expect(doneReason(row('listed'), NOW, DAYS)).toBeNull();
    expect(doneReason(row('done', { archivedAt: NOW - HOUR, updatedAt: NOW - 2 * HOUR }), NOW, DAYS)).toEqual({ kind: 'done' });
    expect(doneReason(row('merged', { archivedAt: NOW - HOUR, updatedAt: NOW - 2 * HOUR, summary: { donePr: 123, mergedPr: 123 } as SessionRowData['summary'] }), NOW, DAYS)).toEqual({ kind: 'merged', pr: 123 });
    // Reopened after the merge and marked done by hand: donePr stays (merge handled), the label is gone.
    // A run row has no summary: its own mergedPr says it.
    expect(doneReason(row('run', { archivedAt: NOW - HOUR, updatedAt: NOW - 2 * HOUR, mergedPr: 7 }), NOW, DAYS)).toEqual({ kind: 'merged', pr: 7 });
    expect(doneReason(row('hand', { archivedAt: NOW - HOUR, updatedAt: NOW - 2 * HOUR, summary: { donePr: 123, mergedPr: null } as SessionRowData['summary'] }), NOW, DAYS)).toEqual({ kind: 'done' });
    expect(doneReason(row('quiet', { updatedAt: NOW - 5 * DAY - HOUR }), NOW, DAYS)).toEqual({ kind: 'inactive', days: 5 });
    // Marked done before its last activity, it came back; once that ages out it is inactive, not done by you.
    expect(doneReason(row('back', { archivedAt: NOW - 10 * DAY, updatedAt: NOW - 3 * DAY }), NOW, DAYS)).toEqual({ kind: 'inactive', days: 3 });
    // Another computer's sessions are never in Done here.
    expect(doneReason(row('remote', { archivedAt: NOW, remote: { computerId: 'm', computerName: 'M', sessionId: 's', status: 'idle', offline: false } as SessionRowData['remote'] }), NOW, DAYS)).toBeNull();
  });

  it('reads as the row says it', () => {
    expect(doneReasonLabel({ kind: 'done' })).toBe('Done');
    expect(doneReasonLabel({ kind: 'merged', pr: 123 })).toBe('Merged #123');
    expect(doneReasonLabel({ kind: 'inactive', days: 1 })).toBe('Inactive 1 day');
    expect(doneReasonLabel({ kind: 'inactive', days: 4 })).toBe('Inactive 4 days');
  });
});

describe('markedDoneAt', () => {
  const DAY = 24 * HOUR;
  const remote = (done: { inactive: boolean; steps: number } | null) => ({ computerId: 'm', computerName: 'M', sessionId: 's', status: null, offline: false, done }) as SessionRowData['remote'];
  it('is when you (or its merged pull request) marked it Done, here or on another computer', () => {
    expect(markedDoneAt(row('done', { archivedAt: NOW - HOUR, updatedAt: NOW - 2 * HOUR, unread: true }), NOW, DAYS)).toBe(NOW - HOUR);
    expect(markedDoneAt(row('merged', { archivedAt: NOW - HOUR, updatedAt: NOW - 2 * HOUR, mergedPr: 7 }), NOW, DAYS)).toBe(NOW - HOUR);
    expect(markedDoneAt(row('there', { archivedAt: NOW - HOUR, remote: remote({ inactive: false, steps: 0 }) }), NOW, DAYS)).toBe(NOW - HOUR);
  });

  it('is null while it is listed, reopened, back with new activity, or only inactive', () => {
    expect(markedDoneAt(row('listed'), NOW, DAYS)).toBeNull();
    // Undo or Reopen: no longer marked, restored by hand.
    expect(markedDoneAt(row('reopened', { archivedAt: null, restoredAt: NOW - HOUR, updatedAt: NOW - 3 * HOUR }), NOW, DAYS)).toBeNull();
    // A new message to it: activity after the mark brings it back.
    expect(markedDoneAt(row('messaged', { archivedAt: NOW - 2 * HOUR, updatedAt: NOW - HOUR }), NOW, DAYS)).toBeNull();
    expect(markedDoneAt(row('quiet', { updatedAt: NOW - 5 * DAY - HOUR }), NOW, DAYS)).toBeNull();
    expect(markedDoneAt(row('there-quiet', { archivedAt: NOW - HOUR, remote: remote({ inactive: true, steps: 0 }) }), NOW, DAYS)).toBeNull();
    expect(markedDoneAt(row('there-listed', { remote: remote(null) }), NOW, DAYS)).toBeNull();
  });
});

describe('a session read while open', () => {
  const waitedOn = row('waited-on', { updatedAt: NOW - 2 * HOUR, unread: true });
  const older = row('older', { updatedAt: NOW - 3 * HOUR, unread: true });
  const waiting = { sinceOf: (r: SessionRowData) => (r.unread ? r.updatedAt : null), showWaiting: true };
  const groups = (rows: SessionRowData[]) => groupSessions(rows, waiting).map((g) => [g.group, g.rows.map((r) => r.id)]);

  it('keeps its section and place until you leave it', () => {
    const read = { ...waitedOn, unread: false };
    expect(groups([read, older])).toEqual([['needs-you', ['older']], ['open', ['waited-on']]]);
    holdRead('waited-on');
    try {
      expect(groups([read, older])).toEqual([['needs-you', ['older', 'waited-on']]]);
      expect(sessionGroup({ ...read })).toBe('review');
      // A reply sets it working: the hold doesn't keep it from moving then.
      expect(sessionGroup({ ...read, live: live('running') })).toBe('working');
    } finally {
      releaseRead('waited-on');
    }
    expect(groups([read, older])).toEqual([['needs-you', ['older']], ['open', ['waited-on']]]);
  });
});

describe('a session that is not a companion’s, through its turns', () => {
  const waiting = { sinceOf: (r: SessionRowData) => (r.unread ? r.updatedAt : null), showWaiting: true };
  const groupOf = (r: SessionRowData) => groupSessions([r], waiting)[0]!.group;
  const finished = row('mine', { updatedAt: NOW - HOUR, unread: true });

  it('waits for you when its turn ends, stays there while you read it, and goes to Open once you leave', () => {
    expect(groupOf(finished)).toBe('needs-you');
    // Opened and read: held in place while it is open.
    holdRead('mine');
    try {
      expect(groupOf({ ...finished, unread: false })).toBe('needs-you');
    } finally {
      releaseRead('mine');
    }
    expect(groupOf({ ...finished, unread: false })).toBe('open');
  });

  it('Mark as unread puts it back in Waiting for you, held or not', () => {
    const read = { ...finished, unread: false };
    expect(groupOf({ ...read, unread: true })).toBe('needs-you');
    holdRead('mine');
    try {
      expect(groupOf({ ...read, unread: true })).toBe('needs-you');
    } finally {
      releaseRead('mine');
    }
    expect(groupOf({ ...read, unread: true })).toBe('needs-you');
  });
});

describe('a session on another computer, read while open', () => {
  // As the Sidebar's waiting order: a row waits while its status is unread (`waitingFor`).
  const waiting = { sinceOf: (r: SessionRowData) => (rowStatus(r) === 'unread' ? r.updatedAt : null), showWaiting: true };
  const groupOf = (r: SessionRowData) => groupSessions([r], waiting)[0]!.group;
  const remote = (status: NonNullable<SessionRowData['remote']>['status'], unread: boolean) =>
    row('remote:c1:s1', { summary: null, unread, remote: { computerId: 'c1', computerName: 'involv-elio', sessionId: 's1', projectId: 'p', projectName: 'app', status, waitingTool: null, workingSince: null, profile: null, offline: false, lastSeen: null } });

  it('stays in Waiting for you while you look at it, then goes to Open once you leave, as a session here', () => {
    expect(groupOf(remote('unread', true))).toBe('needs-you');
    holdRead('remote:c1:s1');
    try {
      expect(groupOf(remote('idle', false))).toBe('needs-you');
      expect(groupOf(remote(null, false))).toBe('needs-you');
    } finally {
      releaseRead('remote:c1:s1');
    }
    expect(groupOf(remote('idle', false))).toBe('open');
  });
});

describe('a job a companion started, through its turns', () => {
  const waiting = { sinceOf: (r: SessionRowData) => (r.unread ? r.updatedAt : null), showWaiting: true };
  const groupOf = (r: SessionRowData) => groupSessions([r], waiting)[0]!.group;
  const job = row('job', { updatedAt: NOW - HOUR, unread: true, summary: { startedByCompanion: 'nova' } as SessionRowData['summary'] });

  it('waits for you in Waiting for you once it finishes, stays while you read it, then goes to Open', () => {
    expect(groupOf(job)).toBe('needs-you');
    holdRead('job');
    try {
      expect(groupOf({ ...job, unread: false })).toBe('needs-you');
    } finally {
      releaseRead('job');
    }
    expect(groupOf({ ...job, unread: false })).toBe('open');
  });

  it('comes back to Waiting for you with Mark as unread', () => {
    expect(groupOf({ ...job, unread: false })).toBe('open');
    expect(groupOf({ ...job, unread: true })).toBe('needs-you');
    expect(sessionGroup({ ...job, unread: true })).toBe('review');
  });
});

describe('groupSessions', () => {
  const rows = [
    row('pinned-yesterday', { updatedAt: NOW - 20 * HOUR, pinned: true }),
    row('read', { updatedAt: NOW - HOUR }),
    row('waiting', { updatedAt: NOW - 3 * 24 * HOUR, live: live('needs-you') }),
    row('busy', { updatedAt: NOW, live: live('running') }),
    row('unread', { updatedAt: NOW - 2 * HOUR, unread: true }),
    row('read-earlier', { updatedAt: NOW - 30 * HOUR }),
    row('failed', { updatedAt: NOW - 60_000, error: true }),
  ];

  it('puts needs-you and working first, then what you haven\'t read, then what you have', () => {
    expect(sessionGroup(rows[2]!)).toBe('needs-you');
    expect(sessionGroup(rows[3]!)).toBe('working');
    expect(sessionGroup(rows[4]!)).toBe('review');
    expect(sessionGroup(rows[1]!)).toBe('open');
    expect(sessionGroup(rows[5]!)).toBe('open');
    // A failed run is something to look at, as an unread one is.
    expect(sessionGroup(rows[6]!)).toBe('review');
    // Idle with a background task isn't "Working": nothing for you to watch in the conversation.
    expect(sessionGroup(row('x', { live: { ...live('idle'), background: ['npm test'] } }))).toBe('open');
  });

  it('puts pinned sessions in Pinned, unless they wait on you or are working', () => {
    expect(sessionGroup(rows[0]!)).toBe('pinned');
    expect(sessionGroup(row('x', { pinned: true, live: live('needs-you') }))).toBe('needs-you');
    expect(sessionGroup(row('x', { pinned: true, live: live('running') }))).toBe('working');
    expect(sessionGroup(row('x', { pinned: true, unread: true }))).toBe('pinned');
  });

  it('keeps the given order inside a section and skips empty sections', () => {
    const groups = groupSessions(rows);
    expect(groups.map((g) => [g.group, ids(g.rows)])).toEqual([
      ['needs-you', ['waiting']],
      ['working', ['busy']],
      ['pinned', ['pinned-yesterday']],
      ['review', ['unread', 'failed']],
      ['open', ['read', 'read-earlier']],
    ]);
    expect(groupSessions([rows[1]!]).map((g) => g.group)).toEqual(['open']);
    expect(groupSessions([])).toEqual([]);
  });

  it('orders Working by when you set each session going, not by its last write', () => {
    const working = (id: string, since: number, updatedAt: number, pinned = false) => row(id, { updatedAt, pinned, live: { ...live('running'), updatedAt: since } });
    // 'first' was started before 'second' but wrote more recently: it stays below.
    const rows = [working('first', NOW - 10 * 60_000, NOW), working('second', NOW - 5 * 60_000, NOW - 60_000), working('pin', NOW - HOUR, NOW - HOUR, true)];
    const list = buildSessionList(rows, { search: '', project: null, now: NOW, archiveAfterDays: DAYS });
    expect(groupSessions(list.active).map((g) => ids(g.rows))).toEqual([['pin', 'second', 'first']]);
  });

  it('lists pinned sessions above To review and Open, each newest first', () => {
    const list = buildSessionList(
      [row('new', { updatedAt: NOW - 60_000 }), row('older', { updatedAt: NOW - 5 * HOUR }), row('fresh', { updatedAt: NOW - 3 * HOUR, unread: true }), row('pin', { updatedAt: NOW - 2 * HOUR, pinned: true }), row('old-pin', { updatedAt: old, pinned: true })],
      { search: '', project: null, now: NOW, archiveAfterDays: DAYS },
    );
    expect(groupSessions(list.active).map((g) => [g.group, ids(g.rows)])).toEqual([
      ['pinned', ['pin', 'old-pin']],
      ['review', ['fresh']],
      ['open', ['new', 'older']],
    ]);
  });

  it('keeps pinned sessions at the top of Needs you', () => {
    const list = buildSessionList([row('ask', { updatedAt: NOW, live: live('needs-you') }), row('pin', { updatedAt: old, pinned: true, live: live('needs-you') })], { search: '', project: null, now: NOW, archiveAfterDays: DAYS });
    expect(groupSessions(list.active).map((g) => ids(g.rows))).toEqual([['pin', 'ask']]);
  });

  it('lists the sessions to go through: To review, then Open, in the order given', () => {
    expect(ids(triageOrder([rows[1]!, rows[2]!, rows[4]!, rows[0]!, rows[5]!, rows[6]!, rows[3]!]))).toEqual(['unread', 'failed', 'read', 'read-earlier']);
  });

  it('puts snoozed sessions in neither list, and a due reminder under Reminders above To review', () => {
    const snoozed = row('later', { summary: { remindAt: NOW + HOUR, remindedAt: null } as SessionRowData['summary'], unread: true, pinned: true });
    const busy = row('busy', { summary: { remindAt: NOW + HOUR, remindedAt: null } as SessionRowData['summary'], live: live('running') });
    const due = row('due', { summary: { remindAt: NOW - HOUR, remindedAt: NOW } as SessionRowData['summary'] });
    const list = buildSessionList([snoozed, busy, due, row('unread', { unread: true })], { search: '', project: null, now: NOW, archiveAfterDays: DAYS });
    expect([ids(list.active), ids(list.archived), ids(list.snoozed)]).toEqual([['busy', 'due', 'unread'], [], ['later']]);
    expect(groupSessions(list.active).map((g) => [g.group, ids(g.rows)])).toEqual([
      ['working', ['busy']],
      ['reminders', ['due']],
      ['review', ['unread']],
    ]);
    expect(ids(triageOrder(list.active))).toEqual(['due', 'unread']);
    // Searching, the snoozed ones are listed under Snoozed, before Done.
    const rows = buildListRows(list.active, [], { now: NOW, archivedOpen: false, snoozed: list.snoozed });
    expect(rows.filter((r) => r.kind === 'group').map((r) => r.kind === 'group' && r.group)).toEqual(['working', 'reminders', 'review', 'snoozed']);
  });

  it('finds a session by its note', () => {
    const noted = row('noted', { summary: { note: 'waiting on Jan' } as SessionRowData['summary'] });
    expect(ids(buildSessionList([noted, row('other')], { search: 'jan', project: null, now: NOW, archiveAfterDays: DAYS }).active)).toEqual(['noted']);
  });

  it('keeps a session with an unsent message or a queued prompt listed, however old', () => {
    const list = buildSessionList([row('kept', { updatedAt: old, kept: true }), row('gone', { updatedAt: old })], { search: '', project: null, now: NOW, archiveAfterDays: DAYS });
    expect([ids(list.active), ids(list.archived)]).toEqual([['kept'], ['gone']]);
  });
});

describe('buildListRows', () => {
  const midnight = NOW - 6 * HOUR;
  const active = [row('busy', { live: live('running') }), row('a', { updatedAt: midnight + HOUR }), row('b', { updatedAt: midnight + 2 * HOUR })];
  const archived = [row('old', { updatedAt: old })];
  const shape = (rows: ReturnType<typeof buildListRows>) =>
    rows.map((r) =>
      r.kind === 'session'
        ? `${r.data.id}${r.kept ? ' (kept)' : ''}`
        : r.kind === 'group'
          ? `[${r.group} ${r.count}${r.first ? ' first' : ''}${r.open ? '' : ' closed'}]`
          : r.kind === 'queue'
            ? `queue:${r.entry.item.prompt}`
            : r.kind === 'hidden'
              ? `+${r.count} hidden`
              : r.kind === 'project' || r.kind === 'project-summary' || r.kind === 'queue-label'
                ? `<${r.kind}>`
                : `[${r.kind === 'queue-header' ? 'queue' : 'archived'} ${r.count} ${r.open ? 'open' : 'closed'}${r.kind === 'queue-header' && r.first ? ' first' : ''}]`,
    );
  const saved = (prompt: string, cwd = '/p/a'): LaterItem => ({
    id: prompt,
    cwd,
    prompt,
    attachments: [],
    typed: null,
    context: [],
    model: null,
    effort: null,
    permissionMode: 'default',
    workspace: 'current',
    baseRef: 'fresh',
    branch: null,
    profileId: null,
    autoStart: false,
    createdAt: NOW,
    position: 0,
    waitFor: { kind: 'project' },
  });
  const entry = (prompt: string, state: QueueEntry['state'] = 'waiting'): QueueEntry => ({
    item: saved(prompt),
    state,
    label: null,
    detail: null,
    blockers: [],
    baseState: state,
    autoStart: false,
    autoBlocked: null,
    finished: null,
    hold: null,
  });
  const queueOf = (...prompts: string[]) => ({ entries: prompts.map((p) => entry(p)), ready: 0 });

  it('puts a header above each section and an open Archived last', () => {
    // Closed, its header is docked under the list rather than in it.
    expect(shape(buildListRows(active, archived, { now: NOW, archivedOpen: false }))).toEqual(['[working 1 first]', 'busy', '[open 2]', 'a', 'b']);
    const open = buildListRows(active, archived, { now: NOW, archivedOpen: true });
    expect(shape(open)).toEqual(['[working 1 first]', 'busy', '[open 2]', 'a', 'b', '[archived 1 open]', 'old']);
    expect(open.at(-1)).toMatchObject({ kind: 'session', archived: true });
  });

  it('shows no Archived toggle without archived sessions, and no headers for an empty list', () => {
    expect(shape(buildListRows([], [], { now: NOW, archivedOpen: true }))).toEqual([]);
    expect(shape(buildListRows([], archived, { now: NOW, archivedOpen: true }))).toEqual(['[archived 1 open]', 'old']);
  });

  it('puts the Queue right under Working, above Pinned, and only when it has items', () => {
    const pinned = row('pin', { pinned: true, updatedAt: midnight + 3 * HOUR });
    const queue = queueOf('Monthly export', 'Speaker notes');
    expect(shape(buildListRows([...active, pinned], archived, { now: NOW, archivedOpen: false, queue }))).toEqual([
      '[working 1 first]',
      'busy',
      '[queue 2 open]',
      'queue:Monthly export',
      'queue:Speaker notes',
      '[pinned 1]',
      'pin',
      '[open 2]',
      'a',
      'b',
    ]);
    // Without Working, it takes Working's place: after Needs you, before the rest.
    const waiting = row('ask', { live: live('needs-you') });
    expect(shape(buildListRows([waiting, active[1]!], [], { now: NOW, archivedOpen: false, queue }))).toEqual(['[needs-you 1 first]', 'ask', '[queue 2 open]', 'queue:Monthly export', 'queue:Speaker notes', '[open 1]', 'a']);
    expect(shape(buildListRows([], [], { now: NOW, archivedOpen: false, queue }))).toEqual(['[queue 2 open first]', 'queue:Monthly export', 'queue:Speaker notes']);
    expect(shape(buildListRows(active, [], { now: NOW, archivedOpen: false, queue: { entries: [], ready: 0 } }))).toEqual(['[working 1 first]', 'busy', '[open 2]', 'a', 'b']);
  });

  it('in Quickest to unblock, ranks what needs you, then what you read, then what still works, without the Queue or Pinned', () => {
    const quick = new Map([
      ['slow', { reviewMinutes: 5, testsFailed: false }],
      ['fast', { reviewMinutes: 2, testsFailed: false }],
      ['fast-failing', { reviewMinutes: 2, testsFailed: true }],
      ['ask', { reviewMinutes: 1, testsFailed: false }],
    ]);
    const list = [
      row('read-old', { updatedAt: NOW - 3 * HOUR }),
      row('slow', { unread: true }),
      row('fast-failing', { unread: true, updatedAt: NOW - 10 * 60_000 }),
      row('pin', { pinned: true }),
      row('no-card', { unread: true }),
      row('busy', { live: live('running') }),
      row('fast', { unread: true }),
      row('ask', { live: live('needs-you') }),
      row('failed', { error: true }),
    ];
    expect(quickestGroups(list, quick).map((g) => [g.group, g.rows.map((r) => r.id)])).toEqual([
      // Waiting for you first; then by review time, failing tests last among equals, and sessions without a card after.
      ['review', ['ask', 'fast', 'fast-failing', 'slow', 'no-card', 'failed']],
      ['read', ['pin', 'read-old']],
      ['still-working', ['busy']],
    ]);
    expect(shape(buildListRows(list, [], { now: NOW, archivedOpen: false, queue: queueOf('Idea'), sort: 'quickest', quick }))).toEqual([
      '[review 6 first]',
      'ask',
      'fast',
      'fast-failing',
      'slow',
      'no-card',
      'failed',
      '[read 2]',
      'pin',
      'read-old',
      '[still-working 1]',
      'busy',
    ]);
  });

  it('labels the review group by what Quickest to unblock puts in it', () => {
    expect(groupLabel('review')).toBe('To review');
    expect(groupLabel('review', 'recent')).toBe('To review');
    expect(groupLabel('review', 'quickest')).toBe('Needs you or review');
    expect(groupLabel('read', 'quickest')).toBe('Read');
  });

  it('never closes Needs review, and says nothing on Still working’s closed header', () => {
    const list = [row('a', { unread: true }), row('b', { live: live('running') })];
    const rows = buildListRows(list, [], { now: NOW, archivedOpen: false, sort: 'quickest', closed: new Set(['still-working']) });
    expect(shape(rows)).toEqual(['[review 1 first]', 'a', '[still-working 1 closed]']);
  });

  it('never offers queued prompts to Select all', () => {
    const rows = buildListRows(active, archived, { now: NOW, archivedOpen: true, queue: queueOf('Idea') });
    expect([...sessionsByHeader(rows)]).toEqual([['working', ['busy']], ['open', ['a', 'b']], ['archived', ['old']]]);
  });

  it('skips the rows of closed sections and keeps their headers and counts', () => {
    const closed = new Set(['working', 'open', 'queue'] as const);
    expect(shape(buildListRows(active, [], { now: NOW, archivedOpen: false, queue: queueOf('Idea'), closed }))).toEqual(['[working 1 first closed]', '[queue 1 closed]', '[open 2 closed]']);
    // Needs you never closes.
    const waiting = row('ask', { live: live('needs-you') });
    expect(shape(buildListRows([waiting], [], { now: NOW, archivedOpen: false, closed: new Set(['working']) }))).toEqual(['[needs-you 1 first]', 'ask']);
  });

  it('keeps the open session under its closed header, with how many are hidden', () => {
    const closed = new Set(['open'] as const);
    expect(shape(buildListRows(active, [], { now: NOW, archivedOpen: false, closed, selectedId: 'b' }))).toEqual(['[working 1 first]', 'busy', '[open 2 closed]', 'b (kept)', '+1 hidden']);
    // The only session in it: nothing else is hidden.
    expect(shape(buildListRows(active, [], { now: NOW, archivedOpen: false, closed: new Set(['working']), selectedId: 'busy' }))).toEqual(['[working 1 first closed]', 'busy (kept)', '[open 2]', 'a', 'b']);
  });

  it('hides every row of a closed section, remote ones too, and keeps only the open session', () => {
    const remote = (id: string): SessionRowData => row(id, { remote: { computerId: 'm1', computerName: 'involv-elio', sessionId: id, projectId: 'p', projectName: 'app', status: null, waitingTool: null, workingSince: null, profile: null, offline: false, lastSeen: null } });
    const open = [remote('remote:m1:x'), row('a')];
    const closed = new Set(['open'] as const);
    expect(shape(buildListRows(open, [], { now: NOW, archivedOpen: false, closed }))).toEqual(['[open 2 first closed]']);
    // The open session stays under its closed header, a remote one as a local one does.
    expect(shape(buildListRows(open, [], { now: NOW, archivedOpen: false, closed, selectedId: 'remote:m1:x' }))).toEqual(['[open 2 first closed]', 'remote:m1:x (kept)', '+1 hidden']);
    // Alone in its section: its row stays, with no hidden line.
    expect(shape(buildListRows([remote('remote:m1:x')], [], { now: NOW, archivedOpen: false, closed, selectedId: 'remote:m1:x' }))).toEqual(['[open 1 first closed]', 'remote:m1:x (kept)']);
  });

  it('sums up a header: ready items on the Queue, unread sessions on a closed section', () => {
    // Unread pinned sessions stay in Pinned, so a closed Pinned has something to say.
    const unread = [row('u1', { unread: true, pinned: true, updatedAt: midnight + HOUR }), row('u2', { unread: true, pinned: true, updatedAt: midnight + 2 * HOUR }), row('r', { pinned: true, updatedAt: midnight + 3 * HOUR })];
    const rows = buildListRows(unread, [], { now: NOW, archivedOpen: false, queue: { entries: [entry('Idea', 'ready')], ready: 1 }, closed: new Set(['pinned']) });
    const headers = rows.filter((r) => r.kind === 'group' || r.kind === 'queue-header');
    expect(headers.map((h) => headerSummary(h))).toEqual([
      { text: '1 ready', tone: 'ok' },
      { text: '2 unread', tone: 'unread' },
    ]);
    // Open, a section says nothing more than its count; the Queue says nothing with none ready.
    const open = buildListRows(unread, [], { now: NOW, archivedOpen: false, queue: queueOf('Idea') });
    expect(open.filter((r) => r.kind === 'group' || r.kind === 'queue-header').map((h) => headerSummary(h))).toEqual([null, null]);
  });

  it('lists the sessions under each header, for Select all', () => {
    const open = sessionsByHeader(buildListRows(active, archived, { now: NOW, archivedOpen: true }));
    expect([...open]).toEqual([['working', ['busy']], ['open', ['a', 'b']], ['archived', ['old']]]);
    expect(sessionsByHeader(buildListRows(active, archived, { now: NOW, archivedOpen: false })).has('archived')).toBe(false);
  });

  it('docks Archived while it is closed, and lists it while it is open or a search shows its matches', () => {
    expect(archivedPlacement(3, { open: false, searching: false })).toBe('dock');
    expect(archivedPlacement(3, { open: true, searching: false })).toBe('list');
    expect(archivedPlacement(3, { open: false, searching: true })).toBe('list');
    expect(archivedPlacement(0, { open: true, searching: true })).toBeNull();
  });

  it('scrolls an opened Archived to the top only when its header landed below the middle', () => {
    const view = { scrollTop: 0, height: 400, maxScroll: 1000 };
    // High enough already: left alone.
    expect(archivedRevealTop(150, view)).toBeNull();
    expect(archivedRevealTop(200, view)).toBeNull();
    // Below the middle: the header goes 8px from the top.
    expect(archivedRevealTop(320, view)).toBe(312);
    // Measured from where the list is scrolled to, and never past the end.
    expect(archivedRevealTop(550, { ...view, scrollTop: 400 })).toBeNull();
    expect(archivedRevealTop(700, { ...view, scrollTop: 400 })).toBe(692);
    expect(archivedRevealTop(900, { ...view, maxScroll: 500 })).toBe(500);
  });
});

describe('sidebar sections', () => {
  it('starts with every section open and reads the saved state leniently', () => {
    expect(parseSections(null)).toEqual(DEFAULT_SECTIONS);
    expect(Object.values(DEFAULT_SECTIONS).every(Boolean)).toBe(true);
    expect(parseSections({ open: { open: false, pinned: true, 'needs-you': false, queue: 'no' } })).toEqual({ ...DEFAULT_SECTIONS, open: false });
    expect(parseSections('garbage')).toEqual(DEFAULT_SECTIONS);
  });

  it('reads the sections by day saved before Open: closed only when all three were', () => {
    expect(parseSections({ open: { today: true, yesterday: true, earlier: false } }).open).toBe(true);
    expect(parseSections({ open: { today: false, yesterday: false, earlier: false, pinned: false } })).toEqual({ ...DEFAULT_SECTIONS, open: false, pinned: false });
    // Once Open is stored, the old keys say nothing.
    expect(parseSections({ open: { open: true, today: false, yesterday: false, earlier: false } }).open).toBe(true);
  });

  it('shows every section while searching or filtering by project, then the saved state again', () => {
    const open = { ...DEFAULT_SECTIONS, open: false, pinned: false };
    expect([...closedSections(open, { search: '', project: null })].sort()).toEqual(['open', 'pinned']);
    expect([...closedSections(open, { search: 'export', project: null })]).toEqual([]);
    expect([...closedSections(open, { search: '', project: '/p/a' })]).toEqual([]);
    expect([...closedSections(open, { search: '  ', project: null })].sort()).toEqual(['open', 'pinned']);
  });

  it('opens or closes every section at once from one header', () => {
    expect(Object.values(toggleAllSections(DEFAULT_SECTIONS, 'open')).every((on) => !on)).toBe(true);
    expect(Object.values(toggleAllSections({ ...DEFAULT_SECTIONS, pinned: false }, 'pinned')).every((on) => on)).toBe(true);
  });

  it('keeps the Companions fold with the other sections, open by default', () => {
    expect(DEFAULT_SECTIONS.companions).toBe(true);
    expect(parseSections({ open: { companions: false } })).toEqual({ ...DEFAULT_SECTIONS, companions: false });
    // Saved before Companions could fold: it stays open.
    expect(parseSections({ open: { open: false } }).companions).toBe(true);
    expect(toggleAllSections(DEFAULT_SECTIONS, 'companions').companions).toBe(false);
  });
});

describe('waitingLabel', () => {
  it('says what a waiting session asks for', () => {
    expect(waitingLabel('Bash')).toBe('Permission: Bash');
    expect(waitingLabel('AskUserQuestion')).toBe('Question');
    expect(waitingLabel('ExitPlanMode')).toBe('Plan to review');
    expect(waitingLabel(null)).toBe('Waiting for you');
  });
});

describe('toRows', () => {
  it('merges live state and adds rows for live sessions without a transcript yet', () => {
    const l = { ...live('running'), sessionId: 'new', cwd: '/p/a/sub', startedAt: 7 };
    expect(toRows(new Map(), new Map([['new', l]]))).toMatchObject([{ id: 'new', title: 'New session', projectRoot: '/p/a', updatedAt: 7, live: l, inApp: false }]);
  });

  it('does not let an idle process move a session up', () => {
    const summary = { id: 's', title: 's', firstPrompt: null, customTitle: null, cwd: '/p/a', projectRoot: '/p/a', gitBranch: null, worktree: null, origin: 'cli', createdAt: null, updatedAt: 1_000, fileSize: null, tag: null, pinned: false, archivedAt: null, restoredAt: null, viewedAt: null, unread: false, inApp: false, profileId: 'default' } as const;
    const sessions = new Map([['s', summary]]);
    expect(toRows(sessions, new Map([['s', { ...live('idle'), sessionId: 's', updatedAt: 9_000 }]]))[0]!.updatedAt).toBe(1_000);
    expect(toRows(sessions, new Map([['s', { ...live('running'), sessionId: 's', updatedAt: 9_000 }]]))[0]!.updatedAt).toBe(9_000);
  });

  it('prefers the state of sessions running in this app and flags failed runs', () => {
    const host: SessionHostInfo = { sessionId: 'mine', cwd: '/p/a/.claude/worktrees/wt', state: 'needs-you', model: null, permissionMode: 'default', effort: null, costUsd: 0, contextPercent: null, contextTokens: null, contextMax: null, error: null, startedAt: 5, promptedAt: null, queue: [], queueHold: null, profileId: 'default', backgroundTasks: [] };
    const closed: SessionHostInfo = { ...host, sessionId: 'old', state: 'closed' };
    const rows = toRows(new Map(), new Map(), new Map([['mine', host], ['old', closed]]));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'mine', projectRoot: '/p/a', live: { status: 'needs-you', origin: 'app' }, inApp: true });
  });

  it('puts a session started in this app above one already working', () => {
    const summary = { id: 'busy', title: 'busy', firstPrompt: null, customTitle: null, cwd: '/p/a', projectRoot: '/p/a', gitBranch: null, worktree: null, origin: 'cli', createdAt: null, updatedAt: NOW - HOUR, fileSize: null, tag: null, pinned: false, archivedAt: null, restoredAt: null, viewedAt: null, unread: false, inApp: true, profileId: 'default' } as const;
    const busy: SessionHostInfo = { sessionId: 'busy', cwd: '/p/a', state: 'running', model: null, permissionMode: 'default', effort: null, costUsd: 0, contextPercent: null, contextTokens: null, contextMax: null, error: null, startedAt: NOW - 2 * HOUR, promptedAt: null, queue: [], queueHold: null, profileId: 'default', backgroundTasks: [] };
    const fresh: SessionHostInfo = { ...busy, sessionId: 'fresh', state: 'starting', startedAt: NOW };
    const rows = toRows(new Map([['busy', summary]]), new Map(), new Map([['busy', busy], ['fresh', fresh]]));
    expect(ids(buildSessionList(rows, { search: '', project: null, now: NOW, archiveAfterDays: DAYS }).active)).toEqual(['fresh', 'busy']);
  });

  it('dates a session from this app by the last message you sent it', () => {
    const host: SessionHostInfo = { sessionId: 'mine', cwd: '/p/a', state: 'running', model: null, permissionMode: 'default', effort: null, costUsd: 0, contextPercent: null, contextTokens: null, contextMax: null, error: null, startedAt: 5, promptedAt: 50, queue: [], queueHold: null, profileId: 'default', backgroundTasks: [] };
    expect(toRows(new Map(), new Map(), new Map([['mine', host]]))[0]!.live).toMatchObject({ startedAt: 5, updatedAt: 50 });
  });
});

describe('panes', () => {
  const reset = () => useSessions.setState({ selectedId: null, layout: null, paneIds: [], view: 'session' });
  const state = () => {
    const s = useSessions.getState();
    return { panes: s.paneIds, selected: s.selectedId };
  };

  it('opens sessions beside, selects into the active pane, and closes back to one', () => {
    reset();
    const s = useSessions.getState();
    s.select('a');
    expect(state()).toEqual({ panes: ['a'], selected: 'a' });
    s.openBeside('b');
    expect(state()).toEqual({ panes: ['a', 'b'], selected: 'b' });
    s.select('c');
    expect(state()).toEqual({ panes: ['a', 'c'], selected: 'c' });
    // Selecting what another pane shows just focuses it.
    s.select('a');
    expect(state()).toEqual({ panes: ['a', 'c'], selected: 'a' });
    s.openBeside('d');
    expect(state()).toEqual({ panes: ['a', 'd', 'c'], selected: 'd' });
    s.closePane('a');
    expect(state()).toEqual({ panes: ['d', 'c'], selected: 'd' });
    s.closeOtherPanes();
    expect(state()).toEqual({ panes: ['d'], selected: 'd' });
  });

  it('keeps the selected session in the active pane through every change', () => {
    reset();
    const s = useSessions.getState();
    s.select('a');
    s.openBeside('b');
    s.openBeside('c');
    s.focusPane('a');
    expect(useSessions.getState().selectedId).toBe('a');
    s.swapPanes();
    expect(useSessions.getState().selectedId).toBe('a');
    s.flipSplit();
    expect(useSessions.getState().selectedId).toBe('a');
    s.focusNext();
    expect(useSessions.getState().selectedId).not.toBe('a');
    expect(useSessions.getState().paneIds).toContain(useSessions.getState().selectedId);
  });

  it('closes the panes showing archived sessions', () => {
    reset();
    const s = useSessions.getState();
    s.select('a');
    s.openBeside('b');
    s.closeSessions(['x']);
    expect(state()).toEqual({ panes: ['a', 'b'], selected: 'b' });
    s.closeSessions(['a']);
    expect(state()).toEqual({ panes: ['b'], selected: 'b' });
    s.openBeside('c');
    s.closeSessions(['c']);
    expect(state()).toEqual({ panes: ['b'], selected: 'b' });
    s.openBeside('c');
    s.closeSessions(['b', 'c']);
    expect(state()).toEqual({ panes: [], selected: null });
    s.select('d');
    s.closeSessions(['d']);
    expect(state()).toEqual({ panes: [], selected: null });
  });

  it('keeps the same sessions array while only sizes change, so the sidebar does not redraw', () => {
    reset();
    const s = useSessions.getState();
    s.select('a');
    s.openBeside('b');
    const before = useSessions.getState().paneIds;
    s.resizePanes({ direction: 'row', children: [{ id: 'a' }, { id: 'b' }], sizes: [0.3, 0.7] });
    expect(useSessions.getState().paneIds).toBe(before);
    expect(useSessions.getState().layout).toMatchObject({ sizes: [0.3, 0.7] });
  });

  it('says so, and opens nothing, when the window has no room for another pane', () => {
    reset();
    useTilingArea.getState().set({ width: 700, height: 360 });
    const s = useSessions.getState();
    s.select('a');
    s.openBeside('b');
    s.openBeside('c');
    expect(state()).toEqual({ panes: ['a', 'b'], selected: 'b' });
    s.dropOn('c', { kind: 'pane', id: 'a', zone: 'top' });
    expect(state()).toEqual({ panes: ['a', 'b'], selected: 'b' });
    useTilingArea.getState().set(null);
    s.openBeside('c');
    expect(state()).toEqual({ panes: ['a', 'b', 'c'], selected: 'c' });
  });

  it('turns a split only when the result fits the window', () => {
    reset();
    const s = useSessions.getState();
    s.select('a');
    s.openBeside('b');
    s.openBeside('c');
    const before = useSessions.getState().layout;
    useTilingArea.getState().set({ width: 1100, height: 700 });
    s.flipSplit();
    expect(useSessions.getState().layout).toBe(before);
    useTilingArea.getState().set(null);
    s.flipSplit();
    expect(useSessions.getState().layout).not.toBe(before);
  });

  it('drops a pane or a new session onto a part of a pane', () => {
    reset();
    const s = useSessions.getState();
    s.select('a');
    s.openBeside('b');
    s.dropOn('a', { kind: 'pane', id: 'b', zone: 'right' });
    expect(state()).toEqual({ panes: ['b', 'a'], selected: 'a' });
    s.dropOn('n', { kind: 'pane', id: 'b', zone: 'bottom' });
    expect(state()).toEqual({ panes: ['b', 'n', 'a'], selected: 'n' });
    s.dropOn('x', { kind: 'pane', id: 'n', zone: 'center' });
    expect(state()).toEqual({ panes: ['b', 'x', 'a'], selected: 'x' });
  });

  it('docks along a window edge, and a session already open moves instead of opening twice', () => {
    reset();
    const s = useSessions.getState();
    s.select('a');
    s.openBeside('b');
    s.openBeside('c');
    useTilingArea.getState().set({ width: 2400, height: 1200 });
    s.dropOn('c', { kind: 'edge', side: 'right' });
    expect(state().panes).toHaveLength(3);
    expect(useSessions.getState().layout).toMatchObject({ direction: 'row' });
    s.dropOn('n', { kind: 'edge', side: 'left' });
    expect(state()).toEqual({ panes: ['n', 'a', 'b', 'c'], selected: 'n' });
    // The sidebar row of a session that is open moves its pane: still four panes, none duplicated.
    s.dropOn('a', { kind: 'edge', side: 'bottom' });
    expect([...useSessions.getState().paneIds].sort()).toEqual(['a', 'b', 'c', 'n']);
    useTilingArea.getState().set(null);
  });
});

describe('startupSession', () => {
  const rows = [row('mine', { inApp: true }), row('terminal')];

  it('reopens the last session the sidebar lists', () => {
    expect(startupSession(rows, 'mine', 'last', 'switchboard')).toBe('mine');
    expect(startupSession(rows, 'terminal', 'last', 'all')).toBe('terminal');
  });

  it('opens New session for a hidden, missing or unknown session, or when asked to', () => {
    expect(startupSession(rows, 'terminal', 'last', 'switchboard')).toBeNull();
    expect(startupSession(rows, 'gone', 'last', 'all')).toBeNull();
    expect(startupSession(rows, null, 'last', 'all')).toBeNull();
    expect(startupSession(rows, 'mine', 'new', 'all')).toBeNull();
    expect(startupSession(rows, 'mine', 'home', 'all')).toBeNull();
  });
});
