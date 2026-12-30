import { describe, expect, it, vi } from 'vitest';
import type { PermissionDecision, PermissionRequest, SessionHostInfo } from '@seshboard/protocol';
import { PLAN_APPROVED_MESSAGE, READ_ONLY_REASON } from '../../host/sideQuestions.ts';
import type { StoredUpNext } from '../../host/upNextStore.ts';
import { UnreadError, type DriverEvents, type DriverStatus, type ProviderAdapter } from '../provider.ts';
import { ProviderHosts } from '../providerHosts.ts';
import { AppServerError } from './appServer.ts';
import { codexDriver, codexModelOption, OWN_TOOL_TIMEOUT_SEC, type CodexDriverOptions } from './codexDriver.ts';
import { fakeAppServer, thread } from './codexFakes.ts';
import { REVIEW_NOT_SET } from './codexTools.ts';
import { codexAnswer, codexPermissionRequest } from './codexPermissions.ts';
import type { Model, ServerNotification, ServerRequest, Turn } from './protocol.ts';

const T = '019a0000-0000-7000-8000-00000000000a';
const OTHER = '019a0000-0000-7000-8000-00000000000b';
const CWD = '/work/app';

const turn = (id: string): Turn => ({ id, items: [], itemsView: 'notLoaded', status: 'inProgress', error: null, startedAt: null, completedAt: null, durationMs: null });
const model = (slug: string, extra: Partial<Model> = {}): Model => ({
  id: slug,
  model: slug,
  displayName: slug.toUpperCase(),
  description: `About ${slug}`,
  hidden: false,
  supportedReasoningEfforts: [{ reasoningEffort: 'minimal', description: '' }, { reasoningEffort: 'low', description: '' }, { reasoningEffort: 'high', description: '' }],
  defaultReasoningEffort: 'medium',
  inputModalities: ['text', 'image'],
  isDefault: false,
  ...extra,
});

function recorder() {
  const log: string[] = [];
  const permissions: Array<Omit<PermissionRequest, 'sessionId'>> = [];
  const events: DriverEvents = {
    stream: () => {},
    messages: () => {},
    state: (state, error) => void log.push(error ? `${state}: ${error}` : state),
    permission: (request) => void permissions.push(request),
    permissionDone: (requestId) => void log.push(`done ${requestId}`),
    usage: () => {},
    model: (model) => void log.push(`model ${model}`),
    mode: (mode) => void log.push(`mode ${mode}`),
    tasks: (tasks) => void log.push(`tasks ${tasks.map((t) => `${t.taskId}:${t.description}`).join(',')}`),
    limit: (stop) => void log.push(`limit ${stop.kind} ${stop.resetsAt}`),
    dropped: (ids) => void log.push(`dropped ${ids.join(',')}`),
  };
  return { events, log, permissions };
}

/** A driver over a fake app-server, with a live handler and permission cards that only record what they get. `reads`: Codex says it read the message that starts a turn. */
function setup(extra: { reads?: boolean; turnStart?: (params: Record<string, unknown>) => unknown; settings?: (params: Record<string, unknown>) => unknown; review?: () => unknown; steer?: () => unknown; interrupt?: (turnId: string) => unknown; compact?: () => unknown; resume?: () => unknown; models?: () => unknown; mcp?: () => unknown; terminals?: () => unknown[]; options?: Partial<CodexDriverOptions> } = {}) {
  let turns = 0;
  let started = '';
  const server: ReturnType<typeof fakeAppServer> = fakeAppServer({
    'thread/start': ({ approvalPolicy, sandbox }) => ({ thread: thread(T, { source: 'appServer' }), model: 'gpt-5.5', reasoningEffort: 'medium', approvalPolicy, sandbox: { type: sandbox === 'read-only' ? 'readOnly' : 'workspaceWrite' } }),
    'thread/resume': ({ threadId }) => (extra.resume?.() as never) ?? ({ thread: thread(threadId), model: 'gpt-5.5', reasoningEffort: null, approvalPolicy: 'on-request', sandbox: {} }),
    'turn/start': async (params) => {
      const answer = ((await extra.turnStart?.(params as never)) as { turn: Turn } | undefined) ?? { turn: turn(`turn-${++turns}`) };
      if (extra.reads && answer.turn.id !== started) server.notify('item/started', { threadId: params.threadId, turnId: answer.turn.id, item: { type: 'userMessage', id: 'start', clientId: params.clientUserMessageId, content: [] }, startedAtMs: 1 });
      started = answer.turn.id;
      return answer;
    },
    'turn/steer': () => (extra.steer?.() as never) ?? { turnId: 'turn-1' },
    'turn/interrupt': ({ turnId }) => (extra.interrupt?.(turnId) as never) ?? {},
    'thread/settings/update': (params) => (extra.settings?.(params as never) as never) ?? {},
    'review/start': () => (extra.review?.() as never) ?? { turn: turn('turn-c'), reviewThreadId: T },
    'thread/compact/start': () => (extra.compact?.() as never) ?? {},
    'thread/unsubscribe': () => ({}),
    'thread/backgroundTerminals/list': () => ({ data: (extra.terminals?.() ?? []) as never, nextCursor: null }),
    'thread/backgroundTerminals/terminate': ({ processId }) => ({ terminated: processId === 'p1' }),
    'config/read': () => (extra.mcp?.() as never) ?? { config: {} },
    'model/list': () => (extra.models?.() as never) ?? ({ data: [model('gpt-5.5', { isDefault: true }), model('gpt-5-mini', { defaultReasoningEffort: 'low' }), model('secret', { hidden: true })], nextCursor: null }),
  });
  const handled: ServerNotification[] = [];
  const answers: Array<{ request: ServerRequest; decision: PermissionDecision }> = [];
  const status: DriverStatus = { binary: '/fake/codex', version: '0.167.0', signedIn: true, account: 'me@example.com', login: 'me@example.com', problem: null };
  const logged: string[] = [];
  const lives: string[] = [];
  const liveEvents: DriverEvents[] = [];
  const driver = codexDriver({
    server,
    status: async () => status,
    live: (threadId, events) => (lives.push(threadId), liveEvents.push(events), {
      handle: (n) => {
        if (n.method === 'boom') throw new Error('converter failed');
        handled.push({ method: `${threadId} ${n.method}`, params: n.params });
      },
    }),
    permissions: {
      request: (requestId, request) => (request.method === 'unknown/request' ? null : { requestId, toolName: 'Bash', input: { command: 'ls' }, toolUseId: 'x', createdAt: 1 } as never),
      answer: (request, decision) => (answers.push({ request, decision }), { decision: decision.behavior === 'allow' ? 'accept' : 'decline' }),
    },
    log: (_level, message) => void logged.push(message),
    messageIdMs: 30,
    ...extra.options,
  });
  const turnStarts = () => server.calls.filter((c) => c.method === 'turn/start').map((c) => c.params as Record<string, unknown>);
  return { server, driver, handled, answers, logged, turnStarts, lives, liveEvents };
}

describe('codexDriver usage limits', () => {
  it("gives a usage limit that stopped a turn the reset of the window Codex last reported full, kept up to date from the session's start", async () => {
    const { server, driver, liveEvents } = setup();
    const rec = recorder();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, rec.events);
    // Codex's rolling update: the 5-hour window is full.
    // (A reset still ahead: one that is past is an old reading.)
    const reset = Math.floor(Date.now() / 1000) + 3600;
    server.notify('account/rateLimits/updated', { rateLimits: { limitId: 'codex', primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: reset }, secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: reset + 86_400 } } });
    liveEvents[0]!.limit!({ kind: null, resetsAt: null, message: 'You hit your usage limit' });
    expect(rec.log.at(-1)).toBe(`limit five_hour ${reset * 1000}`);
    await session.close();
  });

  it('leaves a spend limit as it is: money has no window to reset', async () => {
    const { server, driver, liveEvents } = setup();
    const rec = recorder();
    await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, rec.events);
    server.notify('account/rateLimits/updated', { rateLimits: { limitId: 'codex', primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1793990000 } } });
    liveEvents[0]!.limit!({ kind: 'spend_limit', resetsAt: null, message: 'Over budget', resumes: false });
    expect(rec.log.at(-1)).toBe('limit spend_limit null');
  });

  it('says the limit has no known reset before Codex reported anything', async () => {
    const { driver, liveEvents } = setup();
    const rec = recorder();
    await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, rec.events);
    liveEvents[0]!.limit!({ kind: null, resetsAt: null, message: null });
    expect(rec.log.at(-1)).toBe('limit null null');
  });
});

describe('codexDriver', () => {
  it('gives a thread the personal memory: in its developer instructions, and its folder as a writable root of the sandbox', async () => {
    const { server, driver } = setup();
    // In a mode that writes (the read-only sandbox has no writable roots; writing there asks, as anywhere).
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'acceptEdits', instructions: 'Project rules.', personalMemory: { text: '## Personal memory\n- [A](/m/a.md)', dir: '/m' } }, recorder().events);
    // `sandbox_workspace_write.writable_roots`, as in Codex's config.toml.
    expect(server.calls.find((c) => c.method === 'thread/start')).toMatchObject({ method: 'thread/start', params: { developerInstructions: 'Project rules.\n\n## Personal memory\n- [A](/m/a.md)', config: { sandbox_workspace_write: { writable_roots: ['/m'] } } } });
    await session.send('hi', []);
    const turnStart = server.calls.find((c) => c.method === 'turn/start');
    expect(turnStart?.params).toMatchObject({ sandboxPolicy: { type: 'workspaceWrite', writableRoots: ['/m'] } });
    await session.close();
  });

  it("keeps Codex's own workspace sandbox settings on every turn: the network and its writable roots", async () => {
    const workspace = { writable_roots: ['/brain'], network_access: true, exclude_tmpdir_env_var: false, exclude_slash_tmp: true };
    const { server, driver, turnStarts } = setup({ mcp: () => ({ config: { sandbox_workspace_write: workspace } }) });
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'auto', personalMemory: { text: 'm', dir: '/m' } }, recorder().events);
    expect(server.calls.find((c) => c.method === 'config/read')?.params).toEqual({ cwd: CWD });
    // The thread's table replaces the config's own: it keeps its roots, plus the memory's.
    expect(server.calls.find((c) => c.method === 'thread/start')?.params).toMatchObject({ config: { sandbox_workspace_write: { ...workspace, writable_roots: ['/brain', '/m'] } } });
    await session.send('hi', []);
    expect(turnStarts()[0]).toMatchObject({ approvalPolicy: 'never', sandboxPolicy: { type: 'workspaceWrite', writableRoots: ['/brain', '/m'], networkAccess: true, excludeSlashTmp: true } });
    await session.close();
  });

  it("asks for reasoning summaries unless Codex's config sets its own", async () => {
    const asks = async (mcp: () => unknown, extra: { readOnly?: true } = {}) => {
      const { driver, turnStarts } = setup({ mcp: mcp as never });
      const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default', ...extra }, recorder().events);
      await session.send('hi', []);
      await session.close();
      return turnStarts()[0];
    };
    expect(await asks(() => ({ config: {} }))).toMatchObject({ summary: 'auto' });
    expect(await asks(() => ({ config: { model_reasoning_summary: null } }))).toMatchObject({ summary: 'auto' });
    expect(await asks(() => ({ config: { model_reasoning_summary: 'none' } }))).not.toHaveProperty('summary');
    expect(await asks(() => ({ config: { model_reasoning_summary: 'detailed' } }))).not.toHaveProperty('summary');
    // A config Seshboard could not read (or did not read, for a read-only session) leaves it to Codex.
    expect(await asks(() => { throw new Error('nope'); })).not.toHaveProperty('summary');
    expect(await asks(() => ({ config: {} }), { readOnly: true })).not.toHaveProperty('summary');
  });

  it("gives a thread Seshboard's own MCP servers in its config", async () => {
    const { server, driver } = setup();
    const visualize = { command: '/Apps/Seshboard', args: ['/Apps/visualize.js'], env: { ELECTRON_RUN_AS_NODE: '1' } };
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default', mcpServers: { visualize } }, recorder().events);
    expect(server.calls.find((c) => c.method !== 'config/read')!).toMatchObject({ method: 'thread/start', params: { config: { mcp_servers: { visualize: { ...visualize, tool_timeout_sec: OWN_TOOL_TIMEOUT_SEC, default_tools_approval_mode: 'approve' } } } } });
    await session.close();
  });

  it("lets a companion call its seshboard tools: approved in the config, and an approval Codex asks anyway accepted, for Seshboard's servers only", async () => {
    const { server, driver } = setup();
    const seshboard = { command: '/Apps/Seshboard', args: ['/Apps/orchestrator-mcp.js'], env: { SESHBOARD_ORCHESTRATOR_ROLE: 'companion' } };
    const rec = recorder();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default', instructions: 'You are Nova.', mcpServers: { seshboard } }, rec.events);
    // Without the mode Codex asks before each call (its default `auto`, the tools carry no read-only hint).
    expect(server.calls.find((c) => c.method !== 'config/read')!).toMatchObject({ method: 'thread/start', params: { developerInstructions: 'You are Nova.', config: { mcp_servers: { seshboard: { ...seshboard, default_tools_approval_mode: 'approve' } } } } });
    const approval = (serverName: string) => ({ threadId: T, turnId: 'turn-1', serverName, mode: 'form', message: 'Allow start_session?', requestedSchema: { type: 'object', properties: {} }, _meta: { codex_approval_kind: 'mcp_tool_call', tool_name: 'start_session' } });
    await expect(server.ask('mcpServer/elicitation/request', approval('seshboard'))).resolves.toEqual({ action: 'accept', content: null, _meta: null });
    expect(rec.permissions).toHaveLength(0);
    // Another server's approval, and a plain elicitation of Seshboard's server, go the usual way (the real
    // `codexPermissionRequest` refuses them; this fake shows a card for each).
    void server.ask('mcpServer/elicitation/request', approval('github')).catch(() => {});
    void server.ask('mcpServer/elicitation/request', { ...approval('seshboard'), _meta: null }).catch(() => {});
    await vi.waitFor(() => expect(rec.permissions).toHaveLength(2));
    await session.close();
  });

  it("shows an approval for the user's own MCP tool as a card and answers Codex from the decision", async () => {
    const { server, driver } = setup({ options: { permissions: { request: codexPermissionRequest, answer: codexAnswer } } });
    const { events, permissions } = recorder();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, events);
    const params = { threadId: T, turnId: 'turn-1', serverName: 'github', mode: 'form', message: 'Allow the github MCP server to run tool "create_issue"?', requestedSchema: {}, _meta: { codex_approval_kind: 'mcp_tool_call', tool_params: { title: 'Bug' } } };
    const asked = server.ask('mcpServer/elicitation/request', params);
    await vi.waitFor(() => expect(permissions).toHaveLength(1));
    expect(permissions[0]).toMatchObject({ toolName: 'mcp__github__create_issue', input: { title: 'Bug' } });
    session.respond(permissions[0]!.requestId, { behavior: 'allow' });
    expect(await asked).toEqual({ action: 'accept', content: null, _meta: null });
    const declined = server.ask('mcpServer/elicitation/request', params);
    await vi.waitFor(() => expect(permissions).toHaveLength(2));
    session.respond(permissions[1]!.requestId, { behavior: 'deny' });
    expect(await declined).toEqual({ action: 'decline', content: null, _meta: null });
    await session.close();
  });

  it('puts the skim marks first in the developer instructions', async () => {
    const { server, driver } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default', appendSystem: 'Skim marks.', instructions: 'Project rules.' }, recorder().events);
    expect(server.calls.find((c) => c.method !== 'config/read')!).toMatchObject({ method: 'thread/start', params: { developerInstructions: 'Skim marks.\n\nProject rules.' } });
    await session.close();
  });

  it('keeps a mode and a model you pick between two messages Codex still has to answer, whatever the first one’s echo says', async () => {
    const answers: Array<() => void> = [];
    const { server, driver, turnStarts } = setup({ turnStart: () => new Promise((resolve) => answers.push(() => resolve({ turn: turn('turn-1') }))) });
    const { events, log } = recorder();
    const session = await driver.start({ cwd: CWD, model: 'gpt-5-mini', permissionMode: 'auto' }, events);
    const echo = (approvalPolicy: string, type: string, model: string) => server.notify('thread/settings/updated', { threadId: T, threadSettings: { model, approvalPolicy, sandboxPolicy: { type }, collaborationMode: { mode: 'default', settings: {} } } });
    const first = session.send('one', []);
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    await session.setMode('default');
    await session.setModel('gpt-5.5');
    const second = session.send('two', [], true);
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[0]!();
    echo('never', 'workspaceWrite', 'gpt-5-mini');
    echo('on-request', 'readOnly', 'gpt-5.5');
    answers[1]!();
    await Promise.all([first, second]);
    expect(log).toEqual([]);
    server.notify('turn/completed', { threadId: T, turn: { ...turn('turn-1'), status: 'completed' } });
    // Both are answered: from here on it is a change of Codex's own.
    echo('never', 'workspaceWrite', 'gpt-5.5');
    expect(log).toEqual(['mode auto']);
    await session.setMode('default');
    const third = session.send('three', []);
    await vi.waitFor(() => expect(answers).toHaveLength(3));
    expect(turnStarts()[2]).toMatchObject({ model: 'gpt-5.5', approvalPolicy: 'on-request', sandboxPolicy: { type: 'readOnly' } });
    answers[2]!();
    await third;
    await session.close();
  });

  it('starts the turn in a mode you pick while it still asks for the default model', async () => {
    let listed = () => {};
    const models = () => new Promise((resolve) => (listed = () => resolve({ data: [model('gpt-5.5', { isDefault: true })], nextCursor: null })));
    const { server, driver, turnStarts } = setup({ models });
    const session = await driver.start({ cwd: CWD, model: 'gpt-5-mini', permissionMode: 'auto' }, recorder().events);
    await session.setModel(null);
    const sent = session.send('go', []);
    await vi.waitFor(() => expect(server.calls.at(-1)!.method).toBe('model/list'));
    await session.setMode('default');
    listed();
    await sent;
    expect(turnStarts()[0]).toMatchObject({ approvalPolicy: 'on-request', sandboxPolicy: { type: 'readOnly' } });
    await session.close();
  });

  it('starts a thread in the folder with the mode, holds the server while it runs, and lets go when closed', async () => {
    const { server, driver } = setup();
    const { events } = recorder();
    const session = await driver.start({ cwd: CWD, model: 'gpt-5-mini', permissionMode: 'acceptEdits' }, events);
    expect(session.sessionId).toBe(T);
    expect(server.calls.find((c) => c.method !== 'config/read')!).toEqual({ method: 'thread/start', params: { cwd: CWD, approvalPolicy: 'on-request', sandbox: 'workspace-write', model: 'gpt-5-mini' } });
    expect(server.holds).toBe(1);
    expect(server.handling()).toBe(true);
    await session.close();
    expect(server.calls.at(-1)).toEqual({ method: 'thread/unsubscribe', params: { threadId: T } });
    expect(server.holds).toBe(0);
    expect(server.handling()).toBe(false);
  });

  it("resumes a thread without its turns (Seshboard reads them itself)", async () => {
    const { server, driver } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default', resume: OTHER }, recorder().events);
    expect(session.sessionId).toBe(OTHER);
    expect(server.calls.find((c) => c.method !== 'config/read')!).toEqual({ method: 'thread/resume', params: { threadId: OTHER, cwd: CWD, approvalPolicy: 'on-request', sandbox: 'read-only', excludeTurns: true } });
  });

  it("follows the model and mode Codex changes by itself, and ignores the echo of its own turns", async () => {
    const { server, driver, turnStarts } = setup();
    const { events, log } = recorder();
    const session = await driver.start({ cwd: CWD, model: 'gpt-5-mini', permissionMode: 'default' }, events);
    const settings = (extra: Record<string, unknown>) => ({ threadId: T, threadSettings: { model: 'gpt-5-mini', approvalPolicy: 'on-request', sandboxPolicy: { type: 'readOnly' }, collaborationMode: { mode: 'default', settings: {} }, ...extra } });
    // Before a turn of ours there is nothing to compare with.
    server.notify('thread/settings/updated', settings({ model: 'other' }));
    await session.send('a', []);
    server.notify('thread/settings/updated', settings({}));
    expect(log).toEqual([]);
    // Codex moved to Plan mode and another model.
    server.notify('thread/settings/updated', settings({ model: 'gpt-5.5', collaborationMode: { mode: 'plan', settings: {} } }));
    expect(log).toEqual(['model gpt-5.5', 'mode plan']);
    server.notify('thread/settings/updated', settings({ model: 'gpt-5.5', collaborationMode: { mode: 'plan', settings: {} } }));
    expect(log).toHaveLength(2);
    // What it changed is what the next turn sends, not what Seshboard had before.
    await session.send('b', []);
    expect(turnStarts()[1]).toMatchObject({ model: 'gpt-5.5', collaborationMode: { mode: 'plan' }, sandboxPolicy: { type: 'readOnly' } });
    // A mode Seshboard has no name for changes nothing.
    server.notify('thread/settings/updated', settings({ model: 'gpt-5.5', sandboxPolicy: { type: 'dangerFullAccess' }, approvalPolicy: 'never', collaborationMode: { mode: 'default', settings: {} } }));
    expect(log).toHaveLength(2);
  });

  describe("a plan Codex finishes in Plan mode", () => {
    /** A Plan mode turn that wrote a plan and ended. */
    const planTurn = async (setupExtra: Parameters<typeof setup>[0] = {}) => {
      const s = setup(setupExtra);
      const rec = recorder();
      const session = await s.driver.start({ cwd: CWD, model: 'gpt-5-mini', permissionMode: 'plan' }, rec.events);
      await session.send('plan it', []);
      s.server.notify('turn/started', { threadId: T, turn: turn('turn-1') });
      s.server.notify('item/completed', { threadId: T, turnId: 'turn-1', item: { type: 'plan', id: 'p', text: '# Plan\n\n- do it' }, completedAtMs: 1 });
      s.server.notify('turn/completed', { threadId: T, turn: { ...turn('turn-1'), status: 'completed' } });
      return { ...s, rec, session };
    };

    it('asks to approve it on the plan card', async () => {
      const { rec } = await planTurn();
      expect(rec.permissions).toHaveLength(1);
      expect(rec.permissions[0]).toMatchObject({ toolName: 'ExitPlanMode', input: { plan: '# Plan\n\n- do it' } });
    });

    it('asks nothing for a turn that was not in Plan mode, or that did not complete', async () => {
      const s = setup();
      const rec = recorder();
      const session = await s.driver.start({ cwd: CWD, model: 'gpt-5-mini', permissionMode: 'default' }, rec.events);
      await session.send('do it', []);
      s.server.notify('item/completed', { threadId: T, turnId: 'turn-1', item: { type: 'plan', id: 'p', text: 'x' }, completedAtMs: 1 });
      s.server.notify('turn/completed', { threadId: T, turn: { ...turn('turn-1'), status: 'completed' } });
      await session.setMode('plan');
      await session.send('plan', []);
      s.server.notify('item/completed', { threadId: T, turnId: 'turn-2', item: { type: 'plan', id: 'q', text: 'y' }, completedAtMs: 1 });
      s.server.notify('turn/completed', { threadId: T, turn: { ...turn('turn-2'), status: 'interrupted' } });
      expect(rec.permissions).toHaveLength(0);
    });

    it('shows no error when the plan joined your message and that turn was stopped', async () => {
      const answers = ['turn-1', 'turn-2', 'turn-2'];
      const { server, rec, session, turnStarts } = await planTurn({ options: { messageIdMs: 200 }, turnStart: async () => ({ turn: turn(answers.shift()!) }) });
      session.respond(rec.permissions[0]!.requestId, { behavior: 'allow' });
      const mine = session.send('and this', []);
      await vi.waitFor(() => expect(turnStarts()).toHaveLength(3));
      await new Promise((resolve) => setTimeout(resolve, 0));
      server.notify('turn/completed', { threadId: T, turn: { ...turn('turn-2'), status: 'interrupted' } });
      await mine;
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(turnStarts()[2]).toMatchObject({ input: [{ text: 'Implement the plan.' }] });
      expect(rec.log.filter((line) => line.includes('error'))).toEqual([]);
      await session.close();
    });

    it('leaves Plan mode on approval and carries the plan out in the mode you pick, in a turn of its own', async () => {
      const { rec, session, turnStarts } = await planTurn();
      session.respond(rec.permissions[0]!.requestId, { behavior: 'allow' });
      expect(rec.log).toContain('mode default');
      expect(rec.log).toContain(`done ${rec.permissions[0]!.requestId}`);
      // "Approve and accept edits": the mode comes right after the approval, and the turn takes it.
      await session.setMode('acceptEdits');
      await vi.waitFor(() => expect(turnStarts()).toHaveLength(2));
      expect(turnStarts()[1]).toMatchObject({ input: [{ type: 'text', text: 'Implement the plan.' }], collaborationMode: { mode: 'default' }, sandboxPolicy: { type: 'workspaceWrite' } });
    });

    it('carries it out in Ask before edits when no other mode follows the approval', async () => {
      const { rec, session, turnStarts } = await planTurn();
      session.respond(rec.permissions[0]!.requestId, { behavior: 'allow' });
      expect(turnStarts()).toHaveLength(1);
      await vi.waitFor(() => expect(turnStarts()).toHaveLength(2));
      expect(turnStarts()[1]).toMatchObject({ input: [{ text: 'Implement the plan.' }], sandboxPolicy: { type: 'readOnly' } });
    });

    it('stays in Plan mode on Keep planning, and sends what you wrote as the next message', async () => {
      const { rec, session, turnStarts } = await planTurn();
      session.respond(rec.permissions[0]!.requestId, { behavior: 'deny', message: 'Also cover Windows.' });
      await vi.waitFor(() => expect(turnStarts()).toHaveLength(2));
      expect(turnStarts()[1]).toMatchObject({ input: [{ text: 'Also cover Windows.' }], collaborationMode: { mode: 'plan' } });
      expect(rec.log).not.toContain('mode default');
    });

    it("never sends Seshboard's own words to Codex as your feedback: a pipeline step that kept the plan, a read-only refusal", async () => {
      const { rec, session, turnStarts } = await planTurn();
      session.respond(rec.permissions[0]!.requestId, { behavior: 'deny', message: PLAN_APPROVED_MESSAGE });
      const other = await planTurn();
      other.session.respond(other.rec.permissions[0]!.requestId, { behavior: 'deny', message: READ_ONLY_REASON });
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(turnStarts()).toHaveLength(1);
      expect(other.turnStarts()).toHaveLength(1);
    });

    it('raises no card for a read-only session', async () => {
      const s = setup();
      const rec = recorder();
      const session = await s.driver.start({ cwd: CWD, model: 'gpt-5-mini', permissionMode: 'plan', readOnly: true }, rec.events);
      await session.send('plan it', []);
      s.server.notify('item/completed', { threadId: T, turnId: 'turn-1', item: { type: 'plan', id: 'p', text: 'x' }, completedAtMs: 1 });
      s.server.notify('turn/completed', { threadId: T, turn: { ...turn('turn-1'), status: 'completed' } });
      expect(rec.permissions).toHaveLength(0);
    });

    it("decides by the plan turn's own mode, whatever settings Codex reports after it", async () => {
      const s = setup();
      const rec = recorder();
      const session = await s.driver.start({ cwd: CWD, model: 'gpt-5-mini', permissionMode: 'plan' }, rec.events);
      await session.send('plan it', []);
      s.server.notify('thread/settings/updated', { threadId: T, threadSettings: { model: 'gpt-5-mini', approvalPolicy: 'on-request', sandboxPolicy: { type: 'workspaceWrite' }, collaborationMode: { mode: 'default', settings: {} } } });
      s.server.notify('item/completed', { threadId: T, turnId: 'turn-1', item: { type: 'plan', id: 'p', text: 'x' }, completedAtMs: 1 });
      s.server.notify('turn/completed', { threadId: T, turn: { ...turn('turn-1'), status: 'completed' } });
      expect(rec.permissions).toHaveLength(1);
    });

    it('says nothing to Codex for a plain Keep planning, and drops the card when another turn starts', async () => {
      const first = await planTurn();
      first.session.respond(first.rec.permissions[0]!.requestId, { behavior: 'deny', message: 'The user declined this action.' });
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(first.turnStarts()).toHaveLength(1);
      const second = await planTurn();
      second.server.notify('turn/started', { threadId: T, turn: turn('turn-2') });
      expect(second.rec.log).toContain(`done ${second.rec.permissions[0]!.requestId}`);
    });
  });

  describe('background terminals', () => {
    it('lists the commands Codex keeps running after a turn as background tasks, and drops them when they end', async () => {
      let terminals: unknown[] = [];
      const { server, driver } = setup({ terminals: () => terminals });
      const rec = recorder();
      const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'auto' }, rec.events);
      await session.send('run it', []);
      server.notify('turn/started', { threadId: T, turn: turn('turn-1') });
      server.notify('item/started', { threadId: T, turnId: 'turn-1', item: { type: 'commandExecution', id: 'exec-1', command: 'sleep 240', processId: 'p1' }, startedAtMs: 1000 });
      // Not while the turn runs: the list would hold what the turn waits for.
      server.notify('item/completed', { threadId: T, turnId: 'turn-1', item: { type: 'commandExecution', id: 'exec-0' } });
      terminals = [{ itemId: 'exec-1', processId: 'p1', command: 'sleep 240', cwd: CWD }];
      server.notify('turn/completed', { threadId: T, turn: { ...turn('turn-1'), status: 'completed' } });
      await vi.waitFor(() => expect(rec.log).toContain('tasks p1:sleep 240'));
      expect(rec.log.filter((l) => l.startsWith('tasks'))).toHaveLength(1);
      // It ended on its own: its item completes, and the list is read again.
      terminals = [];
      server.notify('item/completed', { threadId: T, turnId: 'turn-1', item: { type: 'commandExecution', id: 'exec-1' } });
      await vi.waitFor(() => expect(rec.log.at(-1)).toBe('tasks '));
    });

    it('stops one through Codex, and says when Codex could not', async () => {
      const { server, driver } = setup();
      const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'auto' }, recorder().events);
      await session.stopTask!('p1');
      expect(server.calls.find((c) => c.method === 'thread/backgroundTerminals/terminate')).toEqual({ method: 'thread/backgroundTerminals/terminate', params: { threadId: T, processId: 'p1' } });
      await expect(session.stopTask!('p2')).rejects.toThrow(/could not stop/);
      // The list is read again at once, not left for Codex's item to complete.
      await vi.waitFor(() => expect(server.calls.filter((c) => c.method === 'thread/backgroundTerminals/list').length).toBeGreaterThan(0));
    });

    it('has no tasks after Codex stopped, since its terminals went with it', async () => {
      const { server, driver } = setup();
      const rec = recorder();
      const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'auto' }, rec.events);
      server.exit();
      expect(rec.log).toContain('tasks ');
      await expect(session.stopTask!('p1')).rejects.toThrow(/isn't running/);
    });
  });

  it("sends each message with the mode's sandbox and approval policy, the model and the effort", async () => {
    const { driver, turnStarts } = setup();
    const session = await driver.start({ cwd: CWD, model: 'gpt-5-mini', effort: 'high', permissionMode: 'default' }, recorder().events);
    await session.send('hello', []);
    expect(turnStarts()[0]).toMatchObject({ threadId: T, input: [{ type: 'text', text: 'hello', text_elements: [] }], approvalPolicy: 'on-request', sandboxPolicy: { type: 'readOnly', networkAccess: false }, model: 'gpt-5-mini', effort: 'high' });
    expect(turnStarts()[0]).not.toHaveProperty('collaborationMode');
    await session.setMode('acceptEdits');
    await session.send('edit it', []);
    expect(turnStarts()[1]).toMatchObject({ approvalPolicy: 'on-request', sandboxPolicy: { type: 'workspaceWrite' } });
    await session.setMode('auto');
    await session.send('go on', []);
    expect(turnStarts()[2]).toMatchObject({ approvalPolicy: 'never', sandboxPolicy: { type: 'workspaceWrite' } });
    // Plan mode: Codex's own, with the model it needs; leaving it says so once.
    await session.setMode('plan');
    await session.send('plan it', []);
    expect(turnStarts()[3]).toMatchObject({ approvalPolicy: 'on-request', sandboxPolicy: { type: 'readOnly' }, collaborationMode: { mode: 'plan', settings: { model: 'gpt-5-mini', reasoning_effort: 'high', developer_instructions: null } } });
    await session.setMode('default');
    await session.send('do it', []);
    expect(turnStarts()[4]).toMatchObject({ collaborationMode: { mode: 'default' } });
    await session.send('again', []);
    expect(turnStarts()[5]).not.toHaveProperty('collaborationMode');
  });

  it("names Plan mode's model from the thread when Seshboard picked none", async () => {
    const { driver, turnStarts } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'plan' }, recorder().events);
    await session.send('plan', []);
    expect(turnStarts()[0]).toMatchObject({ collaborationMode: { mode: 'plan', settings: { model: 'gpt-5.5', reasoning_effort: null } } });
    expect(turnStarts()[0]).not.toHaveProperty('model');
  });

  it('runs a read-only session in the read-only sandbox, never asking, whatever its mode', async () => {
    const { server, driver, turnStarts } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'auto', readOnly: true }, recorder().events);
    expect(server.calls[1]!.params).toMatchObject({ sandbox: 'read-only', approvalPolicy: 'never', config: { features: { apps: false, hooks: false, plugins: false } } });
    await session.send('look', []);
    expect(turnStarts()[0]).toMatchObject({ approvalPolicy: 'never', sandboxPolicy: { type: 'readOnly' } });
  });

  it('falls back to the read-only sandbox alone when Codex refuses Plan mode, and remembers', async () => {
    const { driver, turnStarts, logged } = setup({
      turnStart: (params) => {
        // What codex-cli 0.167 answers without the experimental API.
        if (params.collaborationMode) throw new AppServerError('turn/start.collaborationMode requires experimentalApi capability', 'rpc', -32600);
        return undefined;
      },
    });
    const session = await driver.start({ cwd: CWD, model: 'gpt-5-mini', permissionMode: 'plan' }, recorder().events);
    await session.send('plan', []);
    expect(turnStarts().map((p) => 'collaborationMode' in p)).toEqual([true, false]);
    expect(turnStarts()[1]).toMatchObject({ sandboxPolicy: { type: 'readOnly' } });
    expect(logged).toEqual([expect.stringMatching(/refused Plan mode/)]);
    await session.send('plan again', []);
    expect(turnStarts()).toHaveLength(3);
    expect(turnStarts()[2]).not.toHaveProperty('collaborationMode');
    // A failure that isn't Codex refusing the request is the turn's own.
    const broken = setup({
      turnStart: () => {
        throw new AppServerError('Codex app-server stopped.', 'exited');
      },
    });
    const other = await broken.driver.start({ cwd: CWD, model: 'gpt-5-mini', permissionMode: 'plan' }, recorder().events);
    await expect(other.send('plan', [])).rejects.toThrow('stopped');
    expect(broken.turnStarts()).toHaveLength(1);
  });

  it("keeps Plan mode on for an error that isn't Codex refusing it, or a retry that fails too, and asks a new process again", async () => {
    let failing: AppServerError | null = new AppServerError('failed to submit turn input: EmptyInput', 'rpc', -32603);
    let refuse = false;
    const { server, driver, turnStarts } = setup({
      turnStart: (params) => {
        if (failing) throw failing;
        if (refuse && params.collaborationMode) throw new AppServerError('turn/start.collaborationMode requires experimentalApi capability', 'rpc', -32600);
        return undefined;
      },
    });
    const session = await driver.start({ cwd: CWD, model: 'gpt-5-mini', permissionMode: 'plan' }, recorder().events);
    await expect(session.send('plan', [])).rejects.toThrow('EmptyInput');
    expect(turnStarts()).toHaveLength(1);
    // Refused, but the retry fails as well: no proof it was Plan mode.
    failing = new AppServerError('turn/start.collaborationMode requires experimentalApi capability', 'rpc', -32600);
    await expect(session.send('plan', [])).rejects.toThrow();
    expect(turnStarts().map((p) => 'collaborationMode' in p)).toEqual([true, true, false]);
    failing = null;
    await session.send('plan', []);
    expect(turnStarts().at(-1)).toHaveProperty('collaborationMode');
    // Refused for real in this process: off while it runs, asked again in the next one.
    refuse = true;
    await session.send('plan', []);
    await session.send('plan', []);
    expect(turnStarts().slice(-3).map((p) => 'collaborationMode' in p)).toEqual([true, false, false]);
    (server as { pid: () => number }).pid = () => 5151;
    refuse = false;
    // That turn wasn't in Plan mode: there is none to leave.
    await session.setMode('default');
    await session.send('do it', []);
    expect(turnStarts().at(-1)).not.toHaveProperty('collaborationMode');
    await session.setMode('plan');
    await session.send('plan', []);
    expect(turnStarts().at(-1)).toHaveProperty('collaborationMode');
  });

  it('stops a turn that was sent a moment ago, as soon as Codex names it', async () => {
    let answer: (value: unknown) => void = () => {};
    const { server, driver } = setup({ turnStart: () => new Promise((resolve) => (answer = resolve)) });
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    const sent = session.send('go', []);
    await vi.waitFor(() => expect(server.calls.at(-1)!.method).toBe('turn/start'), { interval: 5 });
    await session.interrupt();
    expect(server.calls.some((c) => c.method === 'turn/interrupt')).toBe(false);
    answer({ turn: turn('turn-9') });
    await sent;
    await vi.waitFor(() => expect(server.calls.at(-1)).toEqual({ method: 'turn/interrupt', params: { threadId: T, turnId: 'turn-9' } }), { interval: 5 });
    expect(server.calls.filter((c) => c.method === 'turn/interrupt')).toHaveLength(1);
  });

  it('stops the turn under way before letting go of the thread', async () => {
    const { server, driver } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    await session.send('go', []);
    await session.close();
    expect(server.calls.slice(-2)).toEqual([
      { method: 'turn/interrupt', params: { threadId: T, turnId: 'turn-1' } },
      { method: 'thread/unsubscribe', params: { threadId: T } },
    ]);
  });

  it('starts a read-only thread without MCP servers or hooks: those of its config by their own setting, plugins, apps and hooks by feature', async () => {
    let refusedOnce = false;
    const server = fakeAppServer({
      // The names come from the config: listing the servers' status without a thread would start every one of them.
      'config/read': ({ cwd }) => ({ config: { mcp_servers: cwd === CWD ? { github: { command: 'secret' }, node_repl: { enabled: true }, builtin: {} } : null } }),
      'thread/start': (params) => {
        // A server Codex lists without a config entry: its `enabled` is no setting (codex-cli 0.167 says so).
        if (!refusedOnce && (params.config as { mcp_servers?: Record<string, unknown> }).mcp_servers?.builtin) {
          refusedOnce = true;
          throw new AppServerError('failed to load configuration: invalid transport\nin `mcp_servers.builtin`\n', 'rpc', -32600);
        }
        return { thread: thread(T), model: 'gpt-5.5', reasoningEffort: null, approvalPolicy: 'never', sandbox: {} };
      },
    });
    const driver = codexDriver({ server, status: async () => ({}) as DriverStatus, live: () => ({ handle: () => {} }) });
    await driver.start({ cwd: CWD, model: null, permissionMode: 'auto', readOnly: true }, recorder().events);
    const starts = server.calls.filter((c) => c.method === 'thread/start').map((c) => c.params as { config: unknown });
    expect(starts).toHaveLength(2);
    expect(starts[1]!.config).toEqual({ features: { apps: false, hooks: false, plugins: false }, mcp_servers: { github: { enabled: false }, node_repl: { enabled: false } } });
    expect(server.calls.some((c) => c.method === 'mcpServerStatus/list')).toBe(false);
    // A session that may write keeps its MCP servers (it asks before they run).
    const plain = setup();
    await plain.driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    expect(plain.server.calls.find((c) => c.method !== 'config/read')!.params).not.toHaveProperty('config');
  });

  it("won't start a read-only thread when Codex doesn't say which MCP servers it has", async () => {
    const { driver } = setup({
      mcp: () => {
        throw new AppServerError('timed out', 'timeout');
      },
    });
    await expect(driver.start({ cwd: CWD, model: null, permissionMode: 'default', readOnly: true }, recorder().events)).rejects.toThrow(/read-only session can't start/);
  });

  it('returns the id the transcript gives the message, or its own when Codex says nothing in time', async () => {
    const { server, driver, turnStarts } = setup({ options: { messageIdMs: 400 } });
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    const sent = session.send('hello', []);
    await vi.waitFor(() => expect(turnStarts()).toHaveLength(1), { interval: 5 });
    const clientId = turnStarts()[0]!.clientUserMessageId as string;
    server.notify('item/started', { threadId: T, turnId: 'turn-1', item: { type: 'userMessage', id: 'item-0', clientId, content: [] }, startedAtMs: 1 });
    // As the transcript names it: no `:`, which the window cuts ids at.
    expect(await sent).toBe('turn-1~item-0');
    const quiet = await session.send('nobody names this', []);
    expect(quiet).toBe(turnStarts()[1]!.clientUserMessageId);
  });

  it('steers the turn under way, and starts a new one when it ended meanwhile', async () => {
    let steerFails = false;
    const { server, driver, turnStarts } = setup({
      steer: () => {
        if (steerFails) throw new AppServerError('no active turn', 'rpc', -32600);
        return undefined;
      },
    });
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    await session.send('start', []);
    await session.send('also this', [], true);
    expect(server.calls.at(-1)).toMatchObject({ method: 'turn/steer', params: { threadId: T, expectedTurnId: 'turn-1', input: [{ type: 'text', text: 'also this' }] } });
    steerFails = true;
    await session.send('late', [], true);
    expect(turnStarts()).toHaveLength(2);
    // Once the turn completed, a steer is a new turn.
    server.notify('turn/completed', { threadId: T, turn: turn('turn-2') });
    await session.send('after', [], true);
    expect(server.calls.at(-1)!.method).toBe('turn/start');
  });

  it('stops the turn under way, and declines what it asked', async () => {
    const { server, driver, answers } = setup();
    const { events, log } = recorder();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, events);
    await session.send('start', []);
    const asked = server.ask('item/commandExecution/requestApproval', { threadId: T, turnId: 'turn-1', itemId: 'c1', command: 'rm -rf build' });
    await vi.waitFor(() => expect(answers).toHaveLength(0));
    await session.interrupt();
    expect(server.calls.at(-1)).toEqual({ method: 'turn/interrupt', params: { threadId: T, turnId: 'turn-1' } });
    expect(await asked).toEqual({ decision: 'decline' });
    // The card's id is Codex's own request id.
    expect(log).toContain(`done ${T}~1`);
  });

  it("shows Codex's requests as cards and sends the answer back; refuses what it can't show or what isn't its", async () => {
    const { server, driver, answers } = setup();
    const { events, permissions, log } = recorder();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, events);
    const asked = server.ask('item/commandExecution/requestApproval', { threadId: T, turnId: 'turn-1', itemId: 'c1', command: 'npm test' });
    await vi.waitFor(() => expect(permissions).toHaveLength(1));
    const requestId = permissions[0]!.requestId;
    session.respond(requestId, { behavior: 'allow' });
    expect(await asked).toEqual({ decision: 'accept' });
    expect(answers[0]!.request).toMatchObject({ method: 'item/commandExecution/requestApproval', params: { command: 'npm test' } });
    expect(log).toContain(`done ${requestId}`);
    // Answered already: a second answer does nothing.
    session.respond(requestId, { behavior: 'deny' });
    expect(answers).toHaveLength(1);
    await expect(server.ask('unknown/request', { threadId: T })).rejects.toThrow(/can't answer unknown\/request/);
    await expect(server.ask('item/commandExecution/requestApproval', { threadId: OTHER, turnId: 't', itemId: 'i' })).rejects.toThrow(/No session in Seshboard/);
  });

  it('lets go of a request Codex no longer waits for, and shows its card with the item as it is now', async () => {
    const seen: unknown[] = [];
    const { server, driver, answers } = setup({
      options: {
        live: () => ({ handle: () => {}, item: (id) => ({ type: 'fileChange', id, changes: [], status: 'inProgress' }) }),
        permissions: { request: (requestId, _request, item) => (seen.push(item), { requestId, toolName: 'Edit', input: {}, toolUseId: 'f1', createdAt: 1 } as never), answer: (r, d) => (answers.push({ request: r, decision: d }), { decision: 'accept' }) },
      },
    });
    const { events, permissions, log } = recorder();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, events);
    const asked = server.ask('item/fileChange/requestApproval', { threadId: T, turnId: 'turn-1', itemId: 'f1' });
    await vi.waitFor(() => expect(permissions).toHaveLength(1));
    expect(permissions[0]!.requestId).toBe(`${T}~1`);
    expect(seen).toEqual([{ type: 'fileChange', id: 'f1', changes: [], status: 'inProgress' }]);
    // The turn ended: Codex wants no answer any more, the card goes, and a late one goes nowhere.
    server.drop(1);
    expect(await asked).toBeNull();
    expect(log).toContain(`done ${T}~1`);
    session.respond(`${T}~1`, { behavior: 'allow' });
    expect(answers).toEqual([]);
  });

  it("refuses a request whose answer Codex can't take", async () => {
    const { server, driver } = setup({ options: { permissions: { request: (requestId) => ({ requestId, toolName: 'AskUserQuestion', input: {}, toolUseId: 'q', createdAt: 1 }) as never, answer: () => null } } });
    const { events, permissions } = recorder();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, events);
    const asked = server.ask('item/tool/requestUserInput', { threadId: T, turnId: 'turn-1', itemId: 'q' });
    await vi.waitFor(() => expect(permissions).toHaveLength(1));
    session.respond(`${T}~1`, { behavior: 'allow' });
    await expect(asked).rejects.toThrow(/can't answer/);
  });

  it("hands each thread's notifications to its own live handler, and survives one that fails", async () => {
    const { server, driver, handled, logged } = setup();
    await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    server.notify('item/agentMessage/delta', { threadId: T, delta: 'Hi' });
    server.notify('item/agentMessage/delta', { threadId: OTHER, delta: 'not ours' });
    server.notify('boom', { threadId: T });
    expect(handled.map((n) => n.method)).toEqual([`${T} item/agentMessage/delta`]);
    expect(logged).toEqual([expect.stringMatching(/converter failed/)]);
  });

  it("hands each of Codex's warnings that name no thread to every session once, a session that starts later too, and nothing else without a thread", async () => {
    const { server, driver, handled } = setup();
    await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    server.notify('configWarning', { summary: 'Unknown key' });
    // Said while only T was here: OTHER gets it as it starts.
    await driver.start({ cwd: CWD, model: null, permissionMode: 'default', resume: OTHER }, recorder().events);
    server.notify('deprecationNotice', { summary: 'Going away' });
    // Said again at the next thread's start: not again.
    server.notify('deprecationNotice', { summary: 'Going away' });
    server.notify('warning', { threadId: null, message: 'For no one' });
    expect(handled.map((n) => n.method)).toEqual([`${T} configWarning`, `${OTHER} configWarning`, `${T} deprecationNotice`, `${OTHER} deprecationNotice`]);
    // A new process says it again: each session keeps it already. A new warning goes.
    server.pid = () => 5151;
    server.notify('deprecationNotice', { summary: 'Going away' });
    expect(handled).toHaveLength(4);
    server.notify('deprecationNotice', { summary: 'Also going' });
    expect(handled).toHaveLength(6);
  });

  it("ends the running tools' cards when Codex's process goes, before the next message brings a new live handler", async () => {
    const abandoned: string[] = [];
    const { server, driver, lives } = setup({ options: { live: (threadId) => (lives.push(threadId), { handle: () => {}, abandon: () => void abandoned.push(threadId) }) } });
    const { events, log } = recorder();
    await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, events);
    server.exit();
    expect(abandoned).toEqual([T]);
    expect(log).toContain('error: Codex stopped. Send a message to continue the session.');
  });

  it('reports a crash on each session, and resumes the thread with the next message', async () => {
    const { server, driver, turnStarts, lives } = setup();
    await driver.models();
    const { events, log } = recorder();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, events);
    await session.send('start', []);
    server.exit();
    expect(log).toContain('error: Codex stopped. Send a message to continue the session.');
    expect(server.holds).toBe(0);
    // Nothing to stop in a process that is gone.
    await session.interrupt();
    expect(server.calls.some((c) => c.method === 'turn/interrupt')).toBe(false);
    await session.send('go on', []);
    expect(server.calls.slice(-2).map((c) => c.method)).toEqual(['thread/resume', 'turn/start']);
    expect(server.calls.at(-2)!.params).toMatchObject({ threadId: T, excludeTurns: true });
    expect(turnStarts()).toHaveLength(2);
    expect(server.holds).toBe(1);
    // A new reader for the new process (the old one's running items are gone), and the models are read again.
    expect(lives).toEqual([T, T]);
    await driver.models();
    expect(server.calls.filter((c) => c.method === 'model/list')).toHaveLength(2);
  });

  describe('with a resume that takes a while', () => {
    /** A session whose process went, and the answer to its next `thread/resume`. */
    const crashedSession = async () => {
      const resumes: Array<{ answer(): void; fail(error: Error): void }> = [];
      const all = setup({ resume: () => new Promise((resolve, reject) => resumes.push({ answer: () => resolve({ thread: thread(T), model: 'gpt-5.5', reasoningEffort: null, approvalPolicy: 'on-request', sandbox: {} }), fail: reject })) });
      const session = await all.driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
      all.server.exit();
      const count = (method: string) => all.server.calls.filter((c) => c.method === method).length;
      return { ...all, session, resumes, count };
    };

    it('resumes the thread once for two messages', async () => {
      const { session, resumes, count, lives, server } = await crashedSession();
      const sent = Promise.all([session.send('one', []), session.send('two', [], true)]);
      await vi.waitFor(() => expect(resumes).toHaveLength(1));
      resumes[0]!.answer();
      await sent;
      expect(count('thread/resume')).toBe(1);
      expect(lives).toEqual([T, T]);
      expect(server.holds).toBe(1);
      await session.close();
      expect(server.holds).toBe(0);
    });

    it('fails both when the resume fails, and resumes again for the next message', async () => {
      const { session, resumes, count } = await crashedSession();
      const sent = Promise.allSettled([session.send('one', []), session.send('two', [], true)]);
      await vi.waitFor(() => expect(resumes).toHaveLength(1));
      resumes[0]!.fail(new Error('no network'));
      expect(await sent).toMatchObject([{ reason: { message: 'no network' } }, { reason: { message: 'no network' } }]);
      const next = session.send('three', []);
      await vi.waitFor(() => expect(resumes).toHaveLength(2));
      resumes[1]!.answer();
      await next;
      expect(count('turn/start')).toBe(1);
      await session.close();
    });

    it('sends nothing when the session closes meanwhile, and lets the process go', async () => {
      const { session, resumes, count, server } = await crashedSession();
      const sent = session.send('one', []).catch((error: Error) => error.message);
      await vi.waitFor(() => expect(resumes).toHaveLength(1));
      await session.close();
      resumes[0]!.answer();
      expect(await sent).toBe('This Codex session was closed');
      expect(count('turn/start')).toBe(0);
      expect(server.holds).toBe(0);
      // Codex lets go of the thread, and of its lock.
      expect(count('thread/unsubscribe')).toBe(1);
    });

    it.each(['while it is opened again', 'after it was opened again'])('keeps the thread when the closed session finishes its resume %s', async (when) => {
      const { session, resumes, count, driver, server } = await crashedSession();
      const sent = session.send('one', []).catch((error: Error) => error.message);
      await vi.waitFor(() => expect(resumes).toHaveLength(1));
      await session.close();
      const reopening = driver.start({ cwd: CWD, model: null, permissionMode: 'default', resume: T }, recorder().events);
      await vi.waitFor(() => expect(resumes).toHaveLength(2));
      const [old, again] = when.startsWith('while') ? [0, 1] : [1, 0];
      resumes[old]!.answer();
      await new Promise((resolve) => setTimeout(resolve, 0));
      resumes[again]!.answer();
      expect(await sent).toBe('This Codex session was closed');
      const reopened = await reopening;
      expect(count('thread/unsubscribe')).toBe(0);
      expect(server.holds).toBe(1);
      // Closed during a resume of its own, nobody has it open any more.
      server.exit();
      const last = reopened.send('two', []).catch((error: Error) => error.message);
      await vi.waitFor(() => expect(resumes).toHaveLength(3));
      await reopened.close();
      resumes[2]!.answer();
      expect(await last).toBe('This Codex session was closed');
      expect(count('thread/unsubscribe')).toBe(1);
      expect(server.holds).toBe(0);
    });

    it('refuses a /compact sent as a steer behind a message that starts the turn', async () => {
      const { session, resumes, count } = await crashedSession();
      const sent = Promise.allSettled([session.send('one', []), session.send('/compact', [], true)]);
      await vi.waitFor(() => expect(resumes).toHaveLength(1));
      resumes[0]!.answer();
      expect(await sent).toMatchObject([{ status: 'fulfilled' }, { status: 'rejected' }]);
      expect(count('thread/compact/start')).toBe(0);
      await session.close();
    });
  });

  it('starts nothing after a Stop for a steer it refused because of that Stop', async () => {
    let refuse = () => {};
    let ended = () => {};
    const { server, driver, turnStarts } = setup({
      steer: () => new Promise((_, reject) => (refuse = () => reject(new AppServerError('no active turn to steer', 'rpc', -32600)))),
      // Codex answers a Stop when the turn has ended.
      interrupt: () => new Promise((resolve) => (ended = () => resolve({}))),
    });
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    await session.send('start', []);
    const steered = session.send('also this', [], true).catch((error: Error) => error.message);
    await vi.waitFor(() => expect(server.calls.at(-1)!.method).toBe('turn/steer'));
    const stopped = session.interrupt();
    refuse();
    expect(await steered).toContain('was stopped before');
    server.notify('turn/completed', { threadId: T, turn: turn('turn-1') });
    ended();
    await stopped;
    expect(turnStarts()).toHaveLength(1);
    // The next message starts a turn as usual.
    await session.send('go on', []);
    expect(turnStarts()).toHaveLength(2);
    const closing = session.close();
    ended();
    await closing;
  });

  it('keeps a Stop to the turn it was for: a late one is stopped, the next message is not', async () => {
    const starts: Array<{ answer(id: string): void; fail(error: Error): void }> = [];
    const { server, driver } = setup({ turnStart: () => new Promise((resolve, reject) => starts.push({ answer: (id) => resolve({ turn: turn(id) }), fail: reject })) });
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    const stopped = () => server.calls.filter((c) => c.method === 'turn/interrupt').map((c) => (c.params as { turnId: string }).turnId);
    const timedOut = async (text: string) => {
      const count = starts.length;
      const sent = session.send(text, []).catch((error: Error) => error.message);
      await vi.waitFor(() => expect(starts).toHaveLength(count + 1));
      await session.interrupt();
      starts[count]!.fail(new Error('timed out'));
      expect(await sent).toBe('timed out');
    };
    // Codex starts it after all: it was stopped.
    await timedOut('one');
    server.notify('turn/started', { threadId: T, turn: turn('turn-1') });
    expect(stopped()).toEqual(['turn-1']);
    server.notify('turn/completed', { threadId: T, turn: turn('turn-1') });
    // It never starts: the next message runs.
    await timedOut('two');
    const next = session.send('three', []);
    await vi.waitFor(() => expect(starts).toHaveLength(3));
    starts[2]!.answer('turn-3');
    await next;
    expect(stopped()).toEqual(['turn-1']);
    await session.close();
  });

  it('keeps a Stop for a turn that starts when another message comes after it', async () => {
    const answers: Array<(id: string) => void> = [];
    const { server, driver } = setup({ turnStart: () => new Promise((resolve) => answers.push((id) => resolve({ turn: turn(id) }))) });
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    const first = session.send('one', []);
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    await session.interrupt();
    const second = session.send('two', [], true);
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[0]!('turn-1');
    await first;
    expect(server.calls.find((c) => c.method === 'turn/interrupt')?.params).toEqual({ threadId: T, turnId: 'turn-1' });
    answers[1]!('turn-1');
    await second;
    await session.close();
  });

  it('keeps a Stop for a compaction that starts when a message comes after it', async () => {
    // Codex takes no message while it compacts.
    const { server, driver } = setup({ turnStart: () => Promise.reject(new AppServerError('cannot steer a compact turn', 'rpc', -32603)) });
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    await session.send('/compact', []);
    await session.interrupt();
    await expect(session.send('one', [], true)).rejects.toThrow('cannot steer');
    server.notify('turn/started', { threadId: T, turn: turn('turn-c') });
    expect(server.calls.filter((c) => c.method === 'turn/interrupt').map((c) => c.params)).toEqual([{ threadId: T, turnId: 'turn-c' }]);
    await session.close();
  });

  it('stops a turn when Stop is pressed while its settings are still read', async () => {
    let list = () => {};
    const { server, driver } = setup({ models: () => new Promise((resolve) => (list = () => resolve({ data: [model('gpt-5.5', { isDefault: true })], nextCursor: null }))) });
    const session = await driver.start({ cwd: CWD, model: 'gpt-5-mini', permissionMode: 'default' }, recorder().events);
    // Back to the default model: which one that is, Codex has to say first.
    await session.setModel!(null);
    const sent = session.send('one', []);
    await vi.waitFor(() => expect(server.calls.at(-1)!.method).toBe('model/list'));
    await session.interrupt();
    list();
    await sent;
    expect(server.calls.find((c) => c.method === 'turn/interrupt')?.params).toEqual({ threadId: T, turnId: 'turn-1' });
    await session.close();
  });

  describe('with settings that take a while to read', () => {
    /** A session whose next turn waits for `model/list`, and what lets that go on. */
    const reading = async () => {
      let list = () => {};
      const models = { data: [model('gpt-5.5', { isDefault: true })], nextCursor: null };
      let asked = 0;
      // Only the first answer waits: after a crash they are read again.
      const all = setup({ models: () => (asked++ ? models : new Promise((resolve) => (list = () => resolve(models)))) });
      const session = await all.driver.start({ cwd: CWD, model: 'gpt-5-mini', permissionMode: 'default' }, recorder().events);
      await session.setModel!(null);
      const sent = session.send('one', []).catch((error: Error) => error.message);
      await vi.waitFor(() => expect(all.server.calls.at(-1)!.method).toBe('model/list'));
      return { ...all, session, sent, list: () => list() };
    };

    it('sends nothing when the session closes meanwhile', async () => {
      const { session, sent, list, turnStarts } = await reading();
      await session.close();
      list();
      expect(await sent).toBe('This Codex session was closed');
      expect(turnStarts()).toHaveLength(0);
    });

    it('says Codex stopped when it crashes meanwhile', async () => {
      const { server, sent, list, turnStarts } = await reading();
      server.exit();
      list();
      expect(await sent).toBe('Codex stopped. Send a message to continue the session.');
      expect(turnStarts()).toHaveLength(0);
    });
  });

  it('starts no turn for a steer refused after the session closed', async () => {
    let refuse = () => {};
    const { server, driver, turnStarts } = setup({ steer: () => new Promise((_, reject) => (refuse = () => reject(new AppServerError('no active turn to steer', 'rpc', -32600)))) });
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    await session.send('start', []);
    const steered = session.send('also this', [], true).catch((error: Error) => error.message);
    await vi.waitFor(() => expect(server.calls.at(-1)!.method).toBe('turn/steer'));
    await session.close();
    refuse();
    expect(await steered).toBe('This Codex session was closed');
    expect(turnStarts()).toHaveLength(1);
  });

  it('refuses a steer Codex took and then dropped, as the turn was stopped or closed before its next step', async () => {
    const { server, driver } = setup({ reads: true, options: { messageIdMs: 200 } });
    const { events, log } = recorder();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, events);
    await session.send('start', []);
    const steer = async (text: string) => {
      const count = server.calls.length;
      const sent = session.send(text, [], true).catch((error: Error) => error.message);
      await vi.waitFor(() => expect(server.calls).toHaveLength(count + 1));
      await Promise.resolve();
      return { sent, clientId: (server.calls.at(-1)!.params as { clientUserMessageId: string }).clientUserMessageId };
    };
    const stop = async (id: string) => {
      await session.interrupt();
      server.notify('turn/completed', { threadId: T, turn: { ...turn(id), status: 'interrupted' } });
    };
    const dropped = await steer('dropped');
    await stop('turn-1');
    expect(await dropped.sent).toContain('was stopped before');
    // One the turn read before the Stop arrived.
    await session.send('next', []);
    const read = await steer('read');
    server.notify('item/started', { threadId: T, turnId: 'turn-2', item: { type: 'userMessage', id: 'item-1', clientId: read.clientId, content: [] }, startedAtMs: 1 });
    await stop('turn-2');
    expect(await read.sent).toBe('turn-2~item-1');
    await session.send('last', []);
    const closed = await steer('closed');
    await session.close();
    expect(await closed.sent).toBe('This Codex session was closed');
    // `send` said so itself: nothing goes back to Up next too.
    expect(log.filter((line) => line.startsWith('dropped'))).toEqual([]);
  });

  describe('with a message Codex took a while ago and has not read', () => {
    const interrupted = (id: string) => ({ threadId: T, turn: { ...turn(id), status: 'interrupted' } });
    const reads = (clientId: string) => ({ threadId: T, turnId: 'turn-1', item: { type: 'userMessage', id: `item-${clientId}`, clientId, content: [] }, startedAtMs: 1 });
    /** A turn under way with messages steered into it, whose `send` was over before Codex read them; `ids` as `send` gave them. */
    const steered = async (...texts: string[]) => {
      const all = setup({ reads: true, options: { messageIdMs: 1 } });
      const { events, log } = recorder();
      const session = await all.driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, events);
      await session.send('start', []);
      const ids: string[] = [];
      for (const text of texts) ids.push(await session.send(text, [], true));
      return { ...all, session, ids, events, log: () => log.filter((line) => /^(dropped|error)/.test(line)) };
    };

    it('gives back what a stopped turn never read, before its end is told', async () => {
      const { server, session, ids, events, handled } = await steered('a', 'read', 'b');
      const told: Array<{ ids: string[]; ended: boolean }> = [];
      events.dropped = (dropped) => told.push({ ids: dropped, ended: handled.some((n) => n.method.endsWith('turn/completed')) });
      server.notify('item/started', reads(ids[1]!));
      await session.interrupt();
      expect(told).toEqual([]);
      server.notify('turn/completed', interrupted('turn-1'));
      expect(told).toEqual([{ ids: [ids[0], ids[2]], ended: false }]);
      await session.close();
      expect(told).toHaveLength(1);
    });

    it('gives nothing back when the turn ends by itself, or another one is stopped', async () => {
      const { server, session, log } = await steered('a');
      server.notify('turn/completed', interrupted('turn-0'));
      server.notify('turn/completed', { threadId: T, turn: { ...turn('turn-1'), status: 'completed' } });
      await session.close();
      expect(log()).toEqual([]);
    });

    it('still knows it when another turn ends', async () => {
      const { server, session, ids, log } = await steered('a');
      server.notify('turn/completed', { threadId: T, turn: { ...turn('turn-0'), status: 'completed' } });
      server.notify('turn/completed', interrupted('turn-1'));
      expect(log()).toEqual([`dropped ${ids[0]}`]);
      await session.close();
    });

    it('gives it back when the session closes, Codex stops or the app quits', async () => {
      const closed = await steered('a');
      const closing = closed.session.close();
      // At once, not when the turn has stopped.
      expect(closed.log()).toEqual([`dropped ${closed.ids[0]}`]);
      await closing;
      const crashed = await steered('a');
      crashed.server.exit();
      expect(crashed.log()).toEqual([`dropped ${crashed.ids[0]}`, 'error: Codex stopped. Send a message to continue the session.']);
      const quit = await steered('a');
      await quit.driver.dispose();
      expect(quit.log()).toEqual([`dropped ${quit.ids[0]}`]);
    });

    it('gives back one that joined a turn while that was starting, not the one that started it', async () => {
      const answers: Array<(id: string) => void> = [];
      const { server, driver } = setup({ reads: true, options: { messageIdMs: 1 }, turnStart: () => new Promise((resolve) => answers.push((id) => resolve({ turn: turn(id) }))) });
      const { events, log } = recorder();
      const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, events);
      const first = session.send('one', []);
      const second = session.send('two', [], true);
      await vi.waitFor(() => expect(answers).toHaveLength(2));
      for (const answer of answers) answer('turn-1');
      await first;
      const id = await second;
      await session.interrupt();
      server.notify('turn/completed', interrupted('turn-1'));
      expect(log).toEqual([`dropped ${id}`]);
      await session.close();
    });

    it('refuses one as unread while its name is still waited for', async () => {
      const { server, driver } = setup({ reads: true, options: { messageIdMs: 200 } });
      const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
      await session.send('start', []);
      const sent = session.send('late', [], true).catch((error: Error) => error);
      await vi.waitFor(() => expect(server.calls.at(-1)!.method).toBe('turn/steer'));
      await new Promise((resolve) => setTimeout(resolve, 0));
      server.notify('turn/completed', interrupted('turn-1'));
      expect(await sent).toBeInstanceOf(UnreadError);
      const crashed = session.send('next', []).then(() => session.send('later', [], true)).catch((error: Error) => error);
      await vi.waitFor(() => expect(server.calls.at(-1)!.params).toMatchObject({ input: [{ text: 'later' }] }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      server.exit();
      expect(await crashed).toBeInstanceOf(UnreadError);
      await session.close();
    });

    it('tells Codex you left Plan mode when you did while its turn was starting', async () => {
      const answers: Array<() => void> = [];
      const { driver, turnStarts } = setup({ reads: true, options: { messageIdMs: 1 }, turnStart: () => new Promise((resolve) => answers.push(() => resolve({ turn: turn('turn-1') }))) });
      const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'plan' }, recorder().events);
      const first = session.send('one', []);
      await vi.waitFor(() => expect(answers).toHaveLength(1));
      await session.setMode('default');
      // It joins that turn, and goes out before Codex is known to have taken Plan mode.
      const joins = session.send('joins', []);
      await vi.waitFor(() => expect(answers).toHaveLength(2));
      for (const answer of answers) answer();
      await Promise.all([first, joins]);
      const next = session.send('two', []);
      await vi.waitFor(() => expect(answers).toHaveLength(3));
      expect(turnStarts()[1]).not.toHaveProperty('collaborationMode');
      expect(turnStarts()[2]).toMatchObject({ collaborationMode: { mode: 'default' } });
      answers[2]!();
      await next;
      await session.close();
    });

    // Your own `UserPromptSubmit` hook can still hold it then: Codex never shows it. Nor when it refuses the Stop, or doesn't answer.
    it.each([
      ['read', 200],
      ['never read', 200],
      ['never read', 1],
      ['never read, Stop refused', 1],
      ['never read, Stop refused', 200],
    ] as const)('knows whether the message that starts a turn was read when the session closes: %s (name within %i ms)', async (was, messageIdMs) => {
      const clientId = () => all.turnStarts()[0]!.clientUserMessageId as string;
      const all = setup({
        options: { messageIdMs },
        interrupt: () => {
          if (was === 'never read, Stop refused') throw new Error('no answer');
          if (was === 'read') all.server.notify('item/started', reads(clientId()));
          return {};
        },
      });
      const { events, log } = recorder();
      const session = await all.driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, events);
      const sent = session.send('one', []).catch((error: Error) => error.message);
      await vi.waitFor(() => expect(all.turnStarts()).toHaveLength(1));
      await new Promise((resolve) => setTimeout(resolve, messageIdMs === 1 ? 20 : 0));
      await session.close();
      if (was === 'read') expect(await sent).toContain(`item-${clientId()}`);
      else expect(await sent).toBe(messageIdMs === 1 ? clientId() : 'This Codex session was closed');
      expect(log).toEqual(was !== 'read' && messageIdMs === 1 ? [`dropped ${clientId()}`] : []);
    });

    it.each([true, false])('knows it too when the Stop is answered only after the thread was opened again (read: %s)', async (read) => {
      let answer = () => {};
      const { server, driver, turnStarts } = setup({ options: { messageIdMs: 1 }, interrupt: () => new Promise((resolve) => (answer = () => resolve({}))) });
      const { events, log } = recorder();
      const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, events);
      const id = await session.send('one', []);
      const closing = session.close();
      const again = await driver.start({ cwd: CWD, model: null, permissionMode: 'default', resume: T }, recorder().events);
      if (read) server.notify('item/started', reads(turnStarts()[0]!.clientUserMessageId as string));
      answer();
      await closing;
      expect(log).toEqual(read ? [] : [`dropped ${id}`]);
      await again.close();
    });

    it('gives back the one that starts a turn when the app quits before Codex read it', async () => {
      const { driver, turnStarts } = setup({ options: { messageIdMs: 1 } });
      const { events, log } = recorder();
      const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, events);
      await session.send('one', []);
      await driver.dispose();
      expect(log).toEqual([`dropped ${turnStarts()[0]!.clientUserMessageId}`]);
    });

    it.each(['/compact', '/review'])('gives back one that joined the turn of %s when Codex stops', async (command) => {
      const { server, driver, turnStarts } = setup({ options: { messageIdMs: 1 }, turnStart: () => ({ turn: turn('turn-c') }) });
      const { events, log } = recorder();
      const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, events);
      await session.send(command, []);
      if (command === '/compact') server.notify('turn/started', { threadId: T, turn: turn('turn-c') });
      await session.send('mine', []);
      server.exit();
      expect(log).toContain(`dropped ${turnStarts()[0]!.clientUserMessageId}`);
    });

    // The answer comes while `send` still waits for the message's name, and after that.
    describe.each([200, 1])('whose answer comes late (name within %i ms)', (messageIdMs) => {
      /** A steer Codex hasn't answered yet; `take` answers it. */
      const asked = async () => {
        let take = () => {};
        const all = setup({ reads: true, options: { messageIdMs }, steer: () => new Promise((resolve) => (take = () => resolve({ turnId: 'turn-1' }))) });
        const { events, log } = recorder();
        const session = await all.driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, events);
        await session.send('start', []);
        const sent = session.send('late', [], true).catch((error: Error) => error.message);
        await vi.waitFor(() => expect(all.server.calls.at(-1)!.method).toBe('turn/steer'));
        const clientId = (all.server.calls.at(-1)!.params as { clientUserMessageId: string }).clientUserMessageId;
        if (messageIdMs === 1) await new Promise((resolve) => setTimeout(resolve, 10));
        return { ...all, session, sent, clientId, take: () => take(), log: () => log.filter((line) => line.startsWith('dropped')) };
      };

      it('refuses it when the session closed meanwhile', async () => {
        const { session, sent, take, log } = await asked();
        await session.close();
        take();
        expect(await sent).toBe('This Codex session was closed');
        expect(log()).toEqual([]);
      });

      it('refuses it when the stopped turn’s end came right behind the answer', async () => {
        const { server, session, sent, take, log } = await asked();
        // As Codex's answer and notification in one read: the notification is handled first.
        take();
        server.notify('turn/completed', interrupted('turn-1'));
        // Another turn started since.
        server.notify('turn/started', { threadId: T, turn: turn('turn-2') });
        expect(await sent).toContain('was stopped before');
        await session.close();
        expect(log()).toEqual([]);
      });

      it('gives nothing back when Codex had read it before it answered, or the turn ended by itself', async () => {
        const read = await asked();
        read.server.notify('item/started', reads(read.clientId));
        read.take();
        await read.sent;
        read.server.notify('turn/completed', interrupted('turn-1'));
        const ended = await asked();
        ended.take();
        ended.server.notify('turn/completed', { threadId: T, turn: { ...turn('turn-1'), status: 'completed' } });
        expect(await ended.sent).toBe(ended.clientId);
        await Promise.all([read.session.close(), ended.session.close()]);
        expect([...read.log(), ...ended.log()]).toEqual([]);
      });
    });

    // Up next's message can join a turn too: it goes back there by the kind of the error.
    it.each([200, 1])('refuses one that joined a starting turn whose stop came right behind the answer, as unread (name within %i ms)', async (messageIdMs) => {
      const answers: Array<(id: string) => void> = [];
      const { server, driver, turnStarts } = setup({ reads: true, options: { messageIdMs }, turnStart: () => new Promise((resolve) => answers.push((id) => resolve({ turn: turn(id) }))) });
      const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
      const first = session.send('one', []);
      await vi.waitFor(() => expect(answers).toHaveLength(1));
      await session.setMode('plan');
      const second = session.send('two', []).catch((error: Error) => error);
      await vi.waitFor(() => expect(answers).toHaveLength(2));
      await session.interrupt();
      for (const answer of answers) answer('turn-1');
      server.notify('turn/completed', interrupted('turn-1'));
      await first;
      expect(await second).toBeInstanceOf(UnreadError);
      // That turn is over: there is nothing to stop, and the next message starts a turn of its own.
      expect(server.calls.some((c) => c.method === 'turn/interrupt')).toBe(false);
      await session.setMode('default');
      void session.send('three', [], true);
      await vi.waitFor(() => expect(answers).toHaveLength(3));
      // Codex took Plan mode with the refused one: leaving it is said.
      expect(turnStarts()[0]).not.toHaveProperty('collaborationMode');
      expect(turnStarts()[1]).toMatchObject({ collaborationMode: { mode: 'plan' } });
      expect(turnStarts()[2]).toMatchObject({ collaborationMode: { mode: 'default' } });
      answers[2]!('turn-2');
      await session.close();
    });

    it('says Codex stopped when that happens before it read the message', async () => {
      const { server, driver } = setup({ options: { messageIdMs: 200 } });
      const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
      await session.send('start', []);
      const sent = session.send('late', [], true).catch((error: Error) => error.message);
      await vi.waitFor(() => expect(server.calls.at(-1)!.method).toBe('turn/steer'));
      await new Promise((resolve) => setTimeout(resolve, 0));
      server.exit();
      expect(await sent).toBe('Codex stopped. Send a message to continue the session.');
    });
  });

  it("says why a steer failed when that wasn't the Stop pressed meanwhile", async () => {
    let fail = () => {};
    const { server, driver, turnStarts } = setup({ steer: () => new Promise((_, reject) => (fail = () => reject(new AppServerError('timed out', 'timeout')))) });
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    await session.send('start', []);
    const steered = session.send('also this', [], true).catch((error: Error) => error.message);
    await vi.waitFor(() => expect(server.calls.at(-1)!.method).toBe('turn/steer'));
    await session.interrupt();
    fail();
    expect(await steered).toBe('timed out');
    expect(turnStarts()).toHaveLength(1);
    await session.close();
  });

  it('stops a compaction that starts after all, when its request failed after the Stop', async () => {
    let fail = () => {};
    const { server, driver } = setup({ compact: () => new Promise((_, reject) => (fail = () => reject(new AppServerError('timed out', 'timeout')))) });
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    const sent = session.send('/compact', []).catch((error: Error) => error.message);
    await vi.waitFor(() => expect(server.calls.at(-1)!.method).toBe('thread/compact/start'));
    await session.interrupt();
    fail();
    expect(await sent).toBe('timed out');
    server.notify('turn/started', { threadId: T, turn: turn('turn-c') });
    expect(server.calls.at(-1)).toEqual({ method: 'turn/interrupt', params: { threadId: T, turnId: 'turn-c' } });
    await session.close();
  });

  describe('with a turn Codex never said ended', () => {
    /** After a system error: the turn before is still the one known, and the next one's `turn/start` waits. */
    const starting = async () => {
      let answer = () => {};
      let count = 0;
      const all = setup({
        turnStart: () => (count++ ? new Promise((resolve) => (answer = () => resolve({ turn: turn('turn-2') }))) : { turn: turn('turn-1') }),
        interrupt: (turnId) => (turnId === 'turn-1' ? Promise.reject(new AppServerError('no active turn to interrupt', 'rpc', -32600)) : {}),
      });
      const session = await all.driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
      await session.send('one', []);
      const sent = session.send('two', []);
      await vi.waitFor(() => expect(all.turnStarts()).toHaveLength(2));
      const stopped = () => all.server.calls.filter((c) => c.method === 'turn/interrupt').map((c) => (c.params as { turnId: string }).turnId);
      return { ...all, session, sent, answer: () => answer(), stopped };
    };

    it('stops the one that starts, and only logs that the old one is over', async () => {
      const { server, session, sent, answer, stopped, logged } = await starting();
      await session.interrupt();
      // The old one's end comes late: the Stop still waits for the new one.
      server.notify('turn/completed', { threadId: T, turn: turn('turn-1') });
      answer();
      await sent;
      expect(stopped()).toEqual(['turn-1', 'turn-2']);
      expect(logged.some((line) => line.includes('no active turn to interrupt'))).toBe(true);
      await session.close();
    });

    it('stops the one that starts when the session closes', async () => {
      const { session, sent, answer, stopped } = await starting();
      await session.close();
      answer();
      await sent;
      expect(stopped()).toEqual(['turn-1', 'turn-2']);
    });
  });

  it('says so when a Stop fails', async () => {
    const { driver } = setup({ interrupt: () => Promise.reject(new Error('timed out')) });
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    await session.send('one', []);
    await expect(session.interrupt()).rejects.toThrow('timed out');
    await session.close();
  });

  it('sends Codex\'s minimal effort as it is', async () => {
    const { driver, turnStarts } = setup();
    const session = await driver.start({ cwd: CWD, model: 'gpt-5-mini', effort: 'minimal', permissionMode: 'default' }, recorder().events);
    await session.send('a', []);
    expect(turnStarts()[0]).toMatchObject({ model: 'gpt-5-mini', effort: 'minimal' });
  });

  it('sends a model or effort change with the next turn, and Codex\'s default when set back', async () => {
    const { driver, turnStarts } = setup();
    const session = await driver.start({ cwd: CWD, model: 'gpt-5-mini', effort: 'high', permissionMode: 'default' }, recorder().events);
    await session.setEffort!(null);
    await session.send('a', []);
    // Back to the model's own level, which Codex doesn't go back to by itself.
    expect(turnStarts()[0]).toMatchObject({ model: 'gpt-5-mini', effort: 'low' });
    await session.setModel(null);
    await session.send('b', []);
    expect(turnStarts()[1]).toMatchObject({ model: 'gpt-5.5', effort: 'medium' });
    await session.send('c', []);
    expect(turnStarts()[2]).not.toHaveProperty('model');
    expect(turnStarts()[2]).not.toHaveProperty('effort');
  });

  it("lists Codex's visible models, with the effort levels Seshboard names", async () => {
    const { driver } = setup();
    expect(await driver.models()).toEqual([
      { value: 'gpt-5.5', displayName: 'GPT-5.5', description: 'About gpt-5.5', supportsEffort: true, efforts: ['minimal', 'low', 'high'] },
      { value: 'gpt-5-mini', displayName: 'GPT-5-MINI', description: 'About gpt-5-mini', supportsEffort: true, efforts: ['minimal', 'low', 'high'] },
    ]);
    expect(codexModelOption(model('plain', { supportedReasoningEfforts: [] }))).toEqual({ value: 'plain', displayName: 'PLAIN', description: 'About plain', supportsEffort: false });
    // Only Compact: Codex's other slash commands are its TUI's.
    expect((await driver.commands()).map((c) => c.name)).toEqual(['compact', 'review']);
    expect(await driver.status()).toMatchObject({ signedIn: true, login: 'me@example.com' });
  });

  it('lets go of every session quietly when disposed', async () => {
    const { server, driver } = setup();
    const { events, log } = recorder();
    await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, events);
    await driver.dispose();
    expect(server.holds).toBe(0);
    expect(server.handling()).toBe(false);
    expect(log).toEqual([]);
  });
});

describe('codexDriver messages and settings that come at the wrong moment', () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const ended = (id: string, status: 'completed' | 'interrupted') => ({ threadId: T, turn: { ...turn(id), status } });
  const methods = (server: ReturnType<typeof setup>['server']) => server.calls.map((c) => c.method).filter((m) => m !== 'config/read');
  /** The driver behind the real `ProviderHosts`, as the engine has it. */
  const hosted = async (s: ReturnType<typeof setup>, permissionMode: 'default' | 'plan' = 'default') => {
    const infos: SessionHostInfo[] = [];
    const permissions: PermissionRequest[] = [];
    const kept = new Map<string, StoredUpNext[]>();
    const adapter = { id: 'codex', profileId: 'p', home: '/c', driver: s.driver } as unknown as ProviderAdapter;
    const hosts = new ProviderHosts({
      providers: () => [adapter],
      profileOf: () => 'p',
      sessionCwd: () => CWD,
      upNext: { list: (id) => kept.get(id) ?? [], save: (id, m) => void kept.set(id, [...m]) },
      onInfo: (info) => infos.push(info),
      onStream: () => {},
      onMessages: () => {},
      onPermission: (request) => permissions.push(request),
      onPermissionResolved: () => {},
      onCreated: () => {},
      log: () => {},
    });
    const id = await hosts.create({ profileId: 'p', cwd: CWD, prompt: 'first', attachments: [], model: 'gpt-5-mini', permissionMode });
    const send = (text: string) => hosts.send({ sessionId: id, text, attachments: [] });
    return { ...s, hosts, permissions, id, send, last: () => infos.at(-1)!, upNext: () => (kept.get(id) ?? []).map((m) => m.text) };
  };

  it('opens a session again only once the turn that was starting is stopped, so the next message has a turn of its own', async () => {
    const answers: Array<(id: string) => void> = [];
    const h = await hosted(setup({ options: { messageIdMs: 1 }, turnStart: (params) => ((params.input as Array<{ text: string }>)[0]!.text === 'first' ? { turn: turn('turn-0') } : new Promise((resolve) => answers.push((id) => resolve({ turn: turn(id) })))) }));
    h.liveEvents[0]!.state('idle');
    h.server.notify('turn/completed', ended('turn-0', 'completed'));
    const old = h.send('old');
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    const closing = h.hosts.close(h.id);
    const next = h.send('next');
    await tick();
    expect(answers).toHaveLength(1);
    answers[0]!('turn-1');
    await Promise.all([old, closing]);
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[1]!('turn-2');
    await next;
    expect(methods(h.server).slice(-5)).toEqual(['turn/start', 'turn/interrupt', 'thread/unsubscribe', 'thread/resume', 'turn/start']);
  });

  it('stops a compaction that Codex had not started yet when the session closes', async () => {
    const { server, driver } = setup({ options: { closeWaitMs: 60_000 } });
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    await session.send('/compact', []);
    const closing = session.close();
    await tick();
    expect(methods(server).at(-1)).toBe('thread/compact/start');
    server.notify('turn/started', { threadId: T, turn: turn('turn-c') });
    await closing;
    expect(server.calls.slice(-2)).toEqual([
      { method: 'turn/interrupt', params: { threadId: T, turnId: 'turn-c' } },
      { method: 'thread/unsubscribe', params: { threadId: T } },
    ]);
  });

  it('closes anyway when the turn that starts never gets its id, and stops it when it does later', async () => {
    let answer = () => {};
    const { server, driver, turnStarts } = setup({ options: { closeWaitMs: 20, messageIdMs: 1 }, turnStart: () => new Promise((resolve) => (answer = () => resolve({ turn: turn('turn-1') }))) });
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    const sent = session.send('one', []);
    await vi.waitFor(() => expect(turnStarts()).toHaveLength(1));
    await session.close();
    expect(methods(server).at(-1)).toBe('thread/unsubscribe');
    answer();
    await sent;
    expect(server.calls.at(-1)).toEqual({ method: 'turn/interrupt', params: { threadId: T, turnId: 'turn-1' } });
  });

  it('leaves the turn of a session that opened the thread again, when its own start is still not answered', async () => {
    const { server, driver, turnStarts } = setup({ options: { closeWaitMs: 20, messageIdMs: 1 }, turnStart: () => new Promise(() => {}) });
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    void session.send('one', []);
    await vi.waitFor(() => expect(turnStarts()).toHaveLength(1));
    await session.close();
    await driver.start({ cwd: CWD, model: null, permissionMode: 'default', resume: T }, recorder().events);
    server.notify('turn/started', { threadId: T, turn: turn('turn-2') });
    expect(methods(server)).not.toContain('turn/interrupt');
  });

  it.each(['has opened', 'is opening'] as const)('leaves the thread to a session that %s it again while the old one still closed', async (how) => {
    let stopped = () => {};
    let opened = () => {};
    const { server, driver } = setup({ interrupt: () => new Promise((resolve) => (stopped = () => resolve({}))), ...(how === 'is opening' ? { resume: () => new Promise((resolve) => (opened = () => resolve({ thread: thread(T), model: 'gpt-5.5' }))) } : {}) });
    const old = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    await old.send('one', []);
    const closing = old.close();
    await tick();
    const again = driver.start({ cwd: CWD, model: null, permissionMode: 'default', resume: T }, recorder().events);
    if (how === 'has opened') await again;
    await vi.waitFor(() => expect(methods(server)).toContain('thread/resume'));
    stopped();
    await closing;
    expect(methods(server)).not.toContain('thread/unsubscribe');
    opened();
    await again;
  });

  it.each(['open', 'still opening'] as const)('leaves the thread to a session that is %s when an older start that hung is done and closes', async (how) => {
    const opened: Array<() => void> = [];
    const { server, driver, handled } = setup({ resume: () => new Promise((resolve) => opened.push(() => resolve({ thread: thread(T), model: 'gpt-5.5' }))) });
    const open = () => driver.start({ cwd: CWD, model: null, permissionMode: 'default', resume: T }, recorder().events);
    const old = open();
    const again = open();
    await vi.waitFor(() => expect(opened).toHaveLength(2));
    if (how === 'open') {
      opened[1]!();
      await again;
    }
    opened[0]!();
    await (await old).close();
    expect(methods(server)).not.toContain('thread/unsubscribe');
    opened[1]!();
    await again;
    server.notify('turn/started', { threadId: T, turn: turn('turn-1') });
    expect(handled.at(-1)?.method).toBe(`${T} turn/started`);
  });

  it.each(['turn-1', 'turn-2'])('stops the turn it knows at once when it closes, and then the one that still started (%s)', async (id) => {
    let answer = () => {};
    const { server, driver, turnStarts } = setup({ reads: true, options: { messageIdMs: 1 }, turnStart: () => (turnStarts().length === 1 ? undefined : new Promise((resolve) => (answer = () => resolve({ turn: turn(id) })))) });
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    await session.send('one', []);
    const second = session.send('two', []).catch(() => {});
    await vi.waitFor(() => expect(turnStarts()).toHaveLength(2));
    const closing = session.close();
    expect(server.calls.at(-1)).toEqual({ method: 'turn/interrupt', params: { threadId: T, turnId: 'turn-1' } });
    await tick();
    expect(methods(server)).not.toContain('thread/unsubscribe');
    answer();
    await Promise.all([closing, second]);
    expect(server.calls.filter((c) => c.method === 'turn/interrupt').map((c) => (c.params as { turnId: string }).turnId)).toEqual([...new Set(['turn-1', id])]);
    expect(methods(server).at(-1)).toBe('thread/unsubscribe');
  });

  it.each(['Stop', 'close'] as const)('waits for the second of two turns that start when the first is refused, on %s', async (how) => {
    const starts: Array<{ resolve(value: unknown): void; reject(error: Error): void }> = [];
    const { server, driver } = setup({ options: { messageIdMs: 1 }, turnStart: () => new Promise((resolve, reject) => starts.push({ resolve, reject })) });
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    const first = session.send('one', []).catch((error: Error) => error.message);
    const second = session.send('two', [], true).catch(() => {});
    await vi.waitFor(() => expect(starts).toHaveLength(2));
    starts[0]!.reject(new Error('refused'));
    expect(await first).toBe('refused');
    const done = how === 'Stop' ? session.interrupt() : session.close();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(methods(server).at(-1)).toBe('turn/start');
    starts[1]!.resolve({ turn: turn('turn-2') });
    await Promise.all([done, second]);
    expect(server.calls.find((c) => c.method === 'turn/interrupt')?.params).toEqual({ threadId: T, turnId: 'turn-2' });
    if (how === 'close') expect(methods(server).at(-1)).toBe('thread/unsubscribe');
  });

  it('keeps what you wrote with Keep planning when Codex refuses its turn', async () => {
    const h = await hosted(setup({ turnStart: (params) => { if ((params.input as Array<{ text: string }>)[0]!.text !== 'first') throw new Error('overloaded'); } }), 'plan');
    h.server.notify('item/completed', { threadId: T, turnId: 'turn-1', item: { type: 'plan', id: 'p', text: '# Plan' }, completedAtMs: 1 });
    h.liveEvents[0]!.state('idle');
    h.server.notify('turn/completed', ended('turn-1', 'completed'));
    h.hosts.respond(h.permissions[0]!.requestId, { behavior: 'deny', message: 'Also Windows.' });
    await vi.waitFor(() => expect(h.last()).toMatchObject({ state: 'error', error: 'overloaded', queueHold: 'error', queue: [{ text: 'Also Windows.' }] }));
  });

  it.each([1, 200])('gives back the message that starts a turn when a Stop came before your own hook let Codex read it (name within %i ms)', async (messageIdMs) => {
    const h = await hosted(setup({ options: { messageIdMs } }));
    h.liveEvents[0]!.state('idle');
    h.server.notify('turn/completed', ended('turn-1', 'completed'));
    const sent = h.send('mine').catch((error: Error) => error);
    await vi.waitFor(() => expect(h.turnStarts()).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    h.server.notify('turn/completed', ended('turn-2', 'interrupted'));
    h.liveEvents[0]!.state('idle');
    // Still with whoever sent it, or back in Up next.
    if (messageIdMs === 200) expect(await sent).toBeInstanceOf(UnreadError);
    else {
      await sent;
      expect(h.last()).toMatchObject({ queueHold: 'stopped', queue: [{ text: 'mine' }] });
    }
  });

  it('keeps the first message of a new session that a Stop ended before Codex read it', async () => {
    const s = setup({ options: { messageIdMs: 200 } });
    const stop = vi.waitFor(() => expect(s.turnStarts()).toHaveLength(1)).then(tick).then(() => {
      s.server.notify('turn/completed', ended('turn-1', 'interrupted'));
      s.liveEvents[0]!.state('idle');
    });
    const h = await hosted(s);
    await stop;
    expect(h.last()).toMatchObject({ state: 'idle', queueHold: 'stopped', queue: [{ text: 'first' }] });
  });

  it.each([true, false])('has a steer in Up next when the app quits before Codex read it (an agent’s: %s)', async (agent) => {
    const h = await hosted(setup({ reads: true, options: { messageIdMs: 200 } }));
    const sent = h.hosts.send({ sessionId: h.id, text: 'late', attachments: [], mode: 'steer', agent }).catch(() => {});
    await vi.waitFor(() => expect(methods(h.server).at(-1)).toBe('turn/steer'));
    await tick();
    // As the engine closes: in one go, with its database closed right after.
    void h.driver.dispose();
    void h.hosts.closeAll();
    expect(h.upNext()).toEqual(['late']);
    await sent;
    expect(h.upNext()).toEqual(['late']);
  });

  it('does not give back a message that Codex read, or that was on its way when Codex stopped', async () => {
    const { server, driver, turnStarts } = setup({ options: { messageIdMs: 1 } });
    const rec = recorder();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, rec.events);
    await session.send('read', []);
    server.notify('item/started', { threadId: T, turnId: 'turn-1', item: { type: 'userMessage', id: 'i', clientId: turnStarts()[0]!.clientUserMessageId, content: [] }, startedAtMs: 1 });
    server.notify('turn/completed', ended('turn-1', 'interrupted'));
    await session.send('crash', []);
    server.exit();
    // Also not by the crash or close after the next one.
    await session.send('next', []);
    server.exit();
    await session.close();
    expect(rec.log.filter((line) => line.startsWith('dropped'))).toEqual([]);
  });

  it.each(['model', 'effort'] as const)('says the default %s with the next turn when you went back to it while a turn was starting', async (what) => {
    const answers: Array<() => void> = [];
    const { driver, turnStarts } = setup({ options: { messageIdMs: 1 }, turnStart: () => new Promise((resolve) => answers.push(() => resolve({ turn: turn(`turn-${answers.length}`) }))) });
    const session = await driver.start({ cwd: CWD, model: 'gpt-5-mini', effort: 'high', permissionMode: 'default' }, recorder().events);
    const sent = session.send('one', []);
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    if (what === 'model') await session.setModel(null);
    else await session.setEffort!(null);
    answers[0]!();
    await sent;
    for (const _ of ['two', 'three']) {
      const count = answers.length;
      const next = session.send('next', []);
      await vi.waitFor(() => expect(answers).toHaveLength(count + 1));
      answers.at(-1)!();
      await next;
    }
    expect(turnStarts()[0]).toMatchObject({ model: 'gpt-5-mini', effort: 'high' });
    expect(turnStarts()[1]).toMatchObject(what === 'model' ? { model: 'gpt-5.5', effort: 'medium' } : { model: 'gpt-5-mini', effort: 'low' });
    // Said once: Codex keeps it.
    expect(turnStarts()[2]).not.toHaveProperty('effort');
  });

  it('keeps the settings a turn that waits for the default model went out with, not one picked meanwhile', async () => {
    let models = () => {};
    const { driver, turnStarts } = setup({ options: { messageIdMs: 1 }, models: () => new Promise((resolve) => (models = () => resolve({ data: [model('gpt-5.5', { isDefault: true }), model('gpt-5-mini', { defaultReasoningEffort: 'low' })], nextCursor: null }))) });
    const session = await driver.start({ cwd: CWD, model: 'gpt-5-mini', permissionMode: 'default' }, recorder().events);
    await session.setModel(null);
    const sent = session.send('one', []);
    await tick();
    await session.setModel('gpt-5-mini');
    models();
    await sent;
    await session.setModel(null);
    await session.send('two', []);
    expect(turnStarts()[1]).toMatchObject({ model: 'gpt-5.5' });
  });

  it("keeps your own sandbox settings when Codex stops while they are read, or can't give them on a later resume", async () => {
    const workspace = { writable_roots: ['/brain'], network_access: true };
    let fail: Error | null = new AppServerError('Codex stopped', 'exited');
    const { server, driver, turnStarts } = setup({
      mcp: () => {
        const error = fail;
        if (error?.message === 'Codex stopped') fail = null;
        if (error) throw error;
        return { config: { sandbox_workspace_write: workspace } };
      },
    });
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'auto', resume: T }, recorder().events);
    await session.send('one', []);
    server.exit();
    fail = new AppServerError('timed out', 'timeout');
    await session.send('two', []);
    for (const start of turnStarts()) expect(start).toMatchObject({ summary: 'auto', sandboxPolicy: { type: 'workspaceWrite', writableRoots: ['/brain'], networkAccess: true } });
    expect(turnStarts()).toHaveLength(2);
    await session.close();
  });

  it('is not busy any more after a system error of the thread, until its next turn', async () => {
    const { server, driver } = setup();
    const broken = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    await broken.send('one', []);
    const other = await driver.start({ cwd: CWD, model: null, permissionMode: 'default', resume: OTHER }, recorder().events);
    await expect(other.mcp('github', 'reconnect')).rejects.toThrow();
    server.notify('thread/status/changed', { threadId: T, status: { type: 'systemError' } });
    await expect(other.mcp('github', 'reconnect')).rejects.toThrow('No handler for config/mcpServer/reload');
    await broken.send('two', []);
    await expect(other.mcp('github', 'reconnect')).rejects.not.toThrow('No handler');
  });

  it('starts no turn for a steer refused after you denied a card and stopped', async () => {
    let refuse = () => {};
    const { server, driver, turnStarts } = setup({ steer: () => new Promise((_, reject) => (refuse = () => reject(new AppServerError('no active turn to steer', 'rpc', -32600)))) });
    const { events, permissions } = recorder();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, events);
    await session.send('start', []);
    void server.ask('item/commandExecution/requestApproval', { threadId: T, itemId: 'c' });
    await vi.waitFor(() => expect(permissions).toHaveLength(1));
    const steered = session.send('also this', [], true).catch((error: Error) => error.message);
    await vi.waitFor(() => expect(methods(server).at(-1)).toBe('turn/steer'));
    session.respond(permissions[0]!.requestId, { behavior: 'deny', message: 'No', interrupt: true });
    expect(server.calls.at(-1)).toEqual({ method: 'turn/interrupt', params: { threadId: T, turnId: 'turn-1' } });
    refuse();
    expect(await steered).toContain('was stopped before');
    expect(turnStarts()).toHaveLength(1);
  });

  it.each([
    ['approve', 1, 'Implement the plan.'],
    ['approve', 200, 'Implement the plan.'],
    ['keep planning', 1, 'Also Windows.'],
    ['keep planning', 200, 'Also Windows.'],
  ] as const)('puts what your answer to a plan sent in Up next when it joined a turn you stopped (%s, name within %i ms)', async (answer, messageIdMs, text) => {
    const ids = ['turn-1', 'turn-2', 'turn-2'];
    const h = await hosted(setup({ options: { messageIdMs }, turnStart: () => ({ turn: turn(ids.shift()!) }) }), 'plan');
    h.server.notify('item/completed', { threadId: T, turnId: 'turn-1', item: { type: 'plan', id: 'p', text: '# Plan' }, completedAtMs: 1 });
    h.liveEvents[0]!.state('idle');
    h.server.notify('turn/completed', ended('turn-1', 'completed'));
    expect(h.permissions).toHaveLength(1);
    const mine = h.send('mine');
    await vi.waitFor(() => expect(h.turnStarts()).toHaveLength(2));
    h.hosts.respond(h.permissions[0]!.requestId, answer === 'approve' ? { behavior: 'allow' } : { behavior: 'deny', message: text });
    await vi.waitFor(() => expect(h.turnStarts()).toHaveLength(3));
    expect(h.turnStarts()[2]).toMatchObject({ input: [{ text }] });
    h.server.notify('item/started', { threadId: T, turnId: 'turn-2', item: { type: 'userMessage', id: 'i', clientId: h.turnStarts()[1]!.clientUserMessageId, content: [] }, startedAtMs: 1 });
    await mine;
    await new Promise((resolve) => setTimeout(resolve, 20));
    await h.hosts.interrupt(h.id);
    h.server.notify('turn/completed', ended('turn-2', 'interrupted'));
    h.liveEvents[0]!.state('idle');
    await tick();
    expect(h.last()).toMatchObject({ state: 'idle', error: null, queueHold: 'stopped', queue: [{ text }] });
  });

  describe('/review runs in the mode you picked', () => {
    const readOnly = { approvalPolicy: 'on-request', sandboxPolicy: { type: 'readOnly', networkAccess: false } };
    /** A session whose last turn ran in Auto, with Plan mode picked since. */
    const picked = async (settings?: (params: Record<string, unknown>) => unknown) => {
      const s = setup({ settings });
      const session = await s.driver.start({ cwd: CWD, model: null, permissionMode: 'auto' }, recorder().events);
      await session.send('work', []);
      s.server.notify('turn/completed', { threadId: T, turn: { id: 'turn-1', status: 'completed' } });
      await session.setMode('plan');
      const from = s.server.calls.length;
      return { ...s, session, after: () => s.server.calls.slice(from) };
    };

    it('Codex has it before the review starts, and leaves Plan mode again after it', async () => {
      let take = () => {};
      const { session, after, turnStarts } = await picked(() => new Promise((resolve) => (take = () => resolve({}))));
      const sent = session.send('/review', []);
      await vi.waitFor(() => expect(after()).toHaveLength(1));
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(after()).toEqual([{ method: 'thread/settings/update', params: expect.objectContaining({ threadId: T, ...readOnly, collaborationMode: expect.objectContaining({ mode: 'plan' }) }) }]);
      take();
      await sent;
      expect(after().map((c) => c.method)).toEqual(['thread/settings/update', 'review/start']);
      await session.setMode('auto');
      await session.send('go on', []);
      expect(turnStarts().at(-1)).toMatchObject({ approvalPolicy: 'never', collaborationMode: { mode: 'default' } });
    });

    it('no review starts when Codex refuses it', async () => {
      const { session, after } = await picked(() => {
        throw new AppServerError('unknown variant `thread/settings/update`', 'rpc', -32600);
      });
      await expect(session.send('/review', [])).rejects.toThrow(REVIEW_NOT_SET);
      expect(after().map((c) => c.method)).toEqual(['thread/settings/update']);
      expect(await session.send('hello', [])).toBeTruthy();
    });

    it('says what went wrong when Codex does not answer, or crashes before the review', async () => {
      const slow = await picked(() => {
        throw new AppServerError("Codex didn't answer thread/settings/update within 30s.", 'timeout');
      });
      await expect(slow.session.send('/review', [])).rejects.toThrow("didn't answer");
      let take = () => {};
      const { session, server, after } = await picked(() => new Promise((resolve) => (take = () => resolve({}))));
      const sent = expect(session.send('/review', [])).rejects.toThrow('Codex stopped');
      await vi.waitFor(() => expect(after()).toHaveLength(1));
      server.exit();
      take();
      await sent;
      expect(after().map((c) => c.method)).not.toContain('review/start');
    });

    describe('with an older Codex, which has no request for it', () => {
      const old = async (permissionMode: 'default' | 'auto', turnStart?: () => unknown) => {
        const s = setup({ turnStart, settings: () => { throw new AppServerError('unknown variant `thread/settings/update`', 'rpc', -32600); } });
        const rec = recorder();
        const session = await s.driver.start({ cwd: CWD, model: 'gpt-5.5', permissionMode }, rec.events);
        const notice = (approvalPolicy: string, type: string) => s.server.notify('thread/settings/updated', { threadId: T, threadSettings: { model: 'gpt-5.5', approvalPolicy, sandboxPolicy: { type }, collaborationMode: { mode: 'default', settings: {} } } });
        const reviews = () => s.server.calls.filter((c) => c.method === 'review/start').length;
        return { ...s, ...rec, session, notice, reviews };
      };

      it('a review runs while the thread has the policy you want, from its start and after a turn', async () => {
        const { session, reviews, notice, server } = await old('auto');
        await session.send('/review', []);
        expect(reviews()).toBe(1);
        server.notify('turn/completed', { threadId: T, turn: { id: 'turn-c', status: 'completed' } });
        await session.setMode('default');
        await expect(session.send('/review', [])).rejects.toThrow(REVIEW_NOT_SET);
        await session.send('work', []);
        notice('on-request', 'readOnly');
        await session.send('/review', []);
        expect(reviews()).toBe(2);
      });

      it('no review runs once Codex said another policy, also one Seshboard has no name for', async () => {
        const { session, reviews, notice } = await old('default');
        notice('never', 'dangerFullAccess');
        await expect(session.send('/review', [])).rejects.toThrow(REVIEW_NOT_SET);
        expect(reviews()).toBe(0);
      });

      it.each(['takes', 'refuses'])('no review runs when Codex says another policy before it %s the turn', async (how) => {
        let says = () => {};
        const { session, reviews, notice } = await old('default', () => says());
        says = () => {
          notice('never', 'dangerFullAccess');
          if (how === 'refuses') throw new AppServerError('failed to submit turn input', 'rpc', -32600);
        };
        await session.send('work', []).catch(() => {});
        await expect(session.send('/review', [])).rejects.toThrow(REVIEW_NOT_SET);
        expect(reviews()).toBe(0);
      });

      it('no review runs after a turn Codex did not answer for: it can have taken its policy', async () => {
        const { session, reviews } = await old('default', () => {
          throw new AppServerError("Codex didn't answer turn/start within 30s.", 'timeout');
        });
        await session.setMode('auto');
        await expect(session.send('work', [])).rejects.toThrow("didn't answer");
        await session.setMode('default');
        await expect(session.send('/review', [])).rejects.toThrow(REVIEW_NOT_SET);
        expect(reviews()).toBe(0);
      });

      it('keeps showing Plan mode after a review in the same sandbox', async () => {
        const { session, reviews, notice, log } = await old('default');
        await session.send('work', []);
        await session.setMode('plan');
        await session.send('/review', []);
        expect(reviews()).toBe(1);
        notice('on-request', 'readOnly');
        expect(log.filter((line) => line.startsWith('mode'))).toEqual([]);
      });
    });

    it('follows a change of Codex to the mode of a message from before the review', async () => {
      const answers: Array<() => void> = [];
      let reviewed = () => {};
      const { server, driver } = setup({
        turnStart: () => new Promise((resolve) => answers.push(() => resolve({ turn: turn('turn-1') }))),
        review: () => new Promise((resolve) => (reviewed = () => resolve({ turn: turn('turn-c'), reviewThreadId: T }))),
      });
      const { events, log } = recorder();
      const session = await driver.start({ cwd: CWD, model: 'gpt-5.5', permissionMode: 'auto' }, events);
      const first = session.send('one', []);
      await vi.waitFor(() => expect(answers).toHaveLength(1));
      await session.setMode('default');
      const review = session.send('/review', []);
      await vi.waitFor(() => expect(server.calls.at(-1)!.method).toBe('review/start'));
      answers[0]!();
      await first;
      reviewed();
      await review;
      server.notify('thread/settings/updated', { threadId: T, threadSettings: { model: 'gpt-5.5', approvalPolicy: 'never', sandboxPolicy: { type: 'workspaceWrite' }, collaborationMode: { mode: 'default', settings: {} } } });
      expect(log).toContain('mode auto');
    });

    it('it runs in the read-only sandbox alone when Codex has no Plan mode', async () => {
      const { session, after } = await picked((params) => {
        if (params.collaborationMode) throw new AppServerError('unknown variant `plan`', 'rpc', -32600);
      });
      await session.send('/review', []);
      expect(after().map((c) => c.method)).toEqual(['thread/settings/update', 'thread/settings/update', 'review/start']);
      expect(after()[1]!.params).toMatchObject(readOnly);
    });

    it('no review starts when the session closes meanwhile', async () => {
      let take = () => {};
      const { session, after } = await picked(() => new Promise((resolve) => (take = () => resolve({}))));
      const sent = expect(session.send('/review', [])).rejects.toThrow('This Codex session was closed');
      await vi.waitFor(() => expect(after()).toHaveLength(1));
      const closed = session.close();
      take();
      await Promise.all([sent, closed]);
      expect(after().map((c) => c.method)).not.toContain('review/start');
    });
  });

  it.each(['/compact', '/review', 'hello'])('sends nothing for %s when the session closes at the same moment', async (text) => {
    const { server, driver } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    const sent = session.send(text, []).catch((error: Error) => error.message);
    await session.close();
    expect(await sent).toBe('This Codex session was closed');
    expect(methods(server)).toEqual(['thread/start', 'thread/unsubscribe']);
  });
});
