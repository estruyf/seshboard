import { describe, expect, it } from 'vitest';
import { BUILT_IN_PIPELINES, REMOTE_FEATURE_STARTED_BY, type RemoteArchivedSession, type RemoteRunState, type RemoteSession, type RemoteSessions } from '@seshboard/protocol/client';
import { sidebarForest } from './pipelineTree.ts';
import {
  filterBySource,
  isRemoteCompanionChat,
  isRemoteProjectKey,
  offlineLine,
  offlineStartLine,
  onlySource,
  onlyThereLine,
  remoteProfileColor,
  remoteProjectKey,
  doneKey,
  remoteRows,
  remoteRowStatus,
  remoteTreeRuns,
  shownList,
  showsOnly,
  splitByScope,
  startedByOf,
  whoseRow,
  sourceOf,
  THIS_COMPUTER,
  toggleOnly,
  toggleSource,
} from './remoteRows.ts';
import { pinComputers, pinOf, railRemoteCompanions, remoteCompanionEntries, remoteCompanionState } from './remoteCompanions.ts';
import type { SessionRowData } from './sessionsStore.ts';
import { archivedSince, buildListRows, buildSessionList, doneReason, doneReasonLabel, groupsFor, isActive, rowStatus } from './sidebarRows.ts';

const HOUR = 3_600_000;
const NOW = new Date(2026, 9, 15, 15, 0).getTime();

const session = (id: string, status: RemoteSession['status'], extra: Partial<RemoteSession> = {}): RemoteSession => ({
  id,
  title: `Remote ${id}`,
  projectId: '0123456789abcdef',
  projectName: 'involv-timesheet',
  branch: 'main',
  status,
  updatedAt: NOW - HOUR,
  unread: false,
  pinned: false,
  model: null,
  permissionMode: null,
  profile: null,
  ...extra,
});

const mystic = { id: 'm1', name: 'mystic', state: 'connected' as const, lastSeen: null };

const local = (id: string, extra: Partial<SessionRowData> = {}): SessionRowData => ({
  id,
  title: id,
  projectRoot: '/Users/me/app',
  updatedAt: NOW - 2 * HOUR,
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
  ...extra,
});

describe('remote rows', () => {
  it('maps a remote session to a sidebar row, keeping its computer', () => {
    const list: RemoteSessions = { sessions: [session('s1', 'working')], prompts: [] };
    const [row] = remoteRows([mystic], new Map([['m1', list]]));
    expect(row).toMatchObject({
      id: 'remote:m1:s1',
      title: 'Remote s1',
      projectRoot: remoteProjectKey('m1', '0123456789abcdef'),
      branch: 'main',
      live: null,
      summary: null,
      inApp: true,
      remote: { computerId: 'm1', computerName: 'mystic', sessionId: 's1', projectName: 'involv-timesheet', status: 'running', offline: false },
    });
    expect(isRemoteProjectKey(row!.projectRoot)).toBe(true);
    expect(sourceOf(row!)).toBe('m1');
    // No permission mode: another app runs it there, so its Seshboard can't stop it.
    expect(row!.remote?.elsewhere).toBe(true);
    const [hosted] = remoteRows([mystic], new Map([['m1', { sessions: [session('s1', 'working', { permissionMode: 'default' })], prompts: [] }]]));
    expect(hosted!.remote?.elsewhere).toBe(false);
    const [idle] = remoteRows([mystic], new Map([['m1', { sessions: [session('s1', 'idle')], prompts: [] }]]));
    expect(idle!.remote?.elsewhere).toBe(false);
    expect(sourceOf(local('a'))).toBe(THIS_COMPUTER);
  });

  it('uses the same status rules as that computer: an open prompt is needs you', () => {
    expect(remoteRowStatus({ status: 'idle', unread: false }, true)).toBe('needs-you');
    expect(remoteRowStatus({ status: 'needs-you', unread: false }, false)).toBe('needs-you');
    expect(remoteRowStatus({ status: 'working', unread: false }, false)).toBe('running');
    expect(remoteRowStatus({ status: 'background', unread: false }, false)).toBe('background');
    expect(remoteRowStatus({ status: 'idle', unread: true }, false)).toBe('unread');
    expect(remoteRowStatus({ status: 'error', unread: false }, false)).toBe('error');
    expect(remoteRowStatus({ status: 'stopped', unread: false }, false)).toBeNull();
    const list: RemoteSessions = {
      sessions: [session('s1', 'idle')],
      prompts: [
        { requestId: 'r2', sessionId: 's1', toolName: 'Edit', input: {}, title: null, description: null, alwaysLabel: null, createdAt: 20 },
        { requestId: 'r1', sessionId: 's1', toolName: 'Bash', input: {}, title: null, description: null, alwaysLabel: null, createdAt: 10 },
      ],
    };
    const [row] = remoteRows([mystic], new Map([['m1', list]]));
    expect(rowStatus(row!)).toBe('needs-you');
    // The oldest prompt says what it waits for.
    expect(row!.remote?.waitingTool).toBe('Bash');
  });

  it('keeps an offline computer’s last list and drops a forgotten one’s', () => {
    const lists = new Map([['m1', { sessions: [session('s1', 'idle')], prompts: [] }]]);
    const [row] = remoteRows([{ ...mystic, state: 'offline', lastSeen: NOW - 2 * HOUR }], lists);
    expect(row!.remote).toMatchObject({ offline: true, lastSeen: NOW - 2 * HOUR });
    expect(remoteRows([], lists)).toEqual([]);
    // Connected but not listed yet: nothing to show.
    expect(remoteRows([mystic], new Map())).toEqual([]);
  });
});

describe('Done on another computer', () => {
  const done = (id: string, extra: Partial<RemoteArchivedSession> = {}): RemoteArchivedSession => ({ id, title: `Done ${id}`, projectId: '0123456789abcdef', projectName: 'involv-timesheet', branch: 'main', updatedAt: NOW - 30 * HOUR, archivedAt: NOW - 2 * HOUR, inactive: false, profile: null, steps: 0, ...extra });
  const lists = new Map([['m1', { sessions: [session('s1', 'idle')], prompts: [] } satisfies RemoteSessions]]);

  it('lists its sessions in Done under this computer’s Done, saying why each went there', () => {
    const rows = remoteRows([mystic], lists, new Map([['m1', [done('d1'), done('d2', { inactive: true, archivedAt: NOW - HOUR })]]]));
    const { active, archived } = buildSessionList(rows, { search: '', project: null, now: NOW, archiveAfterDays: 3 });
    expect(active.map((r) => r.id)).toEqual(['remote:m1:s1']);
    expect(archived.map((r) => r.id)).toEqual(['remote:m1:d1', 'remote:m1:d2']);
    const [byHand, inactive] = archived;
    expect(byHand!.remote).toMatchObject({ computerName: 'mystic', sessionId: 'd1', status: null, treeRunId: null, done: { inactive: false, steps: 0 } });
    expect(isActive(byHand!, NOW, 3)).toBe(false);
    expect(archivedSince(byHand!, NOW, 3)).toBe(NOW - 2 * HOUR);
    expect(doneReasonLabel(doneReason(byHand!, NOW, 3)!)).toBe('Done');
    expect(doneReasonLabel(doneReason(inactive!, NOW, 3)!)).toBe('Inactive 1 day');
  });

  it('shows a session reopened a moment ago once, in the list, before Done is read again', () => {
    const rows = remoteRows([mystic], lists, new Map([['m1', [done('s1'), done('d1')]]]));
    expect(rows.map((r) => [r.id, isActive(r, NOW, 3)])).toEqual([
      ['remote:m1:s1', true],
      ['remote:m1:d1', false],
    ]);
  });

  it('reads Done again only when a session leaves the list or joins it', () => {
    const before = doneKey({ sessions: [session('b', 'idle'), session('a', 'working')] });
    expect(doneKey({ sessions: [session('a', 'idle'), session('b', 'needs-you')] })).toBe(before);
    expect(doneKey({ sessions: [session('a', 'idle')] })).not.toBe(before);
  });
});

describe('pipeline runs on another computer', () => {
  const pipeline = { ...BUILT_IN_PIPELINES[0]!, builtIn: true, createdAt: 0, updatedAt: 0 };
  const run = (over: Partial<RemoteRunState['run']> = {}, steps: Array<Partial<RemoteRunState['steps'][number]>> = []): RemoteRunState => ({
    run: { id: 'run-1', pipelineId: pipeline.id, pipeline, parentSessionId: null, task: 'Add a toggle', title: 'Add a toggle', projectId: '0123456789abcdef', projectName: 'involv-timesheet', worktree: true, status: 'running', reason: null, waitingFor: null, hold: null, step: 0, round: 1, sentBackTo: null, pr: null, unattended: false, createdAt: NOW - 2 * HOUR, updatedAt: NOW - HOUR, endedAt: null, archivedAt: null, restoredAt: null, ...over },
    steps: steps.map((step) => ({ runId: over.id ?? 'run-1', step: 'Plan', index: 0, round: 1, sessionId: null, status: 'done', outcome: 'clean', verdict: null, reason: null, startedAt: 0, endedAt: null, ...step })),
  });

  it('lists a run started from New session there as a run row, keyed by its run', () => {
    const list: RemoteSessions = { sessions: [], prompts: [], runs: [run({ status: 'waiting', waitingFor: 'push' })] };
    const [row] = remoteRows([mystic], new Map([['m1', list]]));
    expect(row).toMatchObject({ id: 'remote:m1:run-1', title: 'Add a toggle', projectRoot: remoteProjectKey('m1', '0123456789abcdef'), isWorktree: true, remote: { sessionId: 'run-1', runRow: true, treeRunId: 'run-1', status: 'needs-you' } });
    expect(rowStatus(row!)).toBe('needs-you');
  });

  it('names the trigger that started a session or a run there, for the bolt on its row', () => {
    const origin = { name: 'CI fails on main', kind: 'ci' as const, ref: 'CI #4512', url: 'https://github.com/acme/app/actions/runs/4512', at: NOW - HOUR };
    const list: RemoteSessions = { sessions: [session('s1', 'working', { trigger: origin }), session('s2', 'idle')], prompts: [], runs: [run({ trigger: { ...origin, name: 'New issues' }, unattended: true })] };
    const rows = remoteRows([mystic], new Map([['m1', list]]));
    expect(Object.fromEntries(rows.map((r) => [r.id, r.remote?.trigger]))).toEqual({ 'remote:m1:s1': 'CI fails on main', 'remote:m1:s2': null, 'remote:m1:run-1': 'New issues' });
  });

  it('gives a session the run it started, and no run row for that run', () => {
    const list: RemoteSessions = { sessions: [session('s1', 'idle')], prompts: [], runs: [run({ parentSessionId: 's1', status: 'done' })] };
    const rows = remoteRows([mystic], new Map([['m1', list]]));
    expect(rows.map((r) => r.id)).toEqual(['remote:m1:s1']);
    expect(rows[0]!.remote).toMatchObject({ treeRunId: 'run-1' });
    expect(rows[0]!.remote?.runRow).toBeUndefined();
    // A parent with a run is stopped through its run, not taken for a session another app runs.
    const [parent] = remoteRows([mystic], new Map([['m1', { ...list, sessions: [session('s1', 'working')] }]]));
    expect(parent!.remote?.elsewhere).toBe(false);
  });

  it('puts a run row’s steps under it in step order, and lifts a parent while its run waits for you', () => {
    const lists = new Map<string, RemoteSessions>([
      [
        'm1',
        {
          sessions: [session('parent', 'idle'), session('val', 'idle', { parentId: 'run-1' }), session('exec', 'idle', { parentId: 'run-1' }), session('plan', 'idle', { parentId: 'parent' })],
          prompts: [],
          runs: [
            run({}, [
              { step: 'Execute', index: 1, sessionId: 'exec' },
              { step: 'Validate', index: 2, sessionId: 'val' },
            ]),
            run({ id: 'run-2', parentSessionId: 'parent', status: 'waiting', waitingFor: 'push' }),
          ],
        },
      ],
    ]);
    const treeRuns = remoteTreeRuns([mystic], lists);
    expect(treeRuns.map((state) => [state.run.id, state.run.parentSessionId])).toEqual([
      ['remote:m1:run-1', null],
      ['remote:m1:run-2', 'remote:m1:parent'],
    ]);
    const forest = sidebarForest(remoteRows([mystic], lists), [], NOW, Number.POSITIVE_INFINITY, new Set(), treeRuns);
    expect(forest.children.get('remote:m1:run-1')?.map((r) => r.id)).toEqual(['remote:m1:exec', 'remote:m1:val']);
    const parent = forest.roots.find((r) => r.id === 'remote:m1:parent')!;
    expect(rowStatus(parent)).toBe('needs-you');
  });
});

describe('local and remote sessions together', () => {
  const list: RemoteSessions = {
    sessions: [session('ask', 'idle', { updatedAt: NOW - 5 * 60_000 }), session('run', 'working'), session('old', 'idle', { updatedAt: NOW - 30 * 24 * HOUR })],
    prompts: [{ requestId: 'r', sessionId: 'ask', toolName: 'AskUserQuestion', input: {}, title: null, description: null, alwaysLabel: null, createdAt: 1 }],
  };
  const remote = remoteRows([mystic], new Map([['m1', list]]));
  const rows = [local('here', { updatedAt: NOW - 10 * 60_000 }), local('pinned', { pinned: true }), ...remote];

  it('groups and sorts them with the same rules', () => {
    const { active, archived } = buildSessionList(rows, { search: '', project: null, now: NOW, archiveAfterDays: 7 });
    // Another computer lists only what its sidebar does: never archived here, however old.
    expect(archived).toEqual([]);
    expect(isActive(remote[2]!, NOW, 7)).toBe(true);
    const groups = groupsFor(active).map((g) => [g.group, g.rows.map((r) => r.id)]);
    expect(groups).toEqual([
      ['needs-you', ['remote:m1:ask']],
      ['working', ['remote:m1:run']],
      ['pinned', ['pinned']],
      ['open', ['here', 'remote:m1:old']],
    ]);
    const listRows = buildListRows(active, archived, { now: NOW, archivedOpen: false });
    expect(listRows.filter((r) => r.kind === 'session').length).toBe(5);
  });

  it('orders Working by when that computer set each session going', () => {
    const working: RemoteSessions = {
      sessions: [session('first', 'working', { updatedAt: NOW, workingSince: NOW - 10 * 60_000 }), session('second', 'working', { updatedAt: NOW - 60_000, workingSince: NOW - 5 * 60_000 })],
      prompts: [],
    };
    const both = remoteRows([mystic], new Map([['m1', working]]));
    expect(groupsFor(both)[0]!.rows.map((r) => r.id)).toEqual(['remote:m1:second', 'remote:m1:first']);
  });

  it('finds remote sessions by project and computer name', () => {
    const find = (search: string) => buildSessionList(rows, { search, project: null, now: NOW, archiveAfterDays: 7 }).active.map((r) => r.id);
    expect(find('mystic')).toEqual(['remote:m1:ask', 'remote:m1:run', 'remote:m1:old']);
    expect(find('timesheet')).toHaveLength(3);
    expect(find('app')).toEqual(['pinned', 'here']);
  });

  it('filters by a remote project like a local one', () => {
    const project = remoteProjectKey('m1', '0123456789abcdef');
    expect(buildSessionList(rows, { search: '', project, now: NOW, archiveAfterDays: 7 }).active).toHaveLength(3);
  });
});

describe('the Computers filter', () => {
  const sources = [THIS_COMPUTER, 'm1', 'm2'];
  const rows = [local('a'), { ...local('b'), remote: { computerId: 'm1' } as SessionRowData['remote'] }, { ...local('c'), remote: { computerId: 'm2' } as SessionRowData['remote'] }];

  it('leaves out the hidden computers, this one too', () => {
    expect(filterBySource(rows, new Set()).map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(filterBySource(rows, new Set([THIS_COMPUTER])).map((r) => r.id)).toEqual(['b', 'c']);
    expect(filterBySource(rows, onlySource(sources, 'm2')).map((r) => r.id)).toEqual(['c']);
  });

  it('a chip shows only its computer, and everything again', () => {
    const only = toggleOnly(sources, new Set(), 'm1');
    expect([...only].sort()).toEqual(['local', 'm2']);
    expect(showsOnly(sources, only, 'm1')).toBe(true);
    expect(showsOnly(sources, only, 'm2')).toBe(false);
    expect(toggleOnly(sources, only, 'm1').size).toBe(0);
    // From one computer only, another chip moves the filter there.
    expect([...toggleOnly(sources, only, THIS_COMPUTER)].sort()).toEqual(['m1', 'm2']);
  });

  it('a checkbox hides or shows one computer', () => {
    expect([...toggleSource(new Set(), 'm1')]).toEqual(['m1']);
    expect([...toggleSource(new Set(['m1']), 'm1')]).toEqual([]);
  });
});

describe('the wording', () => {
  it('says how long an offline computer has been away', () => {
    expect(offlineLine('mystic', NOW - 2 * HOUR, NOW)).toBe('mystic is offline. Last seen 2h ago.');
    expect(offlineLine('mystic', null, NOW)).toBe('mystic is offline.');
    expect(offlineStartLine('studio', NOW - 2 * HOUR, NOW)).toBe('studio is offline since 2h ago. You can start there once it is back.');
  });

  it('says what only works on that computer, with one helper', () => {
    expect(onlyThereLine('Terminal', 'mystic')).toBe('Terminal is on mystic. Not available from here.');
    expect(onlyThereLine('Changes', 'mystic')).toBe('Changes are on mystic. Not available from here.');
  });
});

describe('remote profile colours', () => {
  const local = [{ name: 'Personal', color: 'green' as const }, { name: 'Work', color: 'orange' as const }];
  it('takes this computer’s colour for a profile of the same name', () => {
    expect(remoteProfileColor({ id: 'x', name: ' work ', color: 'blue' }, local)).toBe('orange');
  });
  it('keeps the other computer’s colour when no profile matches', () => {
    expect(remoteProfileColor({ id: 'x', name: 'Client', color: 'blue' }, local)).toBe('blue');
  });
});

describe('Mine and All on a shared computer', () => {
  // Mine: what this computer started there (s-mine), one it sent a message to (s-sent), a step of someone else's run it
  // answered (s-my-step), and their sub-sessions.
  const shared = { ...mystic, mineHere: ['s-mine', 's-sent', 's-my-step'], ownName: 'mystic', features: [REMOTE_FEATURE_STARTED_BY] };
  const list: RemoteSessions = {
    sessions: [
      session('s-mine', 'working'),
      session('s-step', 'idle', { parentId: 's-mine' }),
      session('s-sent', 'idle', { startedBy: 'Dmitriy' }),
      session('s-theirs', 'needs-you', { startedBy: 'Sarah' }),
      session('s-their-step', 'idle', { parentId: 's-theirs', startedBy: 'Sarah' }),
      session('s-their-parent', 'idle', { startedBy: 'Dmitriy' }),
      session('s-my-step', 'idle', { parentId: 's-their-parent' }),
      session('s-there', 'idle', { startedBy: null }),
    ],
    prompts: [{ requestId: 'r1', sessionId: 's-theirs', toolName: 'Bash', input: {}, title: null, description: null, alwaysLabel: null, createdAt: 1 }],
  };
  const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id.replace('remote:m1:', ''));

  it('marks what is mine, and says who started the rest', () => {
    const rows = remoteRows([shared], new Map([['m1', list]]));
    const by = Object.fromEntries(rows.map((row) => [row.id.replace('remote:m1:', ''), [row.remote!.mine, row.remote!.startedBy]]));
    expect(by).toMatchObject({
      's-mine': [true, null],
      's-step': [true, null],
      // Sent to from here: mine, so it says no name, though Dmitriy started it.
      's-sent': [true, null],
      's-theirs': [false, 'Sarah'],
      // Started on that computer itself.
      's-there': [false, 'mystic'],
    });
  });

  it('shows only mine with Mine, keeping a parent of one of mine, and everyone’s with All', () => {
    const rows = remoteRows([shared], new Map([['m1', list]]));
    const mine = splitByScope(rows, new Map());
    expect(ids(mine.shown)).toEqual(['s-mine', 's-step', 's-sent', 's-their-parent', 's-my-step']);
    expect(ids(mine.hidden)).toEqual(['s-theirs', 's-their-step', 's-there']);
    const all = splitByScope(rows, new Map([['m1', 'all']]));
    expect(all.hidden).toEqual([]);
    expect(all.shown).toHaveLength(rows.length);
    // This computer's own rows are never filtered.
    expect(splitByScope([local('a')], new Map()).shown).toHaveLength(1);
  });

  it('counts what needs you among what it shows', () => {
    expect(ids(shownList(list, shared, 'mine').sessions)).not.toContain('s-theirs');
    expect(shownList(list, shared, 'mine').prompts).toEqual([]);
    expect(shownList(list, shared, 'all')).toBe(list);
  });

  it('says whose a row is, here and there', () => {
    const [theirs, mine] = ['s-theirs', 's-mine'].map((id) => remoteRows([shared], new Map([['m1', { ...list, sessions: [session(id, 'idle', { startedBy: 'Sarah', assignedTo: 'Dmitriy' })] }]]))[0]!);
    expect([whoseRow(theirs!), whoseRow(mine!)]).toEqual(['Dmitriy', 'Me']);
    const here = (summary: object) => whoseRow({ summary } as unknown as Parameters<typeof whoseRow>[0]);
    expect(here({ startedBy: 'Sarah', assignedTo: 'Dmitriy' })).toBe('Dmitriy');
    expect(here({ startedBy: 'Sarah', assignedTo: null })).toBe('Sarah');
    expect(here({})).toBeNull();
  });

  it('says another device when that computer doesn’t say who', () => {
    expect(startedByOf({ startedBy: undefined }, mystic)).toBe('another device');
    expect(startedByOf({ startedBy: null }, mystic)).toBe('another device');
    expect(startedByOf({ startedBy: null }, shared)).toBe('mystic');
    expect(startedByOf({ startedBy: 'Sarah’s iPhone' }, mystic)).toBe('Sarah’s iPhone');
    // Someone else added it to their sessions: theirs, whoever started it.
    expect(startedByOf({ startedBy: 'Sarah’s iPhone', assignedTo: 'Dmitriy' }, mystic)).toBe('Dmitriy');
  });

  it('leaves the others’ sessions out of the sections, without a word about them', () => {
    const rows = remoteRows([shared, { ...shared, id: 'm2', name: 'studio' }], new Map([['m1', list], ['m2', list]]));
    const { shown } = splitByScope(rows, new Map());
    const roots = (r: typeof rows) => r.filter((row) => !row.remote?.parentRowId || !r.some((p) => p.id === row.remote!.parentRowId));
    const { active } = buildSessionList(roots(shown), { search: '', project: null, now: NOW, archiveAfterDays: 7 });
    const list2 = buildListRows(active, [], { now: NOW, archivedOpen: false });
    // Needs you only had the others' session: no empty header for it.
    expect(list2.flatMap((r) => (r.kind === 'group' ? [`[${r.group} ${r.count}]`] : []))).toEqual(['[working 2]', '[open 4]']);
  });
});

describe('companions on another computer (#424)', () => {
  const companion = (id: string, name: string, sessionId: string | null, extra: Partial<NonNullable<RemoteSessions['companions']>[number]> = {}): NonNullable<RemoteSessions['companions']>[number] => ({
    id,
    name,
    sessionId,
    projects: 'All projects',
    paused: false,
    state: 'idle',
    working: 0,
    needsYou: 0,
    started: [],
    ...extra,
  });
  const list: RemoteSessions = {
    // A companion's chat runs in its own folder (`~/.seshboard/companions/<id>`), so it has its own projectId.
    sessions: [session('chat', 'idle', { unread: true, projectId: 'c0c0c0c0c0c0c0c0', projectName: 'Innie' }), session('work', 'working')],
    prompts: [],
    companions: [companion('c1', 'Innie', 'chat', { appearance: 'face', body: 'cup', color: 'teal', working: 2, needsYou: 1, state: 'needs-you' }), companion('c2', 'Later', null)],
  };

  it("marks a companion's chat, so the session groups leave it out", () => {
    const rows = remoteRows([mystic], new Map([['m1', list]]));
    const chat = rows.find((r) => r.id === 'remote:m1:chat')!;
    expect(chat.remote?.companionChat).toEqual({ id: 'c1', name: 'Innie' });
    expect(isRemoteCompanionChat(chat)).toBe(true);
    expect(rows.filter((r) => !isRemoteCompanionChat(r)).map((r) => r.id)).toEqual(['remote:m1:work']);
  });

  it("marks the companion's earlier chats in its folder too, and nothing else", () => {
    const withOld: RemoteSessions = { ...list, sessions: [...list.sessions, session('old-chat', 'idle', { projectId: 'c0c0c0c0c0c0c0c0', projectName: 'Innie' }), session('innie-project', 'idle', { projectName: 'Innie' })] };
    const rows = remoteRows([mystic], new Map([['m1', withOld]]));
    expect(rows.filter(isRemoteCompanionChat).map((r) => r.id)).toEqual(['remote:m1:chat', 'remote:m1:old-chat']);
    // A project that happens to share the companion's name stays a session.
    expect(rows.find((r) => r.id === 'remote:m1:innie-project')?.remote?.companionChat).toBeUndefined();
  });

  it('keeps the chat out of the groups on Mine and on All alike', () => {
    const rows = remoteRows([{ ...mystic, mineHere: [] }], new Map([['m1', list]]));
    const split = splitByScope(rows, new Map([['m1', 'mine' as const]]));
    expect([...split.shown, ...split.hidden].filter((r) => !isRemoteCompanionChat(r)).map((r) => r.id)).toEqual(['remote:m1:work']);
  });

  it('marks nothing on a computer from before companions', () => {
    const { companions: _, ...old } = list;
    expect(remoteRows([mystic], new Map([['m1', old]])).some(isRemoteCompanionChat)).toBe(false);
  });

  it("lists each followed computer's companions with its chat's row, face and counts", () => {
    const [innie, later] = remoteCompanionEntries([mystic], new Map([['m1', list]]));
    expect(innie).toMatchObject({ key: 'm1:c1', name: 'Innie', computerName: 'mystic', offline: false, rowId: 'remote:m1:chat', own: 'unread', look: { appearance: 'face', body: 'cup', color: 'teal' } });
    expect(innie!.started).toEqual(['running', 'running', 'needs-you']);
    // Its brief there made its chat unread; with a question of its own it needs you, and says so.
    const quiet = { ...innie!, started: [], waits: 0 };
    expect(remoteCompanionState(quiet, 'lively')).toMatchObject({ face: 'done', indicator: { ring: 'none', unread: true }, state: { status: 'unread', line: 'New reply', unread: true } });
    expect(remoteCompanionState({ ...quiet, asks: true, waits: 1 }, 'lively')).toMatchObject({ face: 'question', indicator: { ring: 'needs-you' }, state: { status: 'needs-you', line: 'Needs you', unread: true } });
    expect(remoteCompanionState({ ...quiet, own: 'idle', paused: true }, 'lively').face).toBe('sleeping');
    expect(remoteCompanionState({ ...quiet, own: 'unread', paused: true }, 'lively').face).toBe('done');
    // Not started yet: no chat to open; a computer from before faces gets the initial.
    expect(later).toMatchObject({ rowId: null, own: undefined, started: [], look: { appearance: 'initial' } });
  });

  it('keeps an offline computer\'s companions, and leaves out a computer the filter hides', () => {
    const offline = { ...mystic, state: 'offline' as const };
    expect(remoteCompanionEntries([offline], new Map([['m1', list]])).map((e) => [e.name, e.offline])).toEqual([
      ['Innie', true],
      ['Later', true],
    ]);
    expect(remoteCompanionEntries([mystic], new Map([['m1', list]]), new Set(['m1']))).toEqual([]);
    expect(remoteCompanionEntries([mystic], new Map())).toEqual([]);
  });

  describe('pinned to the rail', () => {
  it('draws a pin from its computer’s list, and from the pin alone while the computer is offline with no list', () => {
    const [innie] = remoteCompanionEntries([mystic], new Map([['m1', list]]));
    const pin = pinOf(innie!);
    expect(pin).toEqual({ computerId: 'm1', id: 'c1', name: 'Innie', computerName: 'mystic', appearance: 'face', body: 'cup', color: 'teal' });
    const [live] = railRemoteCompanions([pin], [mystic], new Map([['m1', list]]));
    expect(live).toMatchObject({ slot: '@m1:c1', key: 'm1:c1', offline: false, entry: { rowId: 'remote:m1:chat' } });
    const [off] = railRemoteCompanions([pin], [{ ...mystic, state: 'offline' as const }], new Map());
    expect(off).toMatchObject({ slot: '@m1:c1', offline: true, entry: null, computerName: 'mystic' });
    // Shown even when the Computers filter hides that computer's sessions: the pin is your choice.
    expect(railRemoteCompanions([pin], [], new Map())).toEqual([]);
  });

  it('tells the pins which companions each computer still has', () => {
    const { companions: _, ...old } = list;
    expect(pinComputers([mystic, { ...mystic, id: 'm2', state: 'offline' as const }], new Map<string, RemoteSessions>([['m1', list], ['m2', old as RemoteSessions]]))).toEqual([
      { id: 'm1', name: 'mystic', connected: true, companions: [expect.objectContaining({ id: 'c1', name: 'Innie', color: 'teal' }), expect.objectContaining({ id: list.companions![1]!.id })] },
      { id: 'm2', name: 'mystic', connected: false, companions: undefined },
    ]);
  });
});
});
