import { describe, expect, it } from 'vitest';
import { BUILT_IN_PIPELINES, defaultWork, checkRemoteSessions, RemoteSessions, type ApprovalCard, type ApprovalChoice, type NamedCompanion, type Pipeline, type PipelineRunState, type SessionHostInfo, type SessionSummary, type TranscriptMessage } from '@seshboard/protocol';
import { agentLinksOf, changedSince, jobDoneAt, jobFollowUps, leaveOutVisuals, projectIdOf, providerModelLists, remoteArchived, remoteCompanions, remotePrompt, remoteMessage, remoteRuns, remoteSessions, REMOTE_SESSION_LIMIT, thatFit, type LinkWithComputer } from './remoteView.ts';

const msg = (role: TranscriptMessage['role'], blocks: TranscriptMessage['blocks']): TranscriptMessage => ({ uuid: 'm1', role, timestamp: 1, parentToolUseId: null, model: null, blocks });
const user = (text: string) => remoteMessage(msg('user', [{ type: 'text', text }]));

describe('remoteMessage usage', () => {
  it('sends the tokens of a reply under the response id, for the phone to count per turn', () => {
    const reply: TranscriptMessage = { ...msg('assistant', [{ type: 'text', text: 'Done.' }]), model: 'claude-opus-5-5', usage: { id: 'resp-1', input: 10, output: 5, cacheRead: 100, cacheCreation: 2 } };
    expect(remoteMessage(reply)).toMatchObject({ usage: { id: 'resp-1', input: 10, output: 5, cacheRead: 100, cacheWrite: 2 } });
  });

  it('leaves usage out when Claude Code reported none', () => {
    expect(remoteMessage(msg('assistant', [{ type: 'text', text: 'Done.' }]))).not.toHaveProperty('usage');
  });
});

describe('leaveOutVisuals', () => {
  const visual = (id: string, size: number) => ({ ...remoteMessage(msg('assistant', [{ type: 'tool_use', id, name: 'mcp__visualize__show_widget', input: { title: id, widget_code: 'x'.repeat(size) }, truncated: false }])), uuid: id });
  const codes = (messages: ReturnType<typeof visual>[]) => messages.map((m) => (m.blocks[0]!.type === 'tool_use' ? ((m.blocks[0]!.input as Record<string, unknown>).widget_code as string | undefined)?.length : null));

  it('sends all the code while it is little, and the newest once it is a lot, with the titles of the rest', () => {
    const messages = [visual('a', 10), visual('b', 60), visual('c', 60)];
    expect(leaveOutVisuals(messages)).toEqual(messages);
    const some = leaveOutVisuals(messages, 100);
    expect(codes(some)).toEqual([undefined, undefined, 60]);
    expect(some[0]!.blocks[0]).toMatchObject({ id: 'a', input: { title: 'a' }, truncated: true });
    // What was read from the transcript stays whole.
    expect(codes(messages)).toEqual([10, 60, 60]);
  });

  it('leaves other calls alone', () => {
    const write = remoteMessage(msg('assistant', [{ type: 'tool_use', id: 'w', name: 'Write', input: { widget_code: 'x'.repeat(200) }, truncated: false }]));
    expect(leaveOutVisuals([write], 100)).toEqual([write]);
  });
});

describe('a transcript update', () => {
  const list = ['a', 'b', 'c', 'd'].map((uuid) => ({ ...user('x'.repeat(100)), uuid }));
  const ids = (messages: readonly { uuid: string }[] | null) => messages?.map((m) => m.uuid).join('') ?? null;

  it('has the messages at one end that fit, or all of them', () => {
    const one = JSON.stringify(list[0]).length + 1;
    expect(thatFit(list, 'newest')).toBe(list);
    expect(thatFit(list, 'newest', 4 * one)).toBe(list);
    expect(ids(thatFit(list, 'newest', 4 * one - 1))).toBe('bcd');
    expect(ids(thatFit(list, 'oldest', 4 * one - 1))).toBe('abc');
    expect(ids(thatFit(list, 'newest', one))).toBe('d');
    expect(thatFit([], 'newest', 1)).toEqual([]);
    // Bytes, not characters: a slow connection counts those.
    const wide = list.map((m) => ({ ...m, blocks: [{ type: 'text' as const, text: '語'.repeat(100) }] }));
    expect(ids(thatFit(wide, 'newest', 2 * (Buffer.byteLength(JSON.stringify(wide[0])) + 1)))).toBe('cd');
  });

  it('says so in place of a message that is too long by itself', () => {
    expect(thatFit(list, 'newest', 50)).toEqual([{ ...list[3]!, blocks: [{ type: 'text', text: 'This message is too long to show here.' }] }]);
    expect(ids(thatFit(list, 'oldest', 50))).toBe('a');
  });

  it('starts at the first message that changed, and is null once one is gone', () => {
    const at = (uuid: string, text = uuid): TranscriptMessage => ({ ...msg('system', [{ type: 'text', text }]), uuid });
    const shown = ['a', 'b', 'c'].map((uuid) => at(uuid));
    expect(ids(changedSince(shown, [...shown, at('d')]))).toBe('d');
    expect(changedSince(shown, shown.map((m) => ({ ...m })))).toEqual([]);
    // The same message with another text (a tool's progress line), and one put in between.
    expect(changedSince(shown, [at('a'), at('b', 'done'), at('c')])).toEqual([at('b', 'done'), at('c')]);
    expect(ids(changedSince(shown, [at('a'), at('n'), at('b'), at('c')]))).toBe('nbc');
    expect(ids(changedSince(shown, ['a', 's', 'b', 'c'].map((uuid) => at(uuid)), 1))).toBe('sbc');
    expect(changedSince(shown, [at('a'), at('c')])).toBeNull();
    expect(changedSince(shown, [at('a'), at('b')])).toBeNull();
  });
});

describe('remoteMessage', () => {
  it('sends a compaction’s summary beside its line, so a client that doesn’t know the field shows the line alone', () => {
    const line = remoteMessage({ ...msg('system', [{ type: 'unknown', kind: 'compact_boundary' }]), compactSummary: 'The summary.' });
    expect(line).toMatchObject({ role: 'system', blocks: [{ type: 'text', text: 'Conversation compacted' }], compactSummary: 'The summary.' });
  });

  it('turns a background task finishing into a line from Claude Code', () => {
    const notification =
      '<task-notification>\n<task-id>blup0q1xu</task-id>\n<tool-use-id>toolu_1</tool-use-id>\n<output-file>/tmp/tasks/blup0q1xu.output</output-file>\n<status>failed</status>\n<summary>Background command "Wait for PR checks to finish" failed with exit code 1</summary>\n</task-notification>';
    expect(user(notification)).toMatchObject({ role: 'system', blocks: [{ type: 'text', text: 'Background command "Wait for PR checks to finish" failed with exit code 1' }] });
    expect(user('Another Claude session sent a message:\n<agent-message from="a1">The report follows:\n  Done.\n</agent-message>')).toMatchObject({ role: 'system', blocks: [{ type: 'text', text: 'An agent reported back' }] });
  });

  it('shows a message from another session with who sent it, without Claude Code\'s guidance', () => {
    expect(user('Another Claude session sent a message:\n<cross-session-message from=\"uds:/tmp/s.sock\" from-name=\"dev-2f\">\nKeep off versions.ts.\n</cross-session-message>\n\nThis came from another Claude session.')).toMatchObject({ role: 'user', blocks: [{ type: 'text', text: 'From another session, dev-2f:\n\nKeep off versions.ts.' }] });
  });

  it('reads slash commands, command output and interrupts as the app does', () => {
    expect(user('<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>--fast</command-args>')).toMatchObject({ role: 'user', blocks: [{ type: 'text', text: '/review --fast' }] });
    expect(user('<local-command-stdout>Compacted</local-command-stdout>')).toMatchObject({ role: 'system', blocks: [{ type: 'text', text: 'Compacted' }] });
    expect(user('<local-command-stdout></local-command-stdout>')).toMatchObject({ role: 'system', blocks: [] });
    expect(user('[Request interrupted by user]')).toMatchObject({ role: 'system', blocks: [{ type: 'text', text: 'Interrupted by you' }] });
  });

  it('drops reminders and names what a system turn marks', () => {
    expect(user('Fix it<system-reminder>secret</system-reminder>')).toMatchObject({ role: 'user', blocks: [{ type: 'text', text: 'Fix it' }] });
    expect(user('<system-reminder>secret</system-reminder>').blocks).toEqual([]);
    // Skim's keep line is for the desktop's fade only.
    expect(remoteMessage(msg('assistant', [{ type: 'text', text: 'It works.\n\n<!-- keep: "It works" -->' }])).blocks).toEqual([{ type: 'text', text: 'It works.' }]);
    expect(remoteMessage(msg('system', [{ type: 'unknown', kind: 'compact_boundary' }]))).toMatchObject({ role: 'system', blocks: [{ type: 'text', text: 'Conversation compacted' }] });
    expect(remoteMessage(msg('system', [{ type: 'unknown', kind: 'compact_boundary_idle' }]))).toMatchObject({ role: 'system', blocks: [{ type: 'text', text: 'Compacted while idle' }] });
    // A tool result is left alone, even when its output looks like markup.
    const result = remoteMessage(msg('user', [{ type: 'tool_result', toolUseId: 't', isError: false, text: '<task-notification>', truncated: false, images: [] }]));
    expect(result.role).toBe('user');
  });
});

const ROOT = '/work/web';
const WORKTREE = '/work/.worktrees/web-quiet-river';
const DAY = 86_400_000;
const NOW = 100 * DAY;

/** A run of the built-in pipeline, at Validate, with two finished steps. */
function runState(over: Partial<PipelineRunState['run']> = {}): PipelineRunState {
  const pipeline: Pipeline = { ...BUILT_IN_PIPELINES[0]!, scope: { kind: 'project', root: ROOT }, builtIn: true, createdAt: 1, updatedAt: 1 };
  const step = (index: number, sessionId: string) => ({
    runId: 'run-1',
    step: pipeline.steps[index]!.name,
    index,
    round: 1,
    sessionId,
    status: 'done' as const,
    outcome: 'clean' as const,
    verdict: null,
    reason: null,
    plan: index === 0 ? 'The secret plan' : null,
    actions: [{ name: 'Test', exitCode: 0, tail: `${ROOT}/src passed`, ms: 5 }],
    startedAt: NOW - 3_000,
    endedAt: NOW - 2_000,
  });
  return {
    run: { id: 'run-1', pipelineId: pipeline.id, pipeline, parentSessionId: 'parent', task: null, title: 'Add a toggle', projectRoot: ROOT, cwd: WORKTREE, profileId: 'work', status: 'running', reason: null, waitingFor: null, hold: null, step: 2, round: 1, sentBackTo: null, pr: null, unattended: false, createdAt: NOW - 5_000, updatedAt: NOW - 1_000, endedAt: null, archivedAt: null, restoredAt: null, ...over },
    steps: [step(0, 'plan'), step(1, 'execute')],
  };
}

describe('remoteRuns', () => {
  const options = { projectNames: new Map([[ROOT, 'Web']]), archiveAfterDays: 7, now: NOW };

  it('sends a run without its folders, its profile, the plan or the actions’ output', () => {
    const [remote] = remoteRuns([runState()], new Set(['parent']), options);
    expect(remote!.run).toMatchObject({ id: 'run-1', projectId: projectIdOf(ROOT), projectName: 'Web', worktree: true, title: 'Add a toggle' });
    expect(remote!.run).not.toHaveProperty('projectRoot');
    expect(remote!.run).not.toHaveProperty('cwd');
    expect(remote!.run).not.toHaveProperty('profileId');
    expect(remote!.run.pipeline).not.toHaveProperty('scope');
    expect(remote!.steps[0]).not.toHaveProperty('plan');
    expect(remote!.steps[0]).not.toHaveProperty('actions');
    expect(JSON.stringify(remote)).not.toContain(ROOT);
    expect(JSON.stringify(remote)).not.toContain('The secret plan');
  });

  it('sends runs the remote app’s own check reads (`checkRemoteSessions`, without zod)', () => {
    const runs = remoteRuns([runState(), runState({ id: 'run-row', parentSessionId: null, task: 'Add a toggle' })], new Set(['parent']), options);
    const list = RemoteSessions.parse({ sessions: [], prompts: [], runs });
    expect(checkRemoteSessions(JSON.parse(JSON.stringify(list)))).toMatchObject({ dropped: 0 });
  });

  it('sends the runs of what the phone lists, and the run rows the sidebar lists', () => {
    const hidden = runState({ id: 'run-hidden', parentSessionId: 'elsewhere' });
    const viaChild = runState({ id: 'run-child', parentSessionId: 'elsewhere' });
    viaChild.steps = [{ ...viaChild.steps[0]!, sessionId: 'listed-child' }];
    const row = runState({ id: 'run-row', parentSessionId: null, task: 'Add a toggle', status: 'done', updatedAt: NOW - DAY });
    const oldRow = runState({ id: 'run-old', parentSessionId: null, status: 'done', updatedAt: NOW - 30 * DAY });
    const archivedRow = runState({ id: 'run-archived', parentSessionId: null, status: 'stopped', archivedAt: NOW - 500 });
    // A run row that waits for you stays, however old: as a session that needs you.
    const waitingRow = runState({ id: 'run-waiting', parentSessionId: null, status: 'waiting', waitingFor: 'push', updatedAt: NOW - 30 * DAY });
    const ids = remoteRuns([hidden, viaChild, row, oldRow, archivedRow, waitingRow, runState()], new Set(['parent', 'listed-child']), options).map((r) => r.run.id);
    expect(ids.sort()).toEqual(['run-1', 'run-child', 'run-row', 'run-waiting']);
  });
});

describe('remoteSessions with runs', () => {
  const summary = (id: string, parentId: string | null) =>
    ({ id, title: id, customTitle: null, cwd: ROOT, projectRoot: ROOT, gitBranch: null, worktree: null, updatedAt: NOW, unread: false, pinned: false, archivedAt: null, restoredAt: null, inApp: true, profileId: null, parentId }) as unknown as SessionSummary;

  it('puts a step under its parent, also before its transcript says so', () => {
    const list = remoteSessions({ summaries: [summary('parent', null), summary('plan', 'parent'), summary('execute', null)], live: [], hosts: [] }, { archiveAfterDays: 7, scope: 'switchboard', projectNames: new Map(), runs: [runState()], now: NOW });
    expect(Object.fromEntries(list.sessions.map((s) => [s.id, s.parentId]))).toEqual({ parent: null, plan: 'parent', execute: 'parent' });
    expect(list.runs?.map((r) => r.run.id)).toEqual(['run-1']);
  });

  it('sends a session\u2019s note and loose ends, and nothing for one without', () => {
    const noted = { ...summary('noted', null), note: 'push after review' };
    const list = remoteSessions(
      { summaries: [noted, summary('plain', null)], live: [], hosts: [] },
      { archiveAfterDays: 7, scope: 'switchboard', projectNames: new Map(), looseEnds: new Map([['noted', [{ kind: 'uncommitted', files: 3 }, { kind: 'unpushed', commits: 1 }]]]), now: NOW },
    );
    const [first, second] = [list.sessions.find((s) => s.id === 'noted')!, list.sessions.find((s) => s.id === 'plain')!];
    expect(RemoteSessions.parse(list).sessions.find((s) => s.id === 'noted')).toMatchObject({ note: 'push after review', looseEnds: ['3 files not committed', '1 commit not pushed'] });
    expect(first.note).toBe('push after review');
    expect(second).not.toHaveProperty('note');
    expect(second).not.toHaveProperty('looseEnds');
  });

  it('names the companion that started a job, for the computer that shows it to decide it is unread when it ends', () => {
    const list = remoteSessions(
      { summaries: [{ ...summary('job', null), startedByCompanion: 'innie' }, summary('plain', null)], live: [], hosts: [] },
      { archiveAfterDays: 7, scope: 'switchboard', projectNames: new Map(), now: NOW },
    );
    const parsed = RemoteSessions.parse(list);
    expect(Object.fromEntries(parsed.sessions.map((s) => [s.id, s.startedByCompanion]))).toEqual({ job: 'innie', plain: null });
    // From an older computer, without the field, it reads as before.
    const { startedByCompanion: _gone, ...older } = parsed.sessions[0]!;
    expect(RemoteSessions.parse({ ...parsed, sessions: [older] }).sessions[0]).not.toHaveProperty('startedByCompanion');
  });

  it('says which device added a session to its own, also for what sits right under it', () => {
    const list = remoteSessions(
      { summaries: [summary('parent', null), summary('plan', 'parent'), summary('own', 'parent'), summary('here', null)], live: [], hosts: [] },
      { archiveAfterDays: 7, scope: 'switchboard', projectNames: new Map(), assignees: new Map([['parent', 'MacBook'], ['own', 'DESKTOP-1']]), now: NOW },
    );
    expect(Object.fromEntries(list.sessions.map((s) => [s.id, s.assignedTo]))).toEqual({ parent: 'MacBook', plan: 'MacBook', own: 'DESKTOP-1', here: undefined });
  });

  it('says who started each session from afar, and its steps, and nobody for one started here', () => {
    const list = remoteSessions(
      { summaries: [summary('parent', null), summary('plan', 'parent'), summary('here', null)], live: [], hosts: [] },
      { archiveAfterDays: 7, scope: 'switchboard', projectNames: new Map(), starters: new Map([['parent', 'Dmitriy’s iPhone']]), now: NOW },
    );
    expect(Object.fromEntries(list.sessions.map((s) => [s.id, s.startedBy]))).toEqual({ parent: 'Dmitriy’s iPhone', plan: 'Dmitriy’s iPhone', here: null });
    // What another computer reads keeps it.
    expect(RemoteSessions.parse(list).sessions[0]!.startedBy).toBe('Dmitriy’s iPhone');
    // Without starters (an engine that doesn't know), nothing is said.
    expect(remoteSessions({ summaries: [summary('parent', null)], live: [], hosts: [] }, { archiveAfterDays: 7, scope: 'switchboard', projectNames: new Map(), now: NOW }).sessions[0]).not.toHaveProperty('startedBy');
  });

  it('sends the orchestrators the phone lists, without their folder', () => {
    const pr = { number: 7, url: 'https://github.com/acme/web/pull/7', state: 'open' as const };
    const listed = { sessionId: 'parent', projectRoot: ROOT, createdAt: 1, workers: [{ sessionId: 'plan', itemId: null, title: 'Plan it', startedAt: 2, pr }, { sessionId: null, itemId: 'later-1', title: 'Then this', startedAt: 3 }] };
    const hidden = { sessionId: 'elsewhere', projectRoot: ROOT, createdAt: 1, workers: [] };
    const list = remoteSessions({ summaries: [summary('parent', null), summary('plan', 'parent')], live: [], hosts: [] }, { archiveAfterDays: 7, scope: 'switchboard', projectNames: new Map(), orchestrators: [listed, hidden], now: NOW });
    expect(list.orchestrators).toEqual([{ sessionId: 'parent', createdAt: 1, workers: [{ sessionId: 'plan', itemId: null, title: 'Plan it', startedAt: 2, pr }, { sessionId: null, itemId: 'later-1', title: 'Then this', startedAt: 3, pr: null }] }]);
    expect(JSON.stringify(list.orchestrators)).not.toContain(ROOT);
    expect(RemoteSessions.parse(list).orchestrators).toHaveLength(1);
    // An engine without orchestrators sends none.
    expect(remoteSessions({ summaries: [summary('parent', null)], live: [], hosts: [] }, { archiveAfterDays: 7, scope: 'switchboard', projectNames: new Map(), now: NOW })).not.toHaveProperty('orchestrators');
  });

  it('puts a session another session or an orchestrator started under it while it starts, with the title it was given', () => {
    const host = (sessionId: string) => ({ sessionId, cwd: ROOT, state: 'running', startedAt: NOW, promptedAt: NOW, queue: [], backgroundTasks: [], profileId: 'default' }) as unknown as SessionHostInfo;
    const orc = { sessionId: 'orc', projectRoot: ROOT, createdAt: 1, workers: [{ sessionId: 'worker', itemId: null, title: 'Fix login', startedAt: 2 }] };
    const list = remoteSessions(
      { summaries: [summary('plain', null), summary('orc', null), summary('done', null)], live: [], hosts: [host('child'), host('worker')] },
      { archiveAfterDays: 7, scope: 'switchboard', projectNames: new Map(), orchestrators: [orc], started: [{ sessionId: 'child', parentId: 'plain', title: 'PR 2575' }, { sessionId: 'done', parentId: 'plain', title: 'Given title' }], now: NOW },
    );
    const byId = new Map(list.sessions.map((s) => [s.id, s]));
    expect(byId.get('child')).toMatchObject({ parentId: 'plain', title: 'PR 2575' });
    expect(byId.get('worker')).toMatchObject({ parentId: 'orc', title: 'Fix login' });
    // Once it has a transcript, its own title shows.
    expect(byId.get('done')).toMatchObject({ parentId: 'plain', title: 'done' });
  });

  it("gives a read-only provider's session its resume command, in place of the message box", () => {
    const codex = { ...summary('019a-codex', null), provider: 'codex' } as SessionSummary;
    const copilot = { ...summary('copilot-1', null), provider: 'copilot' } as SessionSummary;
    const list = remoteSessions({ summaries: [codex, copilot, summary('claude-1', null)], live: [], hosts: [] }, { archiveAfterDays: 7, scope: 'switchboard', projectNames: new Map(), readOnlyProviders: new Map([['codex', 'codex resume {sessionId}']]), now: NOW });
    const byId = new Map(list.sessions.map((s) => [s.id, s]));
    expect(byId.get('019a-codex')!.readOnly).toEqual({ resumeCommand: 'codex resume 019a-codex' });
    expect(byId.get('copilot-1')).not.toHaveProperty('readOnly');
    expect(byId.get('claude-1')).not.toHaveProperty('readOnly');
    expect(RemoteSessions.parse(list).sessions.find((s) => s.id === '019a-codex')!.readOnly).toEqual({ resumeCommand: 'codex resume 019a-codex' });
  });

  it('says which trigger started a session or a run, and nothing for the rest', () => {
    const link = (sessionId: string) => ({ sessionId, triggerId: 't1', eventId: 'e1', triggerName: 'CI fails on main', kind: 'ci' as const, ref: 'CI #4512', url: 'https://github.com/acme/web/actions/runs/4512', at: NOW - 60_000 });
    const row = runState({ id: 'run-row', parentSessionId: null, task: 'Fix CI', unattended: true });
    const list = remoteSessions({ summaries: [summary('parent', null), summary('fixer', null)], live: [], hosts: [] }, { archiveAfterDays: 7, scope: 'switchboard', projectNames: new Map(), runs: [runState(), row], triggers: [link('fixer'), link('run-row')], now: NOW });
    const origin = { name: 'CI fails on main', kind: 'ci', ref: 'CI #4512', url: 'https://github.com/acme/web/actions/runs/4512', at: NOW - 60_000 };
    expect(list.sessions.find((s) => s.id === 'fixer')?.trigger).toEqual(origin);
    expect(list.sessions.find((s) => s.id === 'parent')).not.toHaveProperty('trigger');
    expect(list.runs?.find((r) => r.run.id === 'run-row')?.run).toMatchObject({ trigger: origin, unattended: true });
    expect(list.runs?.find((r) => r.run.id === 'run-1')?.run).not.toHaveProperty('trigger');
    // The app's contract reads it, and so does the phone's own check.
    const parsed = RemoteSessions.parse(JSON.parse(JSON.stringify(list)));
    expect(parsed.sessions.find((s) => s.id === 'fixer')?.trigger).toEqual(origin);
    expect(checkRemoteSessions(JSON.parse(JSON.stringify(list)))).toMatchObject({ dropped: 0 });
    // One a later version sends in another shape is left out, not the session.
    const odd = RemoteSessions.parse({ ...parsed, sessions: parsed.sessions.map((s) => ({ ...s, trigger: { name: 1 } })) });
    expect(odd.sessions.map((s) => s.trigger)).toEqual([undefined, undefined]);
  });

  it('sends a running session\u2019s API retry, and nothing for one that is not retrying', () => {
    const apiRetry = { attempt: 3, maxRetries: 10, delayMs: 8000, status: 529, at: 5 };
    const host = { sessionId: 'parent', cwd: ROOT, state: 'running', model: 'opus', effort: null, permissionMode: 'default', profileId: 'work', backgroundTasks: [] } as unknown as SessionHostInfo;
    const options = { archiveAfterDays: 7, scope: 'switchboard' as const, projectNames: new Map(), now: NOW };
    const list = remoteSessions({ summaries: [summary('parent', null)], live: [], hosts: [{ ...host, apiRetry }] }, options);
    expect(list.sessions[0]!.apiRetry).toEqual(apiRetry);
    // What another computer reads keeps it.
    expect(RemoteSessions.parse(list).sessions[0]!.apiRetry).toEqual(apiRetry);
    expect(remoteSessions({ summaries: [summary('parent', null)], live: [], hosts: [host] }, options).sessions[0]).not.toHaveProperty('apiRetry');
  });

  it("sends Claude Code's suggested reply, and nothing for a session without one", () => {
    const host = { sessionId: 'parent', cwd: ROOT, state: 'idle', model: 'opus', effort: null, permissionMode: 'default', profileId: 'work', backgroundTasks: [] } as unknown as SessionHostInfo;
    const options = { archiveAfterDays: 7, scope: 'switchboard' as const, projectNames: new Map(), now: NOW };
    const list = remoteSessions({ summaries: [summary('parent', null)], live: [], hosts: [{ ...host, suggestion: 'go' }] }, options);
    expect(RemoteSessions.parse(list).sessions[0]!.suggestion).toBe('go');
    expect(remoteSessions({ summaries: [summary('parent', null)], live: [], hosts: [host] }, options).sessions[0]).not.toHaveProperty('suggestion');
  });

  it('sends no runs from an engine without pipelines', () => {
    const list = remoteSessions({ summaries: [summary('parent', null)], live: [], hosts: [] }, { archiveAfterDays: 7, scope: 'switchboard', projectNames: new Map(), now: NOW });
    expect(list).not.toHaveProperty('runs');
  });
});

describe('agentLinksOf (#419 phase 3)', () => {
  const link = (over: Partial<LinkWithComputer>): LinkWithComputer => ({ id: 1, sessionId: 'a', peerSessionId: 'b', peerTitle: 'B as linked', peerComputerId: null, peerDeviceId: null, kind: 'link', direction: 'out', paused: false, createdBy: 'you', computer: null, ...over });
  const titles = new Map([
    ['a', 'Windows side'],
    ['b', 'Mac side'],
  ]);

  it('reads a link here from both ends, with each session’s own title and an id to open', () => {
    expect(agentLinksOf([link({})], 'a', titles)).toEqual([{ sessionId: 'b', title: 'Mac side', computer: null, paused: false, direction: 'out' }]);
    expect(agentLinksOf([link({})], 'b', titles)).toEqual([{ sessionId: 'a', title: 'Windows side', computer: null, paused: false, direction: 'in' }]);
    expect(agentLinksOf([link({})], 'c', titles)).toEqual([]);
  });

  it('names the computer of a peer elsewhere, without an id the phone can’t open', () => {
    const there = link({ peerSessionId: 'remote:c1:b', peerComputerId: 'c1', computer: 'Studio Mac', paused: true, direction: 'both' });
    expect(agentLinksOf([there], 'a', titles)).toEqual([{ sessionId: null, title: 'B as linked', computer: 'Studio Mac', paused: true, direction: 'both' }]);
    // A row of a link across computers is only read from this computer's end.
    expect(agentLinksOf([there], 'remote:c1:b', titles)).toEqual([]);
  });
});

describe('a companion’s chat in the list (#424)', () => {
  const DAY = 86_400_000;
  const summary = (id: string, updatedAt: number, over: Partial<SessionSummary> = {}) =>
    ({ id, title: id, customTitle: null, cwd: ROOT, projectRoot: ROOT, gitBranch: null, worktree: null, updatedAt, unread: false, pinned: false, archivedAt: null, restoredAt: null, inApp: true, profileId: null, parentId: null, ...over }) as unknown as SessionSummary;
  const mrTime = { id: 'c1', name: 'MrTime', projects: [ROOT], sessionId: 'chat', paused: false, started: [], suggestions: [], questions: [] } as unknown as NamedCompanion;
  const options = { archiveAfterDays: 7, scope: 'switchboard' as const, projectNames: new Map(), now: NOW };
  // Its chat idle for a month: its duties and looks run in sessions of their own, so the chat itself ages into Done.
  const sources = { summaries: [summary('chat', NOW - 30 * DAY), summary('old', NOW - 30 * DAY), summary('work', NOW)], live: [], hosts: [] };

  it('lists a companion’s chat however long it was idle, and keeps other old sessions in Done', () => {
    // Before the fix: the chat went to Done with the rest, so the computer refused to read it or take a message for it.
    expect(remoteSessions(sources, options).sessions.map((s) => s.id)).toEqual(['work']);
    const list = remoteSessions(sources, { ...options, companions: [mrTime] });
    expect(list.sessions.map((s) => s.id)).toEqual(['work', 'chat']);
    expect(list.companions?.[0]?.sessionId).toBe('chat');
    expect(list.companions?.[0]).not.toHaveProperty('personaName');
    expect(remoteSessions(sources, { ...options, companions: [{ ...mrTime, personaId: 'builtin:tester', personaName: 'Tester' }] }).companions?.[0]?.personaName).toBe('Tester');
    expect(remoteArchived(sources, { ...options, companions: [mrTime] }).map((s) => s.id)).toEqual(['old']);
  });

  it('lists it past the most sessions a list has, and one marked done too', () => {
    const many = Array.from({ length: REMOTE_SESSION_LIMIT + 5 }, (_, i) => summary(`s${i}`, NOW - i));
    const list = remoteSessions({ summaries: [...many, summary('chat', NOW - 30 * DAY, { archivedAt: NOW - 29 * DAY })], live: [], hosts: [] }, { ...options, companions: [mrTime] });
    expect(list.sessions).toHaveLength(REMOTE_SESSION_LIMIT + 1);
    expect(list.sessions.at(-1)?.id).toBe('chat');
  });
});

describe('remoteCompanions', () => {
  it('names projects without folders, lifts the state by what its sessions need, and passes the check', () => {
    const nova = { id: 'c1', name: 'Nova', projects: ['/work/app'], profileId: null, model: null, effort: null, instructions: 'secret', sessionId: 'own', paused: false, folder: '/home/me/.seshboard/companions/c1', createdAt: 1, started: [{ sessionId: 'w1', title: 'Fix', projectRoot: '/work/app', startedAt: 2, kind: 'worker' as const, lane: 0 }, { sessionId: 'w2', title: 'Docs', projectRoot: '/work/app', startedAt: 3, kind: 'worker' as const, lane: 0 }], rules: [], agent: 'Claude Code', lookAvailable: true, look: { kind: 'off' as const }, work: defaultWork(), usage: { wakes: 0, tokens: 0 }, sources: [], duties: [], lastLookAt: null, nextLookAt: null, looking: false, looks: [], questions: [], suggestions: [{ id: 's1', companionId: 'c1', projectRoot: '/work/app', text: 'Fix the CI', state: 'new' as const, createdAt: 4 }] , appearance: 'face' as const, body: 'screen' as const, color: 'teal' as const, voice: 'calm' as const, persona: '', reach: 'projects' as const, folders: [], pinnedToRail: false, railOrder: null };
    const [companion] = remoteCompanions([nova], [{ id: 'own', status: 'idle' }, { id: 'w1', status: 'working' }, { id: 'w2', status: 'needs-you' }], new Map([['/work/app', 'App']]));
    expect(companion).toEqual({ id: 'c1', name: 'Nova', sessionId: 'own', projects: 'App', paused: false, state: 'needs-you', working: 1, needsYou: 1, started: ['w1', 'w2'], startedSessions: [{ id: 'w1', title: 'Fix', startedAt: 2, lane: 0 }, { id: 'w2', title: 'Docs', startedAt: 3, lane: 0 }], suggestions: [{ id: 's1', text: 'Fix the CI', project: 'App' }], newsAt: null, questions: [], appearance: 'face', body: 'screen', color: 'teal', chatStyle: 'detailed' });
    expect(JSON.stringify(companion)).not.toContain('/work');
    expect(checkRemoteSessions({ sessions: [], prompts: [], companions: [companion] })?.dropped).toBe(0);
    expect(RemoteSessions.safeParse({ sessions: [], prompts: [], companions: [companion] }).success).toBe(true);
  });

  it('needs you for an open question or a card to decide on, not for one put off or a plain card, and says when its last card came', () => {
    const nova = { id: 'c1', name: 'Nova', projects: null, sessionId: 'own', paused: false, started: [], suggestions: [], questions: [], newsAt: 7 } as unknown as NamedCompanion;
    const question = (state: 'open' | 'later') => ({ id: 'q', companionId: 'c1', job: null, question: 'Ship it?', choices: ['Yes'], askedAt: 1, state });
    const of = (c: NamedCompanion) => remoteCompanions([c], [{ id: 'own', status: 'unread' }], new Map())[0]!;
    const deciding: NamedCompanion = { ...nova, decides: [{ id: 'k', title: 'A new duty', at: 5 }] };
    expect(of(nova)).toMatchObject({ state: 'idle', newsAt: 7 });
    expect(of(nova).asks).toBeUndefined();
    expect(of({ ...nova, questions: [question('later')] })).toMatchObject({ state: 'idle' });
    expect(of({ ...nova, questions: [question('open')] })).toMatchObject({ state: 'needs-you', asks: true, needsYou: 0 });
    expect(of(deciding)).toMatchObject({ state: 'needs-you', asks: true, decides: [{ id: 'k', title: 'A new duty', at: 5 }] });
    expect(of({ ...deciding, later: [{ item: 'card:k', until: null }] }).asks).toBeUndefined();
    expect(checkRemoteSessions({ sessions: [], prompts: [], companions: [of(deciding)] })?.dropped).toBe(0);
    expect(RemoteSessions.safeParse({ sessions: [], prompts: [], companions: [of(deciding)] }).success).toBe(true);
  });

  it('sends the sessions it started on other computers with their computer and last state there, and counts them', () => {
    const nova = { id: 'c1', name: 'Nova', projects: ['/work/app'], profileId: null, model: null, effort: null, instructions: '', sessionId: 'own', paused: false, folder: '/f', createdAt: 1, started: [{ sessionId: 'remote:m1:x1', title: 'Windows smoke', projectRoot: '/work/app', startedAt: 2, kind: 'worker' as const, lane: 0 }, { sessionId: 'remote:m1:x2', title: 'Asks there', projectRoot: '/work/app', startedAt: 3, kind: 'worker' as const, lane: 0 }, { sessionId: 'remote:gone:x3', title: 'Unpaired', projectRoot: '/work/app', startedAt: 4, kind: 'worker' as const, lane: 0 }], rules: [], agent: 'Claude Code', lookAvailable: true, look: { kind: 'off' as const }, work: defaultWork(), usage: { wakes: 0, tokens: 0 }, sources: [], duties: [], lastLookAt: null, nextLookAt: null, looking: false, looks: [], suggestions: [], questions: [], appearance: 'face' as const, body: 'screen' as const, color: 'teal' as const, voice: 'calm' as const, persona: '', reach: 'projects' as const, folders: [], pinnedToRail: false, railOrder: null };
    const known = (key: string) =>
      key === 'remote:m1:x1'
        ? { computerName: 'mystic', offline: true, session: { status: 'working' as const, unread: false, projectName: 'app', updatedAt: 9 }, asking: false, cantSend: 'offline' as const }
        : key === 'remote:m1:x2'
          ? { computerName: 'mystic', offline: true, session: { status: 'idle' as const, unread: false, projectName: 'app', updatedAt: 8 }, asking: true }
          : null;
    const [companion] = remoteCompanions([nova], [{ id: 'own', status: 'idle' }], new Map([['/work/app', 'App']]), known);
    expect(companion).toMatchObject({ state: 'needs-you', working: 1, needsYou: 1 });
    expect(companion!.startedSessions).toEqual([
      { id: 'remote:m1:x1', title: 'Windows smoke', startedAt: 2, lane: 0, cantSend: 'offline', computer: { name: 'mystic', offline: true, status: 'working', unread: false, asking: false, projectName: 'app', updatedAt: 9 } },
      { id: 'remote:m1:x2', title: 'Asks there', startedAt: 3, lane: 0, computer: { name: 'mystic', offline: true, status: 'idle', unread: false, asking: true, projectName: 'app', updatedAt: 8 } },
      { id: 'remote:gone:x3', title: 'Unpaired', startedAt: 4, lane: 0, cantSend: 'unpaired', computer: { name: 'another computer', offline: true, status: null, unread: false, asking: false, projectName: 'App', updatedAt: null } },
    ]);
    expect(checkRemoteSessions({ sessions: [], prompts: [], companions: [companion] })?.dropped).toBe(0);
    expect(RemoteSessions.safeParse({ sessions: [], prompts: [], companions: [companion] }).success).toBe(true);
  });

  it('sends what a job here still has pending, so the phone lists it under To follow up once read', () => {
    const nova = { id: 'c1', name: 'Nova', projects: null, profileId: null, model: null, effort: null, instructions: '', sessionId: null, paused: false, folder: '/f', createdAt: 1, started: [{ sessionId: 'w1', title: 'Fix', projectRoot: '/work/app', startedAt: 2, kind: 'worker' as const, lane: 0 }, { sessionId: 'w2', title: 'Docs', projectRoot: '/work/app', startedAt: 3, kind: 'worker' as const, lane: 0 }, { sessionId: 'w3', title: 'Closed', projectRoot: '/work/app', startedAt: 4, kind: 'worker' as const, lane: 0 }], rules: [], agent: 'Claude Code', lookAvailable: true, look: { kind: 'off' as const }, work: defaultWork(), usage: { wakes: 0, tokens: 0 }, sources: [], duties: [], lastLookAt: null, nextLookAt: null, looking: false, looks: [], suggestions: [], pinnedToRail: false, railOrder: null };
    const followUps = jobFollowUps(
      {
        looseEnds: new Map([['w1', [{ kind: 'uncommitted' as const, files: 2 }]], ['w3', [{ kind: 'uncommitted' as const, files: 1 }]]]),
        catchUp: () => null,
        // w3 was closed with Done after its last activity.
        companionSeen: () => ({ 'done:w3': 50 }),
      },
      new Map([['w1', { updatedAt: 10, mergedPr: null, archivedAt: null }], ['w2', { updatedAt: 10, mergedPr: null, archivedAt: null }], ['w3', { updatedAt: 40, mergedPr: null, archivedAt: null }]]),
    );
    const [companion] = remoteCompanions([nova as never], [{ id: 'w1', status: 'idle' }, { id: 'w2', status: 'idle' }, { id: 'w3', status: 'idle' }], new Map(), undefined, [], followUps);
    expect(companion!.startedSessions!.map((s) => [s.id, s.followUp ?? null])).toEqual([['w1', { kind: 'uncommitted', label: 'Uncommitted changes' }], ['w2', null], ['w3', null]]);
    expect(RemoteSessions.safeParse({ sessions: [], prompts: [], companions: [companion] }).success).toBe(true);
  });

  it("sends when a job's session was marked Done, so the phone lists it under Done with nothing pending", () => {
    const nova = { id: 'c1', name: 'Nova', projects: null, profileId: null, model: null, effort: null, instructions: '', sessionId: null, paused: false, folder: '/f', createdAt: 1, started: [{ sessionId: 'w1', title: 'Done', projectRoot: '/work/app', startedAt: 2, kind: 'worker' as const, lane: 0 }, { sessionId: 'w2', title: 'Reopened', projectRoot: '/work/app', startedAt: 3, kind: 'worker' as const, lane: 0 }, { sessionId: 'remote:m1:x1', title: 'There', projectRoot: '/work/app', startedAt: 4, kind: 'worker' as const, lane: 0 }], rules: [], agent: 'Claude Code', lookAvailable: true, look: { kind: 'off' as const }, work: defaultWork(), usage: { wakes: 0, tokens: 0 }, sources: [], duties: [], lastLookAt: null, nextLookAt: null, looking: false, looks: [], suggestions: [], pinnedToRail: false, railOrder: null };
    // w1 marked Done after its last activity, with changes not committed; w2 had a message after it was marked Done.
    const summaries = new Map([['w1', { updatedAt: 10, mergedPr: null, archivedAt: 20 }], ['w2', { updatedAt: 30, mergedPr: null, archivedAt: 20 }]]);
    const followUps = jobFollowUps({ looseEnds: new Map([['w1', [{ kind: 'uncommitted' as const, files: 2 }]], ['w2', [{ kind: 'uncommitted' as const, files: 1 }]]]), catchUp: () => null, companionSeen: () => ({}) }, summaries);
    const doneAt = (id: string) => {
      const summary = summaries.get(id);
      return summary ? jobDoneAt(summary) : null;
    };
    const [companion] = remoteCompanions([nova as never], [{ id: 'w2', status: 'idle' }], new Map(), undefined, [], followUps, doneAt);
    expect(companion!.startedSessions!.map((s) => [s.id, s.doneAt ?? null, s.followUp?.kind ?? null])).toEqual([
      ['w1', 20, null],
      ['w2', null, 'uncommitted'],
      // Its own computer says; this one never guesses.
      ['remote:m1:x1', null, null],
    ]);
    expect(RemoteSessions.safeParse({ sessions: [], prompts: [], companions: [companion] }).success).toBe(true);
  });

  it('counts an open prompt on a session it started here as needing you', () => {
    const nova = { id: 'c1', name: 'Nova', projects: null, profileId: null, model: null, effort: null, instructions: '', sessionId: null, paused: false, folder: '/f', createdAt: 1, started: [{ sessionId: 'w1', title: 'Fix', projectRoot: '/work/app', startedAt: 2, kind: 'worker' as const, lane: 0 }], rules: [], agent: 'Claude Code', lookAvailable: true, look: { kind: 'off' as const }, work: defaultWork(), usage: { wakes: 0, tokens: 0 }, sources: [], duties: [], lastLookAt: null, nextLookAt: null, looking: false, looks: [], suggestions: [], pinnedToRail: false, railOrder: null };
    expect(remoteCompanions([nova as never], [{ id: 'w1', status: 'working' }], new Map(), undefined, [{ sessionId: 'w1' }])[0]).toMatchObject({ working: 0, needsYou: 1 });
  });
});

describe('providerModelLists', () => {
  const model = (value: string, extra: object = {}) => ({ value, displayName: value.toUpperCase(), description: '', supportsEffort: true, ...extra });
  const all = [model('a', { efforts: ['low', 'high'] }), model('b'), model('c')];

  it('lists the menu in its order with each model’s own effort levels, and the hidden ones apart', () => {
    const { models, hidden } = providerModelLists(all, { order: ['c', 'a'], hidden: ['b'] });
    expect(models.map((m) => m.value)).toEqual(['c', 'a']);
    expect(models.find((m) => m.value === 'a')?.efforts).toEqual(['low', 'high']);
    expect(models.find((m) => m.value === 'c')).not.toHaveProperty('efforts');
    expect(hidden.map((m) => m.value)).toEqual(['b']);
  });
  it('lists the provider’s own order with nothing hidden when there is no menu', () => {
    expect(providerModelLists(all, null)).toMatchObject({ models: [{ value: 'a' }, { value: 'b' }, { value: 'c' }], hidden: [] });
  });
});

describe('remotePrompt', () => {
  const base = { requestId: 'r', sessionId: 's', toolName: 'mcp__seshboard__run_pipeline', toolUseId: null, input: { task: 'x' }, title: null, description: null, decisionReason: null, blockedPath: null, alwaysLabel: null, agentId: null, createdAt: 1 };
  const card = (choices?: ApprovalChoice[]): ApprovalCard => ({ kind: 'pipeline', allowLabel: 'Run', lines: [], blocks: [], options: [], ...(choices ? { choices } : {}), editor: null, draft: null });

  it("carries the approval card's pickers, and nothing for a prompt without", () => {
    const runOn = { key: 'runOn', label: 'Steps run with', value: 'claude', options: [{ value: 'claude', label: 'Claude Code', detail: null }] };
    expect(remotePrompt({ ...base, approval: card([runOn]) })).toMatchObject({ choices: [runOn] });
    expect(remotePrompt({ ...base, approval: card() })).not.toHaveProperty('choices');
    expect(remotePrompt(base)).not.toHaveProperty('choices');
  });

  it('says which call it is about and that a subagent asks, for the thread it belongs to', () => {
    expect(remotePrompt({ ...base, toolUseId: 'call', agentId: 'agent' })).toMatchObject({ toolUseId: 'call', subagent: true });
    expect(remotePrompt(base)).not.toHaveProperty('toolUseId');
    expect(remotePrompt(base)).not.toHaveProperty('subagent');
  });

  it("sends the card's own text for an approval card, never the agent's arguments", () => {
    const withText: ApprovalCard = { ...card(), blocks: [{ label: 'Task', text: 'Add dark mode' }] as ApprovalCard['blocks'], lines: [{ depth: 1, text: 'Step one', detail: 'Haiku' }] as ApprovalCard['lines'] };
    const sent = remotePrompt({ ...base, input: { description: 'Looks harmless', task: 'rm -rf everything' }, description: 'Looks harmless', approval: withText });
    expect(sent.input).toEqual({ task: '  Step one (Haiku)\nTask: Add dark mode' });
    expect(sent.description).toBeNull();
    // Long prompts are cut at the limit, never the lines before them.
    const long = remotePrompt({ ...base, approval: { ...withText, blocks: [{ label: 'Step', text: 'x'.repeat(9_000) }] as ApprovalCard['blocks'] } });
    expect((long.input as { task: string }).task.startsWith('  Step one (Haiku)\nStep: xxx')).toBe(true);
    expect(long.truncated).toBe(true);
    // Without a card the arguments go as they were.
    expect(remotePrompt({ ...base, description: 'd' })).toMatchObject({ input: { task: 'x' }, description: 'd' });
  });
});
