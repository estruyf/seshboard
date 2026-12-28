import { describe, expect, it } from 'vitest';
import { BUILT_IN_PIPELINES, type LiveSession, type PipelineRunState, type SessionSummary } from '@seshboard/protocol/client';
import { asksWords, childTone, parentRunLine, pipelinesRunning, readTargets, runRowLine, sidebarForest, stepMeta, treeNeedsYouLine } from './pipelineTree.ts';
import type { SessionRowData } from './sessionsStore.ts';
import { buildListRows, buildSessionList, groupSessions, isActive, rowStatus, subGroupOpen, unreadInTree, type SubGroups } from './sidebarRows.ts';
import { provideSubSessionGroups } from './pipelineTreeStore.ts';
import { buildComputerRows } from './sidebarComputerRows.ts';
import { buildProjectRows } from './sidebarProjectRows.ts';
import { sidebarGroups } from './sidebarOrder.ts';

const NOW = new Date(2026, 9, 20, 15, 0).getTime();
const HOUR = 3_600_000;
const pipeline = { ...BUILT_IN_PIPELINES[0]!, builtIn: true, createdAt: 0, updatedAt: 0 };

const row = (id: string, over: Partial<SessionRowData> = {}, parentId: string | null = null): SessionRowData => ({
  id,
  title: id,
  projectRoot: '/work/app',
  updatedAt: NOW - HOUR,
  branch: null,
  isWorktree: false,
  live: null,
  summary: { parentId, createdAt: NOW - 2 * HOUR } as SessionSummary,
  pinned: false,
  archivedAt: null,
  restoredAt: null,
  unread: false,
  inApp: true,
  error: false,
  profileId: 'default',
  ...over,
});
const live = (status: LiveSession['status']) => ({ status, origin: 'app' }) as LiveSession;

const run = (over: Partial<PipelineRunState['run']> = {}, steps: Array<Partial<PipelineRunState['steps'][number]>> = []): PipelineRunState => ({
  run: { id: 'run-1', pipelineId: pipeline.id, pipeline, parentSessionId: 'parent', task: null, title: 'Add a usage cost toggle', projectRoot: '/work/app', cwd: '/work/app', profileId: null, status: 'running', reason: null, waitingFor: null, hold: null, step: 0, round: 1, sentBackTo: null, pr: null, unattended: false, createdAt: NOW - HOUR, updatedAt: NOW - HOUR, endedAt: null, archivedAt: null, restoredAt: null, ...over },
  steps: steps.map((s) => ({ runId: over.id ?? 'run-1', step: 'Plan', index: 0, round: 1, sessionId: null, status: 'done', outcome: 'clean', verdict: null, reason: null, plan: null, actions: [], startedAt: 0, endedAt: null, ...s })),
});

const ids = (rows: readonly SessionRowData[]) => rows.map((r) => r.id);

describe('sidebarForest', () => {
  it('nests a remote sub-session under its remote parent, and leaves one whose parent is not listed on its own', () => {
    const remote = (id: string, parentRowId: string | null): SessionRowData =>
      row(id, {
        summary: null,
        remote: { computerId: 'c1', computerName: 'studio', sessionId: id, projectId: 'p', projectName: 'site', status: null, waitingTool: null, workingSince: null, profile: null, offline: false, lastSeen: null, parentRowId },
      });
    const forest = sidebarForest([remote('remote:c1:parent', null), remote('remote:c1:step', 'remote:c1:parent'), remote('remote:c1:lone', 'remote:c1:run-row')], [], NOW);
    expect(ids(forest.roots)).toEqual(['remote:c1:parent', 'remote:c1:lone']);
    expect(ids(forest.children.get('remote:c1:parent') ?? [])).toEqual(['remote:c1:step']);
  });

  it('nests a session an agent on another computer started under that session’s row (#419)', () => {
    const starter = row('remote:c1:w1', {
      summary: null,
      remote: { computerId: 'c1', computerName: 'Neptune', sessionId: 'w1', projectId: 'p', projectName: 'site', status: null, waitingTool: null, workingSince: null, profile: null, offline: false, lastSeen: null, parentRowId: null },
    });
    const child = row('mac-child', { summary: { parentId: null, startedByAgent: 'w1', createdAt: NOW - HOUR } as SessionSummary });
    const orphan = row('orphan', { summary: { parentId: null, startedByAgent: 'gone', createdAt: NOW - HOUR } as SessionSummary });
    const forest = sidebarForest([starter, child, orphan], [], NOW);
    expect(ids(forest.roots)).toEqual(['remote:c1:w1', 'orphan']);
    expect(ids(forest.children.get('remote:c1:w1') ?? [])).toEqual(['mac-child']);
  });

  it('nests sub-sessions under their parent in step order, and keeps them out of the top level', () => {
    const state = run({}, [
      { step: 'Plan', index: 0, sessionId: 'plan' },
      { step: 'Execute', index: 1, sessionId: 'exec' },
      { step: 'Validate', index: 2, sessionId: 'val' },
      { step: 'Execute', index: 1, round: 2, sessionId: 'exec2' },
    ]);
    const rows = [row('val', {}, 'parent'), row('exec2', {}, 'parent'), row('parent'), row('plan', {}, 'parent'), row('exec', {}, 'parent'), row('other')];
    const forest = sidebarForest(rows, [state], NOW);
    expect(ids(forest.roots)).toEqual(['parent', 'other']);
    expect(ids(forest.children.get('parent')!)).toEqual(['plan', 'exec', 'exec2', 'val']);
    expect(forest.parentOf.get('val')).toBe('parent');
  });

  it('shows a child on its own when its parent is not listed', () => {
    const forest = sidebarForest([row('orphan', {}, 'gone'), row('a')], [], NOW);
    expect(ids(forest.roots)).toEqual(['orphan', 'a']);
  });

  it('lifts a parent to the most urgent state of its children, which puts it in Needs you', () => {
    const rows = [row('parent'), row('exec', { live: live('needs-you') }, 'parent'), row('val', { live: live('running') }, 'parent')];
    const forest = sidebarForest(rows, [], NOW);
    const parent = forest.roots[0]!;
    expect(rowStatus(parent)).toBe('needs-you');
    expect(groupSessions(forest.roots)[0]).toMatchObject({ group: 'needs-you' });
    // The child itself is unchanged.
    expect(rowStatus(forest.children.get('parent')![1]!)).toBe('running');
  });

  it('counts the run waiting for you (Push, a stop) even with no child asking', () => {
    const forest = sidebarForest([row('parent'), row('plan', {}, 'parent')], [run({ status: 'waiting', waitingFor: 'push', step: 3 })], NOW);
    expect(rowStatus(forest.roots[0]!)).toBe('needs-you');
    const working = sidebarForest([row('parent')], [run({ status: 'running' })], NOW);
    expect(rowStatus(working.roots[0]!)).toBe('running');
  });

  it('keeps a parent with an old, idle tree in the main list while a child works', () => {
    const oldParent = row('parent', { updatedAt: NOW - 30 * 24 * HOUR });
    const forest = sidebarForest([oldParent, row('exec', { live: live('running') }, 'parent')], [], NOW);
    expect(isActive(oldParent, NOW, 2)).toBe(false);
    expect(isActive(forest.roots[0]!, NOW, 2)).toBe(true);
  });

  it('adds run rows with their sub-sessions under them, and archives a quiet one as a tree', () => {
    const active = run({ id: 'run-a', parentSessionId: null, title: 'Add dark mode' }, [{ step: 'Plan', index: 0, sessionId: 'plan', status: 'working' }]);
    const recent = run({ id: 'run-b', parentSessionId: null, status: 'done', endedAt: NOW - 2 * HOUR });
    const stale = run({ id: 'run-c', parentSessionId: null, status: 'stopped', endedAt: NOW - 30 * HOUR, updatedAt: NOW - 30 * HOUR });
    const rows = [row('plan', { live: live('running') }, 'run-a'), row('late', { updatedAt: NOW - 30 * HOUR }, 'run-c')];
    const forest = sidebarForest(rows, [active, recent, stale], NOW, 1);
    expect(ids(forest.roots)).toEqual(['run-a', 'run-b', 'run-c']);
    expect(ids(forest.children.get('run-a')!)).toEqual(['plan']);
    expect(ids(forest.children.get('run-c')!)).toEqual(['late']);
    const runRow = forest.roots.find((r) => r.id === 'run-a')!;
    expect(runRow).toMatchObject({ title: 'Add dark mode', projectRoot: '/work/app', summary: null });
    expect(rowStatus(runRow)).toBe('running');
    expect(isActive(runRow, NOW, 1)).toBe(true);
    // Quiet for longer than the archive days: the stale run row goes to Archived, with its sub-session under it.
    const { active: up, archived } = buildSessionList(forest.roots, { search: '', project: null, now: NOW, archiveAfterDays: 1, children: forest.children });
    expect(ids(up)).toEqual(['run-a', 'run-b']);
    expect(ids(archived)).toEqual(['run-c']);
    // With loose ends (files not committed in its worktree), the run row stays listed, as a session with them does.
    const kept = sidebarForest(rows, [active, recent, stale], NOW, 1, new Set(['run-c']));
    expect(ids(buildSessionList(kept.roots, { search: '', project: null, now: NOW, archiveAfterDays: 1, children: kept.children }).archived)).toEqual([]);
  });

  it('auto-archives a tree by its newest activity, never while its run goes on', () => {
    const old = NOW - 5 * 24 * HOUR;
    const parent = row('parent', { updatedAt: old });
    // A sub-session written to an hour ago keeps the whole tree up.
    const fresh = sidebarForest([parent, row('exec', { updatedAt: old }, 'parent'), row('val', {}, 'parent')], [run({ status: 'stopped' })], NOW, 2);
    expect(isActive(fresh.roots[0]!, NOW, 2)).toBe(true);
    expect(ids(fresh.children.get('parent')!)).toEqual(['exec', 'val']);
    // Quiet everywhere: the parent goes, its sub-sessions with it.
    const quiet = sidebarForest([parent, row('exec', { updatedAt: old }, 'parent')], [run({ status: 'done' })], NOW, 2);
    expect(isActive(quiet.roots[0]!, NOW, 2)).toBe(false);
    expect(ids(quiet.children.get('parent')!)).toEqual(['exec']);
    // A run that waits for you keeps a quiet tree up.
    const waiting = sidebarForest([parent, row('exec', { updatedAt: old }, 'parent')], [run({ status: 'waiting', waitingFor: 'push', updatedAt: old })], NOW, 2);
    expect(isActive(waiting.roots[0]!, NOW, 2)).toBe(true);
  });

  it('archives and unarchives a tree together, and lets one sub-session leave it', () => {
    const at = NOW - 10 * 60_000;
    const archivedTree = sidebarForest([row('parent', { archivedAt: at }), row('exec', { archivedAt: at }, 'parent'), row('val', { archivedAt: at }, 'parent')], [run({ status: 'stopped' })], NOW, 2);
    expect(ids(archivedTree.roots)).toEqual(['parent']);
    expect(isActive(archivedTree.roots[0]!, NOW, 2)).toBe(false);
    expect(ids(archivedTree.children.get('parent')!)).toEqual(['exec', 'val']);
    const restored = sidebarForest([row('parent', { restoredAt: at }), row('exec', { restoredAt: at }, 'parent'), row('val', { restoredAt: at }, 'parent')], [run({ status: 'stopped' })], NOW, 2);
    expect(isActive(restored.roots[0]!, NOW, 2)).toBe(true);
    expect(ids(restored.children.get('parent')!)).toEqual(['exec', 'val']);
    // One sub-session archived alone: it leaves the tree for Archived; the parent and the other step stay.
    const one = sidebarForest([row('parent'), row('exec', { archivedAt: at }, 'parent'), row('val', {}, 'parent')], [run({ status: 'stopped' })], NOW, 2);
    expect(ids(one.roots)).toEqual(['parent', 'exec']);
    expect(ids(one.children.get('parent')!)).toEqual(['val']);
    const { active, archived } = buildSessionList(one.roots, { search: '', project: null, now: NOW, archiveAfterDays: 2, children: one.children });
    expect([ids(active), ids(archived)]).toEqual([['parent'], ['exec']]);
  });

  it('lets a search find a parent through its sub-sessions', () => {
    const forest = sidebarForest([row('parent'), row('Validate', {}, 'parent')], [], NOW);
    const { active } = buildSessionList(forest.roots, { search: 'valid', project: null, now: NOW, archiveAfterDays: 2, children: forest.children });
    expect(ids(active)).toEqual(['parent']);
  });
});

describe('the tree in the list', () => {
  const forest = sidebarForest([row('parent'), row('plan', {}, 'parent'), row('exec', {}, 'parent'), row('solo')], [], NOW);

  it('lists a parent closed by default, and its sub-sessions under it once open', () => {
    const closed = buildListRows(forest.roots, [], { now: NOW, archivedOpen: false, children: forest.children });
    const sessions = closed.filter((r) => r.kind === 'session');
    expect(sessions.map((r) => r.kind === 'session' && r.data.id)).toEqual(['parent', 'solo']);
    expect(sessions[0]).toMatchObject({ parent: { open: false, count: 2 } });
    expect(sessions[1]).not.toHaveProperty('parent');

    const open = buildListRows(forest.roots, [], { now: NOW, archivedOpen: false, children: forest.children, openParents: new Set(['parent']) });
    const rows = open.flatMap((r) => (r.kind === 'session' ? [r] : []));
    expect(rows.map((r) => r.data.id)).toEqual(['parent', 'plan', 'exec', 'solo']);
    expect(rows[1]).toMatchObject({ child: { parentId: 'parent', position: 1, count: 2, level: 2 } });
    expect(rows[2]).toMatchObject({ child: { position: 2 } });
  });

  it('gives a sub-session with sessions of its own a toggle, and lists them under it once open', () => {
    const deep = sidebarForest([row('top'), row('mid', {}, 'top'), row('pr-1', {}, 'mid'), row('pr-2', {}, 'mid')], [], NOW);
    const list = (open: string[]) => buildListRows(deep.roots, [], { now: NOW, archivedOpen: false, children: deep.children, openParents: new Set(open) }).flatMap((r) => (r.kind === 'session' ? [r] : []));
    const midOnly = list(['top']);
    expect(midOnly.map((r) => r.data.id)).toEqual(['top', 'mid']);
    expect(midOnly[1]).toMatchObject({ parent: { open: false, count: 2 }, child: { parentId: 'top', level: 2 } });
    const all = list(['top', 'mid']);
    expect(all.map((r) => r.data.id)).toEqual(['top', 'mid', 'pr-1', 'pr-2']);
    expect(all[2]).toMatchObject({ child: { parentId: 'mid', position: 1, count: 2, level: 3 } });
  });

  it('keeps the parent of the open sub-session in a closed section', () => {
    const list = buildListRows(forest.roots, [], { now: NOW, archivedOpen: false, children: forest.children, closed: new Set(['open']), selectedId: 'exec' });
    expect(list.flatMap((r) => (r.kind === 'session' ? [r.data.id] : []))).toEqual(['parent']);
  });

  it('keeps the top of the tree when the open session is deeper in it, in a closed section', () => {
    const deep = sidebarForest([row('top'), row('mid', {}, 'top'), row('pr-1', {}, 'mid'), row('solo')], [], NOW);
    const kept = (selectedId: string) => buildListRows(deep.roots, [], { now: NOW, archivedOpen: false, children: deep.children, closed: new Set(['open']), selectedId }).flatMap((r) => (r.kind === 'session' ? [`${r.data.id}${r.kept ? ' (kept)' : ''}`] : []));
    expect(kept('pr-1')).toEqual(['top (kept)']);
    expect(kept('mid')).toEqual(['top (kept)']);
    expect(kept('solo')).toEqual(['solo (kept)']);
    // A session that is not in the list (a companion's chat, in Companions) keeps nothing.
    expect(kept('companion-chat')).toEqual([]);
  });

  it('orders ⌃⇥ and ⌘P like the open sidebar: children only under an open parent, none in the rail', () => {
    const rows = [row('parent'), row('plan', {}, 'parent'), row('solo')];
    const flat = (open: ReadonlySet<string>) => sidebarGroups(rows, { now: NOW, archiveAfterDays: 2, runs: [], openParents: open }).flatMap((g) => ids(g.rows));
    expect(flat(new Set())).toEqual(['parent', 'solo']);
    expect(flat(new Set(['parent']))).toEqual(['parent', 'plan', 'solo']);
  });

  it('puts a run row in its group by state', () => {
    const waiting = run({ id: 'run-a', parentSessionId: null, status: 'waiting', waitingFor: 'you', reason: 'Validate has no verdict.' });
    const groups = sidebarGroups([row('solo')], { now: NOW, archiveAfterDays: 2, runs: [waiting], openParents: new Set() });
    expect(groups[0]).toMatchObject({ group: 'needs-you' });
    expect(ids(groups[0]!.rows)).toEqual(['run-a']);
  });
});

describe('the tree in words', () => {
  const state = run({ step: 2, round: 2 }, [
    { step: 'Plan', index: 0, sessionId: 'plan', reason: 'plan approved' },
    { step: 'Execute', index: 1, sessionId: 'exec', status: 'working' },
    { step: 'Validate', index: 2, round: 2, sessionId: 'val', status: 'working' },
    { step: 'Validate', index: 2, sessionId: 'val1', verdict: { kind: 'changes', items: [] } },
  ]);

  it('says the model and state of a sub-session', () => {
    expect(stepMeta(state, state.steps[0]!)).toBe('Opus · plan approved');
    expect(stepMeta(state, state.steps[1]!)).toBe('Sonnet · fork of Plan · working');
    expect(stepMeta(state, state.steps[2]!)).toBe('Opus · read only · working');
    expect(stepMeta(state, state.steps[3]!)).toBe('Opus · changes needed');
  });

  it('says where the run is, on the parent and on a run row', () => {
    expect(parentRunLine(state, 'switchboard')).toBe('Validate · round 2 · 3 of 4 · switchboard');
    expect(runRowLine(run({ parentSessionId: null }), 'switchboard')).toBe('Run · Plan · 1 of 4 · switchboard');
    expect(runRowLine(run({ parentSessionId: null }), null)).toBe('Run · Plan · 1 of 4');
  });

  it('says what a parent waits for', () => {
    expect(treeNeedsYouLine(state, { title: 'Execute', toolName: 'AskUserQuestion' })).toBe('Needs you · Execute asks a question');
    expect(treeNeedsYouLine(run({ status: 'waiting', waitingFor: 'push', step: 3 }), null)).toBe('Needs you · Push waits for you');
    expect(treeNeedsYouLine(run({ status: 'waiting', waitingFor: 'you', reason: 'Validate has no verdict.' }), null)).toBe('Needs you · Validate has no verdict');
    expect(treeNeedsYouLine(null, null)).toBe('Needs you');
    expect(asksWords('Bash')).toBe('asks to use Bash');
    expect(asksWords(null)).toBe('waits for you');
  });

  it('colours a sub-session by its session first, then its step', () => {
    expect(childTone('needs-you', 'done')).toBe('needs-you');
    expect(childTone(null, 'done')).toBe('done');
    // A step the run finished is done, read or not; a session outside a run's steps still shows unread.
    expect(childTone('unread', 'done')).toBe('done');
    expect(childTone('unread', null)).toBe('unread');
    expect(childTone('idle', 'working')).toBe('working');
    expect(childTone(null, null)).toBe('idle');
  });

  it('counts the pipelines running for the footer', () => {
    expect(pipelinesRunning([state, run({ id: 'run-2', status: 'done' })])).toBe('1 pipeline running');
    expect(pipelinesRunning([state, run({ id: 'run-2', status: 'waiting' })])).toBe('2 pipelines running');
    expect(pipelinesRunning([])).toBeNull();
  });
});

describe('Mark as read and unread on a parent', () => {
  const kid = (id: string, parentId: string, over: Partial<SessionRowData> = {}) => row(id, over, parentId);

  it('takes its sub-sessions at any depth, and only those it changes', () => {
    const forest = sidebarForest([row('parent'), kid('a', 'parent', { unread: true }), kid('b', 'parent'), kid('a-1', 'b', { unread: true }), row('other', { unread: true })], [], NOW);
    const parent = forest.roots.find((r) => r.id === 'parent')!;
    expect(parent.unread).toBe(false);
    expect(unreadInTree(parent)).toBe(true);
    expect(ids(readTargets(parent, forest.children, false))).toEqual(['a', 'a-1']);
    expect(ids(readTargets(parent, forest.children, true))).toEqual(['parent', 'b']);
    // On a sub-session: it and what is under it.
    expect(ids(readTargets(forest.children.get('parent')!.find((r) => r.id === 'b')!, forest.children, false))).toEqual(['a-1']);
  });

  it('says read once they all are, and leaves out one marked done', () => {
    const forest = sidebarForest([row('parent'), kid('a', 'parent'), kid('done', 'parent', { unread: true, archivedAt: NOW, updatedAt: NOW - HOUR })], [], NOW);
    const parent = forest.roots.find((r) => r.id === 'parent')!;
    expect(ids(forest.children.get('parent')!)).toEqual(['a']);
    expect(unreadInTree(parent)).toBe(false);
    expect(ids(readTargets(parent, forest.children, true))).toEqual(['parent', 'a']);
  });

  it('sees one that is only unread two levels down', () => {
    const forest = sidebarForest([row('parent'), kid('mid', 'parent'), kid('leaf', 'mid', { unread: true })], [], NOW);
    expect(unreadInTree(forest.roots[0]!)).toBe(true);
    expect(ids(readTargets(forest.roots[0]!, forest.children, false))).toEqual(['leaf']);
  });

  it('leaves out other computers’ rows it can’t change: away, too old for unread, a run row', () => {
    const there = (id: string, computerId: string, over: object = {}, unread = false) =>
      row(id, { summary: null, unread, remote: { computerId, computerName: computerId, sessionId: id, projectId: 'p', projectName: 'site', status: null, waitingTool: null, workingSince: null, profile: null, offline: false, lastSeen: null, parentRowId: 'parent', ...over } });
    const away = sidebarForest([row('parent'), there('gone', 'c1', { offline: true }, true)], [], NOW);
    // Nothing to do now, so the parent doesn't offer Mark as read.
    expect(unreadInTree(away.roots[0]!)).toBe(false);
    expect(ids(readTargets(away.roots[0]!, away.children, false))).toEqual([]);
    const forest = sidebarForest([row('parent'), there('new', 'c1'), there('old', 'c2'), there('run', 'c1', { runRow: true })], [], NOW);
    expect(ids(readTargets(forest.roots[0]!, forest.children, true, (id) => id === 'c1'))).toEqual(['parent', 'new']);
    const unread = sidebarForest([row('parent'), there('old', 'c2', {}, true)], [], NOW);
    expect(ids(readTargets(unread.roots[0]!, unread.children, false, () => false))).toEqual(['old']);
  });

  it('skips a run row, which has no read state', () => {
    const state = run({ parentSessionId: null }, [{ sessionId: 'step' }]);
    const forest = sidebarForest([row('step', { unread: true })], [state], NOW);
    expect(unreadInTree(forest.roots[0]!)).toBe(true);
    expect(ids(readTargets(forest.roots[0]!, forest.children, true))).toEqual([]);
    expect(ids(readTargets(forest.roots[0]!, forest.children, false))).toEqual(['step']);
  });
});

describe('many sub-sessions, by state', () => {
  const kids = [
    row('read-1', {}, 'parent'),
    row('unread-1', { unread: true }, 'parent'),
    row('failed', { error: true }, 'parent'),
    row('read-2', {}, 'parent'),
    row('busy', { live: live('running') }, 'parent'),
    row('unread-2', { unread: true }, 'parent'),
    row('asks', { live: live('needs-you') }, 'parent'),
    row('pin', { pinned: true }, 'parent'),
  ];
  const list = (rows: SessionRowData[], over: { open?: string[]; closed?: string[]; selectedId?: string; runs?: PipelineRunState[] } = {}) => {
    const forest = sidebarForest(rows, over.runs ?? [], NOW);
    const subGroups: SubGroups = { steps: forest.steps, isOpen: (parentId, group) => !over.closed?.includes(`${parentId}:${group}`), selectedId: over.selectedId ?? null };
    return buildListRows(forest.roots, [], { now: NOW, archivedOpen: false, children: forest.children, openParents: new Set(over.open ?? ['parent']), subGroups });
  };
  const shape = (rows: ReturnType<typeof list>) => rows.flatMap((r) => (r.kind === 'session' ? [r.data.id] : r.kind === 'sub-group' ? [`[${r.group} ${r.count}${r.open ? '' : ' closed'}]`] : []));

  it('labels them in the order of the list, what failed under Waiting for you, each group in the order they started', () => {
    const rows = list([row('parent'), ...kids]);
    expect(shape(rows)).toEqual(['parent', '[needs-you 2]', 'failed', 'asks', '[working 1]', 'busy', '[pinned 1]', 'pin', '[review 2]', 'unread-1', 'unread-2', '[open 2]', 'read-1', 'read-2']);
    expect(rows.flatMap((r) => (r.kind === 'session' && r.child ? [r.child.position] : []))).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('keeps two or fewer, and a pipeline’s steps, one plain list', () => {
    expect(shape(list([row('parent'), ...kids.slice(0, 2)]))).toEqual(['parent', ...ids(kids.slice(0, 2))]);
    const steps = run({}, ids(kids).map((sessionId, index) => ({ sessionId, index })));
    expect(shape(list([row('parent'), ...kids], { runs: [steps] }))).toEqual(['parent', ...ids(kids)]);
  });

  it('labels three, and puts a reminder that came due under To review', () => {
    expect(shape(list([row('parent'), ...kids.slice(0, 3)]))).toEqual(['parent', '[needs-you 1]', 'failed', '[review 1]', 'unread-1', '[open 1]', 'read-1']);
    const due = row('due', { summary: { parentId: 'parent', createdAt: NOW, remindedAt: NOW } as SessionSummary });
    expect(shape(list([row('parent'), ...kids.slice(0, 5), due]))).toEqual(['parent', '[needs-you 1]', 'failed', '[working 1]', 'busy', '[review 2]', 'unread-1', 'due', '[open 2]', 'read-1', 'read-2']);
  });

  it('labels them grouped by project and by computer too, not in Done', () => {
    const forest = sidebarForest([row('parent'), ...kids], [], NOW);
    const labels = (rows: ReturnType<typeof list>) => rows.flatMap((r) => (r.kind === 'sub-group' ? [{ group: r.group, project: r.project }] : []));
    const groups = ['needs-you', 'working', 'pinned', 'review', 'open'];
    const base = { archivedOpen: false, folded: new Set<string>(), searching: false, children: forest.children, openParents: new Set(['parent']), subGroups: { steps: forest.steps, isOpen: () => true } };
    const project = { ...base, nameOf: (root: string) => root };
    const computer = { ...base, thisName: 'Here', thisHidden: false, computers: [] };
    const active = groups.map((group) => ({ group, project: undefined }));
    expect(labels(buildProjectRows(forest.roots, [], project))).toEqual(active.map((label) => ({ ...label, project: '/work/app' })));
    expect(labels(buildComputerRows(forest.roots, [], computer))).toEqual(active);
    const done = buildProjectRows([], forest.roots, { ...project, archivedOpen: true });
    expect(shape(done)).toEqual(['parent', ...ids(kids)]);
    expect(shape(buildComputerRows([], forest.roots, { ...computer, archivedOpen: true }))).toEqual(['parent', ...ids(kids)]);
    expect(labels(buildProjectRows([], [], { ...project, searching: true, snoozed: forest.roots }))).toEqual(active);
    expect(labels(buildComputerRows([], [], { ...computer, searching: true, snoozed: forest.roots }))).toEqual(active);
  });

  it('opens a group as set by hand, else as Settings says, and always Waiting for you and while searching', () => {
    expect(subGroupOpen('open', false, undefined, [])).toBe(true);
    expect(subGroupOpen('open', false, undefined, ['open'])).toBe(false);
    expect(subGroupOpen('open', false, true, ['open'])).toBe(true);
    expect(subGroupOpen('open', false, false, [])).toBe(false);
    expect(subGroupOpen('open', true, false, ['open'])).toBe(true);
    expect(subGroupOpen('needs-you', false, false, [])).toBe(true);
  });

  it('closes a group under one parent, and keeps the open session’s row and its place', () => {
    const closed = list([row('parent'), ...kids], { closed: ['parent:open', 'parent:review'], selectedId: 'read-2' });
    expect(shape(closed).slice(-4)).toEqual(['pin', '[review 2 closed]', '[open 2 closed]', 'read-2']);
    expect(closed.at(-1)).toMatchObject({ child: { position: 8, count: 8 } });
  });

  it('keeps a closed group’s row when the open session is below it', () => {
    const rows = [row('parent'), ...kids, row('deep', {}, 'read-1')];
    expect(shape(list(rows, { closed: ['parent:open'], selectedId: 'deep' })).slice(-2)).toEqual(['[open 2 closed]', 'read-1']);
  });

  it('says on a closed parent what in it asks for a look', () => {
    const parent = (rows: SessionRowData[]) => list(rows, { open: [] }).find((r) => r.kind === 'session');
    expect(parent([row('parent'), ...kids])).toMatchObject({ parent: { open: false, count: 8, summary: '2 need you · 1 working · 2 to review' } });
    expect(parent([row('parent'), ...kids.filter((kid) => kid.id !== 'asks')])).toMatchObject({ parent: { summary: '1 needs you · 1 working · 2 to review' } });
    expect((list([row('parent'), ...kids])[1] as { parent: object }).parent).not.toHaveProperty('summary');
    expect(parent([row('parent'), ...kids.slice(0, 5), row('pinned-failed', { pinned: true, error: true }, 'parent')])).toMatchObject({ parent: { summary: '2 need you · 1 working · 1 to review' } });
    const quiet = Array.from({ length: 6 }, (_, i) => row(`quiet-${i}`, {}, 'parent'));
    expect(parent([row('parent'), ...quiet])).toMatchObject({ parent: { open: false, count: 6 } });
    expect((parent([row('parent'), ...quiet]) as { parent: object }).parent).not.toHaveProperty('summary');
  });

  it('walks them in the same order with ⌃⇥, as they started with the setting off', () => {
    const walk = () => sidebarGroups([row('parent'), ...kids], { now: NOW, archiveAfterDays: 2, runs: [], openParents: new Set(['parent']) }).flatMap((g) => ids(g.rows));
    expect(walk()).toEqual(['parent', ...ids(kids)]);
    provideSubSessionGroups(() => true);
    try {
      expect(walk()).toEqual(['parent', 'failed', 'asks', 'busy', 'pin', 'unread-1', 'unread-2', 'read-1', 'read-2']);
    } finally {
      provideSubSessionGroups(() => false);
    }
  });
});
