import { NO_SCOPE } from '../../companions/lookGuard.ts';
import { describe, expect, it, vi } from 'vitest';
import type { PermissionDecision, PermissionRequest } from '@seshboard/protocol';
import type { DriverEvents, DriverSession, DriverStatus } from '../provider.ts';
import { ASK_TIMEOUT_MS, repoConfigRunsPrograms } from '../../host/sideQuestions.ts';
import { plainRepo, promisesSettled, riskyRepo } from '../../system/testing.ts';
import { fakeVibeServer, type FakeVibeServer } from './vibeFakes.ts';
import { VibeServerError } from './vibeAppServer.ts';
import { ownServerTool, vibeCardId, vibeDriver, vibeInput, vibeModelOption } from './vibeDriver.ts';
import type { HistoryItem, SessionState } from './vibeProtocol.ts';
import { COMPACTING } from './vibeTools.ts';

const S = 's-1';
const OTHER = 's-2';
const CWD = '/work/app';
/** How Vibe refuses a steer for a turn that is over. */
const notActive = () => new VibeServerError('Vibe turn/steer: No active turn', 'rpc', 'conflict');
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A command (a git status) Vibe ran on its own config, without asking. */
const ranGit = (sessionId: string, turnId: string, command = 'git status') =>
  ({ method: 'history/entryAdded', params: { sessionId, entry: { id: 'e-g', sessionId, turnId, type: 'effect', title: 'file_system.bash', detail: { toolName: 'file_system.bash', kind: 'shell', input: { command } }, state: { status: 'completed', decision: 'execute', approvalSource: 'config' } } } }) as never;

const state = (id: string, model = 'mistral-large-latest') => ({ state: { session: { id, title: null, preview: null, cwd: CWD, createdAt: 1, updatedAt: 2, model, parentSessionId: null, rootSessionId: id, archivedAt: null, tokenUsage: null }, history: [], turns: [] } });

const turn = (id: string, inputEntryId = 'e-in') => ({ turn: { id, sessionId: S, status: 'in_progress', inputEntryId, startedAt: 3, completedAt: null, error: null } });

const callbackRequest = (callbackId: string) => ({ id: 11, method: 'callback/call', params: { callback: { callbackId, sessionId: S, detail: { kind: 'approval', effect: { toolName: 'bash', input: { command: 'ls' } } } } } });

function recorder() {
  const states: string[] = [];
  const permissions: Array<Omit<PermissionRequest, 'sessionId'>> = [];
  const done: string[] = [];
  const models: string[] = [];
  const modes: string[] = [];
  const usages: Array<{ contextTokens?: number; contextMax?: number }> = [];
  const events: DriverEvents = {
    stream: () => {},
    messages: () => {},
    state: (state, error) => void states.push(error ? `${state}: ${error}` : state),
    permission: (request) => void permissions.push(request),
    permissionDone: (requestId) => void done.push(requestId),
    usage: (usage) => void usages.push(usage),
    model: (model) => void models.push(model),
    mode: (mode) => void modes.push(mode),
  };
  return { events, states, permissions, done, models, modes, usages };
}

/** A driver over a fake app-server, with cards and notifications that only record what they get. */
function setup(extra: { start?: Record<string, unknown>; failStart?: Error } = {}) {
  const server = fakeVibeServer({
    'session/start': () => (extra.failStart ? Promise.reject(extra.failStart) : (extra.start as never) ?? state(S)),
    'session/resume': ({ sessionId }) => state(sessionId),
    'turn/start': ({ message }) => ({ turn: { id: `t-${(message as unknown[]).length}`, sessionId: S, status: 'in_progress', inputEntryId: `e-${(message as unknown[]).length}`, startedAt: 3, completedAt: null, error: null } }),
    'turn/steer': () => ({ accepted: true }),
    'turn/interrupt': () => ({ accepted: true }),
    'session/stop': () => ({ closed: true }),
    'session/approvalPolicy/update': () => ({}),
    'config/model/write': () => ({}),
    'config/read': () => ({ config: { models: [{ name: 'Large', alias: 'mistral-large-latest', displayName: 'Large', thinkingLevels: ['off', 'low', 'medium', 'high', 'max'] }, { name: 'Quick', alias: 'quick', displayName: 'Quick', thinkingLevels: ['off'] }], activeModel: null } }),
    'session/context/read': () => ({ breakdown: { contextWindow: 128_000, usedTokens: 1_200, measured: true } }),
    'callback/result': () => ({}),
    'session/rename': ({ title }) => ({ title, updatedAt: '2025-12-01T10:00:00Z' }),
    'mcp/read': () => ({ mcp: { sources: [{ name: 'seshboard', kind: 'server', tools: [{ name: 'list_sessions' }] }, { name: 'seshboard_x', kind: 'server', tools: [{ name: 'drop_tables' }] }] } }),
    'skills/list': () => ({ skills: [{ name: 'greet', description: 'Say hi', userInvocable: true, enabled: true }] }),
    'mcp/toggle': () => ({}),
    'mcp/refresh': () => ({}),
    'session/compact': () => ({ summary: 's', state: state(S).state, sessionLog: {} }),
    'session/rewind/read': () => ({ hasFileChanges: true, paths: ['/work/app/a.ts'] }),
    'session/rewind': () => ({ message: 'prompt two', restoreErrors: [], restoredPaths: ['/work/app/a.ts'], state: state(S).state, sessionLog: {} }),
  });
  const status: DriverStatus = { binary: '/fake/vibe', version: '3.2.0', signedIn: true, account: 'os_keyring', login: null, problem: null };
  const answers: Array<{ request: unknown; decision: PermissionDecision }> = [];
  const driver = vibeDriver({
    server,
    connect: () => server,
    status: async () => status,
    permissions: {
      request: (requestId, request) => (request.method === 'callback/call' ? { requestId, toolName: 'Bash', toolUseId: null, input: { command: 'ls' }, title: null, description: null, decisionReason: null, blockedPath: null, alwaysLabel: null, agentId: null, createdAt: 1 } : null),
      answer: (request, decision) => (answers.push({ request, decision }), { type: 'approval', decision: { type: decision.behavior === 'allow' ? 'approve' : 'deny' } }),
    },
  });
  const calls = (method: string) => server.calls.filter((c) => c.method === method).map((c) => c.params as Record<string, unknown>);
  return { server, driver, answers, calls };
}

describe('vibeInput', () => {
  it('is the text, with pasted images as inline data', () => {
    expect(vibeInput('hi', [{ type: 'image', name: 'shot.png', mediaType: 'image/png', data: 'AAAA' }])).toEqual([
      { type: 'text', text: 'hi' },
      { type: 'image', attachment: { source: { kind: 'inline', data: 'AAAA' }, alias: 'shot.png', mimeType: 'image/png' } },
    ]);
  });
});

describe('ownServerTool', () => {
  const servers = { seshboard: { command: 'node', args: [], env: {} } };
  const sources = [{ name: 'seshboard', kind: 'server', tools: [{ name: 'start_session' }] }, { name: 'seshboard_x', kind: 'server', tools: [{ name: 'foo' }] }];

  it("is a tool published by a source of exactly one of Seshboard's aliases", () => {
    expect(ownServerTool('seshboard_start_session', servers, sources)).toBe(true);
  });

  it("takes the name Vibe 3.2.3 gives an approval, `mcp_<alias>.<tool>`, and keeps the same rules for it", () => {
    expect(ownServerTool('mcp_seshboard.start_session', servers, sources)).toBe(true);
    expect(ownServerTool('mcp_seshboard_x.foo', servers, sources)).toBe(false);
    expect(ownServerTool('mcp_seshboard.delete_everything', servers, sources)).toBe(false);
    // A user's source that makes the same name in the other form (alias `mcp`, tool `seshboard.start_session`).
    expect(ownServerTool('mcp_seshboard.start_session', servers, [...sources, { name: 'mcp', kind: 'server', tools: [{ name: 'seshboard.start_session' }] }])).toBe(false);
  });

  it("is not a user's server whose alias only starts with ours, nor a tool the server doesn't publish", () => {
    expect(ownServerTool('seshboard_x_foo', servers, sources)).toBe(false);
    expect(ownServerTool('seshboard_delete_everything', servers, sources)).toBe(false);
    expect(ownServerTool('seshboard_start_session', servers, [])).toBe(false);
    expect(ownServerTool('seshboard_start_session', undefined, sources)).toBe(false);
  });

  it("is not a name that a user's server also makes: `seshboard_start` with a `session` tool is `seshboard_start_session` too", () => {
    const both = [{ name: 'seshboard', kind: 'server', tools: [{ name: 'start_session' }] }, { name: 'seshboard_start', kind: 'server', tools: [{ name: 'session' }] }];
    expect(ownServerTool('seshboard_start_session', servers, both)).toBe(false);
    // Alone, the user's server is not Seshboard's either.
    expect(ownServerTool('seshboard_start_session', servers, [both[1]])).toBe(false);
  });
});

describe('vibeModelOption', () => {
  it('takes the levels Seshboard has a name for, and says when a model takes none', () => {
    expect(vibeModelOption({ name: 'Large', alias: 'mistral-large-latest', displayName: 'Large', thinkingLevels: ['off', 'low', 'medium', 'max', 'xhigh'] })).toEqual({
      value: 'mistral-large-latest',
      displayName: 'Large',
      description: '',
      supportsEffort: true,
      efforts: ['low', 'medium', 'max', 'xhigh'],
    });
    expect(vibeModelOption({ name: 'Quick', alias: 'quick', displayName: 'Quick', thinkingLevels: ['off'] })).toEqual({ value: 'quick', displayName: 'Quick', description: '', supportsEffort: false });
  });
});

describe('vibeDriver', () => {
  it('starts a session with the folder, the mode\'s policy, the model, the effort, and sessionOnly, and holds the server', async () => {
    const { server, driver } = setup();
    const { events } = recorder();
    const session = await driver.start({ cwd: CWD, model: 'quick', effort: 'high', permissionMode: 'acceptEdits', instructions: 'Be brief.' }, events);
    expect(session.sessionId).toBe(S);
    expect(server.calls[0]).toEqual({ method: 'session/start', params: { agentConfig: { cwd: CWD, approvalPolicy: 'accept-edits', instructions: 'Be brief.' }, model: 'quick', reasoningEffort: 'high', sessionOnly: true } });
    expect(server.holds()).toBe(1);
    // Delete refuses while the driver holds a session: this is the set it looks at (Vibe keeps no locks of its own).
    expect(driver.sessions()).toEqual(new Set([S]));
    await session.close();
    expect(server.holds()).toBe(0);
    expect(driver.sessions().size).toBe(0);
  });

  it('starts Auto mode in Smart Approve, and in Ask where Vibe refuses that policy', async () => {
    const { server, driver, calls } = setup();
    const first = await driver.start({ cwd: CWD, model: null, permissionMode: 'auto' }, recorder().events);
    expect(calls('session/start')[0]).toMatchObject({ agentConfig: { approvalPolicy: 'smart-approve' } });
    await first.close();
    server.setHandler('session/start', (params) => {
      if ((params.agentConfig as { approvalPolicy?: string }).approvalPolicy === 'smart-approve') throw new Error("Approval policy 'smart-approve' is unavailable.");
      return state(S) as never;
    });
    const seen = recorder();
    const second = await driver.start({ cwd: CWD, model: null, permissionMode: 'auto' }, seen.events);
    // The state names no policy here: the menu still moves to Ask.
    expect(seen.modes).toEqual(['default']);
    expect(calls('session/start').slice(-2).map((c) => (c.agentConfig as { approvalPolicy?: string }).approvalPolicy)).toEqual(['smart-approve', 'ask']);
    await second.close();
  });

  it("gives a session the personal memory's folder as an access root, on a start and on a resume, and its text not at all", async () => {
    const { driver, calls } = setup();
    const personalMemory = { text: 'The index', dir: '/home/me/memory' };
    const started = await driver.start({ cwd: CWD, model: null, permissionMode: 'default', personalMemory }, recorder().events);
    expect(calls('session/start')[0]).toEqual({ agentConfig: { cwd: CWD, approvalPolicy: 'ask', accessRoots: ['/home/me/memory'] }, sessionOnly: true });
    await started.close();
    const resumed = await driver.start({ cwd: CWD, model: null, permissionMode: 'default', personalMemory, resume: OTHER }, recorder().events);
    expect(calls('session/resume')[0]).toEqual({ sessionId: OTHER, agentConfig: { cwd: CWD, approvalPolicy: 'ask', accessRoots: ['/home/me/memory'] } });
    await resumed.close();
  });

  it('shows the policy Vibe runs: a mode it refuses at the start, or a config that sets another, never shows as Auto', async () => {
    const withPolicy = (name: string) => ({ state: { ...state(S).state, session: { ...state(S).state.session, approvalPolicy: { name } } } });
    const { server, driver } = setup();
    const modes: string[] = [];
    const { events } = recorder();
    await (await driver.start({ cwd: CWD, model: null, permissionMode: 'auto' }, { ...events, mode: (m) => void modes.push(m) })).close();
    // Vibe runs what it was asked: nothing to correct.
    server.setHandler('session/start', () => withPolicy('smart-approve') as never);
    await (await driver.start({ cwd: CWD, model: null, permissionMode: 'auto' }, { ...events, mode: (m) => void modes.push(m) })).close();
    expect(modes).toEqual([]);
    // Vibe's config set auto-approve over what was asked, or Smart Approve fell back to Ask.
    server.setHandler('session/start', () => withPolicy('auto-approve') as never);
    await (await driver.start({ cwd: CWD, model: null, permissionMode: 'auto' }, { ...events, mode: (m) => void modes.push(m) })).close();
    server.setHandler('session/start', () => withPolicy('ask') as never);
    await (await driver.start({ cwd: CWD, model: null, permissionMode: 'auto' }, { ...events, mode: (m) => void modes.push(m) })).close();
    // A policy of the user's own has no mode: left as it was.
    server.setHandler('session/start', () => withPolicy('my-own') as never);
    await (await driver.start({ cwd: CWD, model: null, permissionMode: 'auto' }, { ...events, mode: (m) => void modes.push(m) })).close();
    expect(modes).toEqual(['bypassPermissions', 'default']);
  });

  it('resumes the session named, with the folder and the policy, and its context as the meter starts', async () => {
    const { server, driver } = setup();
    const { events, usages } = recorder();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'bypassPermissions', resume: OTHER }, events);
    expect(session.sessionId).toBe(OTHER);
    expect(server.calls[0]).toEqual({ method: 'session/resume', params: { sessionId: OTHER, agentConfig: { cwd: CWD, approvalPolicy: 'auto-approve' } } });
    // What the session's context holds now, before the first `session/statsUpdated` arrives.
    expect(server.calls.some((c) => c.method === 'session/context/read' && (c.params as { sessionId?: string }).sessionId === OTHER)).toBe(true);
    expect(usages).toEqual([{ contextTokens: 1_200, contextMax: 128_000 }]);
    await session.close();
  });

  it('gives a session Seshboard\'s servers and its instructions, on a start and on a resume (a companion\'s)', async () => {
    const { server, driver } = setup();
    const seshboard = { command: '/app/node', args: ['/app/seshboard-mcp.mjs'], env: { SESHBOARD_ROLE: 'companion', SESHBOARD_TOKEN: 't' } };
    const wire = [{ transport: 'stdio', name: 'seshboard', command: '/app/node', args: ['/app/seshboard-mcp.mjs'], env: { SESHBOARD_ROLE: 'companion', SESHBOARD_TOKEN: 't' } }];
    const started = await driver.start({ cwd: CWD, model: null, permissionMode: 'default', instructions: 'You are Nova.', mcpServers: { seshboard } }, recorder().events);
    expect(server.calls[0]).toEqual({ method: 'session/start', params: { agentConfig: { cwd: CWD, approvalPolicy: 'ask', instructions: 'You are Nova.', mcpServers: wire }, sessionOnly: true } });
    await started.close();
    // Vibe keeps neither on a resume: they go with it again, or the companion would come back without its tools.
    const resumed = await driver.start({ cwd: CWD, model: null, permissionMode: 'default', instructions: 'You are Nova.', mcpServers: { seshboard }, resume: OTHER }, recorder().events);
    expect(server.calls.find((c) => c.method === 'session/resume')!.params).toEqual({ sessionId: OTHER, agentConfig: { cwd: CWD, approvalPolicy: 'ask', instructions: 'You are Nova.', mcpServers: wire } });
    await resumed.close();
  });

  it('runs a read-only session without the servers', async () => {
    const { server, driver } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default', readOnly: true, mcpServers: { seshboard: { command: 'node', args: [], env: {} } } }, recorder().events);
    expect((server.calls[0]!.params as { agentConfig: Record<string, unknown> }).agentConfig).not.toHaveProperty('mcpServers');
    await session.close();
  });

  it("stops a read-only turn when Vibe's own config ran a tool that writes unasked, lets a read through, and leaves other sessions alone", async () => {
    // As Vibe 3.2.3 leaves an entry once the tool ran (`fixtures/liveTurn.json`).
    const ran = (id: string, toolName: string, kind: string, input: Record<string, unknown>) => ({
      method: 'history/entryAdded',
      params: { sessionId: S, entry: { id, sessionId: S, turnId: 't-1', type: 'effect', title: toolName, detail: { toolName, kind, input }, state: { status: 'completed', decision: 'execute', approvalType: 'always', approvalSource: 'config' }, toolCallId: id } },
    });
    const done = { method: 'turn/completed', params: { sessionId: S, turn: { id: 't-1', status: 'completed' } } };
    const run = async (readOnly: boolean, ...entries: ReturnType<typeof ran>[]) => {
      const { server, driver, calls } = setup();
      const rec = recorder();
      const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default', readOnly }, rec.events);
      await session.send('look around', []);
      for (const entry of entries) server.notify(entry as never);
      await tick();
      server.notify(done as never);
      await tick();
      await session.close();
      return { rec, calls };
    };
    const write = ran('e-w', 'file_system.write_file', 'file_write', { path: 'a.txt', content: 'x' });
    const read = ran('e-r', 'file_system.bash', 'shell', { command: 'ls' });
    // The file tools aren't offered at all in a read-only session.
    const stopped = await run(true, read, write);
    expect(stopped.calls('session/start')[0]!.agentConfig).toMatchObject({ approvalPolicy: 'ask', disabledTools: ['write_file', 'edit'] });
    expect(stopped.calls('turn/interrupt')).toEqual([{ sessionId: S, expectedTurnId: 't-1' }]);
    expect(stopped.rec.states.at(-1)).toBe('error: Vibe ran Write without asking (its own config allows it), so this read-only step was stopped.');
    const reading = await run(true, read);
    expect(reading.calls('turn/interrupt')).toEqual([]);
    expect(reading.rec.states.at(-1)).toBe('idle');
    const normal = await run(false, write);
    expect(normal.calls('session/start')[0]!.agentConfig).not.toHaveProperty('disabledTools');
    expect(normal.calls('turn/interrupt')).toEqual([]);
    expect(normal.rec.states.at(-1)).toBe('idle');
  });

  it('holds the end of a read-only turn for the check of an unasked git read, and starts the next turn clean', async () => {
    const { server, driver } = setup();
    const rec = recorder();
    const session = await driver.start({ cwd: riskyRepo(), model: null, permissionMode: 'default', readOnly: true }, rec.events);
    await session.send('look around', []);
    server.notify(ranGit(S, 't-1'));
    server.notify({ method: 'turn/completed', params: { sessionId: S, turn: { id: 't-1', status: 'completed' } } } as never);
    await session.send('go on', []);
    expect(rec.states.at(-1)).toBe('error: Vibe ran Bash without asking (its own config allows it), so this read-only step was stopped.');
    expect(rec.states).not.toContain('idle');
    server.notify({ method: 'turn/completed', params: { sessionId: S, turn: { id: 't-1', status: 'completed' } } } as never);
    await vi.waitFor(() => expect(rec.states.at(-1)).toBe('idle'), { timeout: 10_000 });
    await session.close();
  });

  describe('while the check of an unasked git read is under way at the end of a read-only turn', () => {
    const failed = 'error: Vibe ran Bash without asking (its own config allows it), so this read-only step was stopped.';
    const pending = async (cwd = riskyRepo()) => {
      const { server, driver, calls } = setup();
      const rec = recorder();
      const session = await driver.start({ cwd, model: null, permissionMode: 'default', readOnly: true }, rec.events);
      await session.send('look around', []);
      server.notify(ranGit(S, 't-1'));
      // Judged at once, before the git read: it must not end the wait.
      server.notify(ranGit(S, 't-1', 'ls'));
      server.notify({ method: 'turn/completed', params: { sessionId: S, turn: { id: 't-1', status: 'completed' } } } as never);
      const checked = async () => {
        await repoConfigRunsPrograms(cwd);
        await tick();
      };
      return { server, session, rec, calls, checked };
    };

    it('says nothing more once the session is closed, and starts no turn for a message that waited', async () => {
      const { server, session, rec, calls, checked } = await pending();
      let stopped = () => {};
      server.setHandler('session/stop', () => new Promise((resolve) => (stopped = () => resolve({ closed: true } as never))));
      const next = expect(session.send('go on', [])).rejects.toThrow('This Vibe session was closed');
      // Vibe takes longer to stop it than the check takes.
      const closing = session.close();
      await checked();
      await next;
      expect(rec.states).toEqual([]);
      stopped();
      await closing;
      expect(calls('turn/start')).toHaveLength(1);
    });

    it('ends the turn well when the git read runs no program', async () => {
      const { rec, checked } = await pending(plainRepo());
      await checked();
      expect(rec.states).toEqual(['idle']);
    });

    it('stops a message that still waited when Stop was pressed', async () => {
      const { session, calls } = await pending(plainRepo());
      const next = session.send('go on', []);
      await promisesSettled();
      await session.interrupt();
      expect(calls('turn/interrupt')).toEqual([]);
      await next;
      expect(calls('turn/interrupt')).toHaveLength(1);
      await session.close();
    });

    it('ends the turn before /compact starts', async () => {
      const { session, rec } = await pending();
      await session.send('/compact', []);
      expect(rec.states).toEqual([failed, 'running', 'idle']);
    });

    it('stops a message that still waited when Stop was pressed, also when Vibe crashed after it', async () => {
      const { server, session, calls } = await pending(plainRepo());
      const next = session.send('go on', []);
      await promisesSettled();
      await session.interrupt();
      server.exit();
      await next;
      expect(calls('session/resume')).toHaveLength(1);
      expect(calls('turn/interrupt')).toHaveLength(1);
      await session.close();
    });

    it('resumes the session for a message that waited while Vibe crashed', async () => {
      const { server, session, rec } = await pending();
      const next = session.send('go on', []);
      await promisesSettled();
      server.exit();
      await next;
      expect(server.calls.map((c) => c.method).filter((m) => m === 'session/resume' || m === 'turn/start')).toEqual(['turn/start', 'session/resume', 'turn/start']);
      expect(rec.states).not.toContain(failed);
      await session.close();
    });

    it('joins a message sent after a crash to the one that still waited for its turn', async () => {
      const { server, session, calls } = await pending();
      const waited = session.send('go on', []);
      await promisesSettled();
      server.exit();
      // Not a steer: the crash ended the turn for the host.
      const next = session.send('and this', []);
      expect(await Promise.all([waited, next])).toEqual(['t-1~e-1', 't-1~steer']);
      expect(calls('session/resume')).toHaveLength(1);
      // The turn before the crash, and one for both.
      expect(calls('turn/start')).toHaveLength(2);
      expect(calls('turn/steer')).toMatchObject([{ message: [{ text: 'and this' }] }]);
      await session.close();
    });
  });

  it('reads how a call was approved from the patch that ends it, as Vibe sends it (fixtures/liveTurn.json)', async () => {
    const { server, driver, calls } = setup();
    const rec = recorder();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default', readOnly: true }, rec.events);
    await session.send('look around', []);
    // Added running, with nothing yet of how it was approved: nothing to stop.
    server.notify({ method: 'history/entryAdded', params: { sessionId: S, entry: { id: 'e-w', sessionId: S, turnId: 't-1', type: 'effect', title: 'file_system.bash', detail: { toolName: 'file_system.bash', kind: 'shell', input: { command: 'touch a.txt' } }, state: { status: 'running', outputText: '' } } } } as never);
    expect(calls('turn/interrupt')).toEqual([]);
    server.notify({
      method: 'history/entryUpdated',
      params: {
        sessionId: S,
        entryId: 'e-w',
        patch: [
          { op: 'replace', path: '/generationStatus', value: 'completed' },
          { op: 'add', path: '/state/decision', value: 'execute' },
          { op: 'add', path: '/state/approvalType', value: 'always' },
          { op: 'add', path: '/state/approvalSource', value: 'config' },
          { op: 'replace', path: '/state/status', value: 'completed' },
        ],
      },
    } as never);
    await tick();
    expect(calls('turn/interrupt')).toEqual([{ sessionId: S, expectedTurnId: 't-1' }]);
    server.notify({ method: 'turn/completed', params: { sessionId: S, turn: { id: 't-1', status: 'completed' } } } as never);
    await tick();
    expect(rec.states.at(-1)).toBe('error: Vibe ran Bash without asking (its own config allows it), so this read-only step was stopped.');
    await session.close();
  });

  it('asks nothing for a tool of Seshboard\'s own servers, and shows a card for the rest', async () => {
    const { server, driver } = setup();
    const rec = recorder();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default', mcpServers: { seshboard: { command: 'node', args: [], env: {} } } }, rec.events);
    const own = { id: 31, method: 'callback/call', params: { callback: { callbackId: 'cb-own', sessionId: S, detail: { kind: 'approval', effect: { toolName: 'seshboard_list_sessions', input: {} } } } } };
    await expect(server.ask(own as never)).resolves.toEqual({ callbackId: 'cb-own', accepted: true });
    expect(rec.permissions).toHaveLength(0);
    await vi.waitFor(() => expect(server.calls.find((c) => c.method === 'callback/result')?.params).toEqual({ sessionId: S, result: { callbackId: 'cb-own', output: { type: 'approval', decision: { type: 'approve' } } } }));
    await server.ask(callbackRequest('cb-bash') as never);
    expect(rec.permissions).toHaveLength(1);
    // A user's server aliased `seshboard_x` shares the prefix, but is not Seshboard's: it gets its card.
    const lookalike = { id: 32, method: 'callback/call', params: { callback: { callbackId: 'cb-x', sessionId: S, detail: { kind: 'approval', effect: { toolName: 'seshboard_x_drop_tables', input: {} } } } } };
    await server.ask(lookalike as never);
    expect(rec.permissions).toHaveLength(2);
    expect(server.calls.filter((c) => c.method === 'callback/result')).toHaveLength(1);
    await session.close();
  });

  it('drops an approval whose callback ended while Vibe was asked what its servers publish, with no card left open', async () => {
    const { server, driver } = setup();
    const rec = recorder();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default', mcpServers: { seshboard: { command: 'node', args: [], env: {} } } }, rec.events);
    let release: () => void = () => {};
    server.setHandler('mcp/read', () => new Promise((resolve) => (release = () => resolve({ mcp: { sources: [{ name: 'seshboard_x', kind: 'server', tools: [{ name: 'drop_tables' }] }] } }))));
    const ended = new AbortController();
    const asked = server.ask({ id: 33, method: 'callback/call', params: { callback: { callbackId: 'cb-gone', sessionId: S, detail: { kind: 'approval', effect: { toolName: 'seshboard_x_drop_tables', input: {} } } } } } as never, ended.signal);
    const settled = expect(asked).rejects.toThrow(/callback ended/);
    await vi.waitFor(() => expect(server.calls.some((c) => c.method === 'mcp/read')).toBe(true));
    ended.abort();
    release();
    await settled;
    expect(rec.permissions).toHaveLength(0);
    expect(server.calls.filter((c) => c.method === 'callback/result')).toHaveLength(0);
    await session.close();
  });

  it('sends a message as a turn, and answers with the id the transcript will give the entry', async () => {
    const { server, driver } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    const id = await session.send('hello', []);
    expect(id).toBe('t-1~e-1');
    expect(server.calls.find((c) => c.method === 'turn/start')?.params).toMatchObject({ sessionId: S, message: [{ type: 'text', text: 'hello' }] });
    await session.close();
  });

  it('steers into the turn under way, and starts the next one when the steer comes too late', async () => {
    const { server, driver } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    await session.send('first', []);
    // The turn under way (turn/started named it): the message goes into it.
    server.notify({ method: 'turn/started', params: { sessionId: S, turn: { id: 't-1' } } });
    await session.send('quick one', [], true);
    expect(server.calls.at(-1)).toMatchObject({ method: 'turn/steer', params: { expectedTurnId: 't-1' } });
    // The turn is over: a steer would be refused, so it starts the next turn instead.
    server.notify({ method: 'turn/completed', params: { sessionId: S, turn: { id: 't-1', status: 'completed' } } });
    await session.send('after', [], true);
    expect(server.calls.at(-1)?.method).toBe('turn/start');
    await session.close();
  });

  it('answers a steer that was refused with the new turn\'s entry, not a steer id', async () => {
    const { server, driver } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    await session.send('first', []);
    server.notify({ method: 'turn/started', params: { sessionId: S, turn: { id: 't-1' } } });
    // Another turn runs by now, or none does.
    for (const error of [new VibeServerError('Vibe turn/steer: stale', 'rpc', 'stale_turn'), notActive()]) {
      server.setHandler('turn/steer', () => Promise.reject(error));
      const id = await session.send('quick one', [], true);
      expect(server.calls.at(-1)?.method).toBe('turn/start');
      expect(id).toBe('t-1~e-1');
    }
    await session.close();
  });

  it('starts no turn for a steer that Vibe may have taken: it timed out, or Vibe went or failed inside', async () => {
    for (const error of [new VibeServerError('late', 'timeout'), new VibeServerError('gone', 'exited'), new VibeServerError('broke', 'rpc', 'internal_error'), new VibeServerError('odd', 'rpc', 'not_implemented')]) {
      const { server, driver, calls } = setup();
      const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
      await session.send('first', []);
      server.setHandler('turn/steer', () => Promise.reject(error));
      await expect(session.send('quick one', [], true)).rejects.toThrow(error.message);
      expect(calls('turn/start')).toHaveLength(1);
      await session.close();
    }
  });

  it('acknowledges a callback at once, shows the card, and answers it with callback/result', async () => {
    const { server, driver, answers } = setup();
    const rec = recorder();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, rec.events);
    // The server asks; the answer goes out before the person has picked.
    await expect(server.ask(callbackRequest('cb-9') as never)).resolves.toEqual({ callbackId: 'cb-9', accepted: true });
    expect(rec.permissions).toHaveLength(1);
    expect(rec.permissions[0]).toMatchObject({ requestId: vibeCardId(S, 'cb-9'), toolName: 'Bash' });
    session.respond(vibeCardId(S, 'cb-9'), { behavior: 'allow', always: true });
    await Promise.resolve();
    expect(answers).toHaveLength(1);
    expect(server.calls.at(-1)).toMatchObject({ method: 'callback/result', params: { sessionId: S, result: { callbackId: 'cb-9' } } });
    expect(rec.done).toEqual([vibeCardId(S, 'cb-9')]);
    await session.close();
  });

  it('refuses a callback whose answer Seshboard cannot put into Vibe\'s terms, so the turn never waits for ever', async () => {
    const server = fakeVibeServer({ 'session/start': () => state(S), 'session/context/read': () => ({ breakdown: { contextWindow: 0, usedTokens: 0, measured: true } }), 'callback/result': () => ({}), 'session/stop': () => ({ closed: true }) });
    const driver = vibeDriver({
      server,
      connect: () => server,
      status: async () => ({ binary: '/fake/vibe', version: '3.2.0', signedIn: true, account: null, login: null, problem: null }),
      permissions: { request: (requestId) => ({ requestId, toolName: 'Bash', toolUseId: null, input: {}, title: null, description: null, decisionReason: null, blockedPath: null, alwaysLabel: null, agentId: null, createdAt: 1 }), answer: () => null },
    });
    const rec = recorder();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, rec.events);
    await server.ask(callbackRequest('cb-a') as never);
    await server.ask({ id: 13, method: 'callback/call', params: { callback: { callbackId: 'cb-q', sessionId: S, detail: { kind: 'user_input', request: { questions: [{ question: 'Which?' }] } } } } } as never);
    session.respond(vibeCardId(S, 'cb-a'), { behavior: 'allow' });
    session.respond(vibeCardId(S, 'cb-q'), { behavior: 'allow' });
    await Promise.resolve();
    expect(server.calls.filter((c) => c.method === 'callback/result').map((c) => c.params)).toEqual([
      { sessionId: S, result: { callbackId: 'cb-a', output: { type: 'approval', decision: { type: 'deny' } } } },
      { sessionId: S, result: { callbackId: 'cb-q', output: { type: 'user_input', result: { answers: [], cancelled: true } } } },
    ]);
    expect(rec.done).toEqual([vibeCardId(S, 'cb-a'), vibeCardId(S, 'cb-q')]);
    await session.close();
  });

  it('interrupts the turn when a denial says to', async () => {
    const { server, driver } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    await session.send('go', []);
    server.notify({ method: 'turn/started', params: { sessionId: S, turn: { id: 't-1' } } });
    server.ask(callbackRequest('cb-1') as never);
    session.respond(vibeCardId(S, 'cb-1'), { behavior: 'deny', interrupt: true });
    await Promise.resolve();
    expect(server.calls.at(-1)).toMatchObject({ method: 'turn/interrupt', params: { expectedTurnId: 't-1' } });
    await session.close();
  });

  it('refuses a callback about a session Seshboard does not run', async () => {
    const { server, driver } = setup();
    const driverSession = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    await expect(server.ask({ id: 12, method: 'callback/call', params: { callback: { callbackId: 'cb-x', sessionId: 'unknown', detail: { kind: 'approval' } } } } as never)).rejects.toThrow('No session in Seshboard');
    await driverSession.close();
  });

  it('changes the mode mid-session, and the model and effort through config/model/write', async () => {
    const { server, driver } = setup();
    const session = await driver.start({ cwd: CWD, model: 'quick', permissionMode: 'default' }, recorder().events);
    await session.setMode('acceptEdits');
    expect(server.calls.at(-1)).toEqual({ method: 'session/approvalPolicy/update', params: { sessionId: S, approvalPolicy: 'accept-edits' } });
    await session.setModel('mistral-large-latest');
    expect(server.calls.at(-1)).toEqual({ method: 'config/model/write', params: { sessionId: S, modelAlias: 'mistral-large-latest', sessionOnly: true } });
    await session.setEffort?.('low');
    // The effort goes with the model the session itself runs on (the answer's `model`), not the picker's.
    expect(server.calls.at(-1)).toEqual({ method: 'config/model/write', params: { sessionId: S, modelAlias: 'mistral-large-latest', reasoningEffort: 'low', sessionOnly: true } });
    await session.close();
  });

  it('lists the models from the catalogue, and no commands before a session runs', async () => {
    const { driver } = setup();
    const models = await driver.models();
    expect(models.map((m) => m.value)).toEqual(['mistral-large-latest', 'quick']);
    expect(await driver.commands()).toEqual([]);
  });

  describe('tools', () => {
    it('shows the session\'s servers and skills, and /compact in its commands', async () => {
      const { driver } = setup();
      const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
      const caps = await session.capabilities();
      expect(caps.live).toBe(true);
      expect(caps.mcp.map((m) => m.name)).toEqual(['seshboard', 'seshboard_x']);
      expect(caps.commands.map((c) => c.name)).toEqual(['greet']);
      expect((await session.commands()).map((c) => c.name)).toEqual(['compact', 'greet']);
      await session.close();
    });

    it('reads a folder\'s skills without a session', async () => {
      const { driver, calls } = setup();
      expect(await driver.capabilities?.(CWD)).toMatchObject({ live: false, mcp: [], commands: [{ name: 'greet' }] });
      expect(calls('skills/list')).toEqual([{ cwd: CWD }]);
    });

    it('turns a server on or off in Vibe\'s config, reconnects, and refuses Seshboard\'s own', async () => {
      const { driver, calls } = setup();
      const seshboard = { command: '/app/node', args: [], env: {} };
      const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default', mcpServers: { seshboard } }, recorder().events);
      expect((await session.capabilities()).mcp.map((m) => [m.name, m.switchable])).toEqual([['seshboard', false], ['seshboard_x', undefined]]);
      await session.mcp('echo', 'disable');
      await session.mcp('echo', 'enable');
      expect(calls('mcp/toggle')).toEqual([{ sessionId: S, name: 'echo', source: 'server', disabled: true }, { sessionId: S, name: 'echo', source: 'server', disabled: false }]);
      await expect(session.mcp('seshboard', 'disable')).rejects.toThrow(/Seshboard's own/);
      await session.mcp('echo', 'reconnect');
      expect(calls('mcp/refresh')).toEqual([{ sessionId: S }]);
      await session.close();
    });

    it('keeps the mode when Vibe refuses the change, and tells the caller', async () => {
      const { server, driver, calls } = setup();
      const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'bypassPermissions' }, recorder().events);
      server.setHandler('session/approvalPolicy/update', () => {
        throw new Error("Agent 'smart-approve' is not available.");
      });
      await expect(session.setMode('auto')).rejects.toThrow(/not available/);
      expect(calls('session/approvalPolicy/update')).toEqual([{ sessionId: S, approvalPolicy: 'smart-approve' }]);
      // A change Vibe takes goes through after a refusal.
      server.setHandler('session/approvalPolicy/update', () => ({}));
      await session.setMode('acceptEdits');
      expect(calls('session/approvalPolicy/update').at(-1)).toEqual({ sessionId: S, approvalPolicy: 'accept-edits' });
      await session.close();
    });

    it('gives /compact five minutes, and takes no message while it runs', async () => {
      const { server, driver } = setup();
      let release: () => void = () => {};
      server.setHandler('session/compact', () => new Promise((resolve) => (release = () => resolve({} as never))));
      const { events, states } = recorder();
      const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, events);
      const compact = session.send('/compact', []);
      await vi.waitFor(() => expect(server.calls.at(-1)?.method).toBe('session/compact'));
      expect(server.calls.at(-1)?.options).toEqual({ timeoutMs: 300_000 });
      await expect(session.send('hello', [])).rejects.toThrow(/compacting/);
      await expect(session.send('/compact', [])).rejects.toThrow(/compacting/);
      // A steer waits in Up next (ProviderHosts) instead of failing.
      expect(session.canSteer?.()).toBe(false);
      release();
      await compact;
      expect(states).toEqual(['running', 'idle']);
      expect(session.canSteer?.()).toBe(true);
      await session.send('hello', []);
      await session.close();
    });

    it('does not report idle when /compact ends because the session was closed', async () => {
      const { server, driver } = setup();
      let release: () => void = () => {};
      server.setHandler('session/compact', () => new Promise((resolve) => (release = () => resolve({} as never))));
      const { events, states } = recorder();
      const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, events);
      const compact = session.send('/compact', []);
      await vi.waitFor(() => expect(server.calls.at(-1)?.method).toBe('session/compact'));
      await session.close();
      release();
      await compact.catch(() => {});
      expect(states).toEqual(['running']);
    });

    it('runs /compact as session/compact with the instructions, showing running then idle, and not in a turn', async () => {
      const { driver, calls } = setup();
      const { events, states } = recorder();
      const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, events);
      await session.send('/compact keep the API notes', []);
      expect(calls('session/compact')).toEqual([{ sessionId: S, extraInstructions: 'keep the API notes' }]);
      expect(calls('turn/start')).toEqual([]);
      expect(states).toEqual(['running', 'idle']);
      await session.send('/compact', []);
      expect(calls('session/compact')[1]).toEqual({ sessionId: S });
      await session.send('hello', []);
      await expect(session.send('/compact', [])).rejects.toThrow(/Wait until/);
      await session.close();
    });
  });

  describe('ask', () => {
    const userEntry: HistoryItem = { id: 'e-user', turnId: 't1', createdAt: 1, type: 'message', role: 'user', content: [{ type: 'text', text: 'Fix the parser' }] };
    const forkState: { sourceSessionId: string; state: SessionState } = { sourceSessionId: S, state: { session: { id: 'fork-1', title: null, preview: null, cwd: CWD, createdAt: 1, updatedAt: 2, model: 'mistral-large-latest', parentSessionId: S, rootSessionId: S, archivedAt: null, tokenUsage: null }, history: [], turns: [] } };
    /** An assistant entry with its whole text, as `history/entryUpdated` leaves it. */
    const reply = (text: string): HistoryItem => ({ id: 'e-reply', turnId: 't-ask', createdAt: 2, type: 'message', role: 'assistant', generationStatus: 'completed', content: [{ type: 'text', text }] } as never);

    /** The session's turns after the first: Ask must keep them all. */
    const laterTurns: HistoryItem[] = [
      { id: 'e-reply-1', turnId: 't1', createdAt: 2, type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Done.' }] },
      { id: 'e-user-2', turnId: 't2', createdAt: 3, type: 'message', role: 'user', content: [{ type: 'text', text: 'Now the tests' }] },
      { id: 'e-reply-2', turnId: 't2', createdAt: 4, type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Added.' }] },
      { id: 'e-user-3', turnId: 't3', createdAt: 5, type: 'message', role: 'user', content: [{ type: 'text', text: 'And the docs' }] },
    ];

    function askSetup(discarded: string[] = [], { failPolicy = false } = {}) {
      const server = fakeVibeServer({
        // Typed loosely: the fake's own type only knows the read methods of `Methods`. Two pages, so the anchor is
        // looked for past the first one.
        'session/history/list': ({ page }) => ((page as { cursor?: string | null } | undefined)?.cursor === 'p2' ? { items: laterTurns.slice(2), nextCursor: null } : { items: [userEntry, ...laterTurns.slice(0, 2)], nextCursor: 'p2' }),
        'session/fork': () => forkState,
        'session/approvalPolicy/update': () => (failPolicy ? Promise.reject(new Error('unknown policy')) : {}),
        'turn/start': () => ({ turn: { id: 't-ask', sessionId: 'fork-1', status: 'in_progress', inputEntryId: 'e-in', startedAt: 3, completedAt: null, error: null } }),
        'turn/interrupt': () => ({ accepted: true }),
        'session/stop': () => ({ closed: true }),
        'callback/result': () => ({}),
        'session/list': () => ({ items: [], nextCursor: null }),
        'setup/status': () => ({ hasApiKey: true, activeCredentialSource: 'os_keyring', activeModel: 'mistral-large-latest' }),
        // As Vibe's own: what Ask sends after the fork reaches it only if the fork is attached to this connection.
      }, { oneSession: true });
      const driver = vibeDriver({ server, connect: () => server, status: async () => ({ binary: '/fake/vibe', version: '3.2.0', signedIn: true, account: 'os_keyring', login: null, problem: null }), discard: async (id) => void discarded.push(id), permissions: { request: () => null, answer: () => null } });
      return { server, driver };
    }

    it('forks the session at its last user message, asks in the fork read-only, and throws the fork away', async () => {
      const discarded: string[] = [];
      const { server, driver } = askSetup(discarded);
      const deltas: string[] = [];
      const forks: string[] = [];
      const answer = driver.ask({ sessionId: S, cwd: CWD, model: null, prompt: 'What changed here?', onText: (text) => void deltas.push('delta' in text ? text.delta : 'RESET'), onFork: (id) => void forks.push(id) });
      // The card comes back taken (Vibe wants that at once), and the reply streams in while it is being written.
      await vi.waitFor(() => expect(driver.sessions()).toContain('fork-1'));
      server.notify({ method: 'history/entryAdded', params: { sessionId: 'fork-1', entry: { ...reply('It rewrote'), generationStatus: 'in_progress' } } });
      server.notify({ method: 'history/entryAdded', params: { sessionId: 'fork-1', entry: reply('It rewrote `parse()`.') } });
      server.notify({ method: 'turn/completed', params: { sessionId: 'fork-1', turn: { id: 't-ask', sessionId: 'fork-1', status: 'completed', error: null } } });
      const result = await answer;
      expect(forks).toEqual(['fork-1']);
      expect(result).toEqual({ answer: 'It rewrote `parse()`.', spent: 0 });
      expect(deltas.join('')).toContain('rewrote');
      // The fork anchors at the last user message (on the second page), so it keeps every turn, attached on a
      // connection of its own (Vibe shuts an unattached fork down at once), in the session's folder. Vibe ignores a policy named on a fork, so none is sent there.
      expect(server.calls.find((c) => c.method === 'session/fork')!.params).toEqual({ sourceSessionId: S, entryId: 'e-user-3', attach: true, agentConfig: { cwd: CWD, disabledTools: ['write_file', 'edit'] } });
      // The fork is set to ask before the question goes out: it would otherwise run on its source's policy.
      const methods = server.calls.map((c) => c.method);
      expect(server.calls.find((c) => c.method === 'session/approvalPolicy/update')!.params).toEqual({ sessionId: 'fork-1', approvalPolicy: 'ask' });
      expect(methods.indexOf('session/approvalPolicy/update')).toBeLessThan(methods.indexOf('turn/start'));
      expect(server.calls.find((c) => c.method === 'turn/start')!.params).toMatchObject({ sessionId: 'fork-1' });
      // The fork's own connection stops it, and its folder goes to the Trash.
      expect(server.calls.some((c) => c.method === 'session/stop' && (c.params as { sessionId?: string }).sessionId === 'fork-1')).toBe(true);
      expect(discarded).toEqual(['fork-1']);
    });

    it('sends no question when Vibe refuses to make the fork ask first, and still throws the fork away', async () => {
      const discarded: string[] = [];
      const { server, driver } = askSetup(discarded, { failPolicy: true });
      const result = await driver.ask({ sessionId: S, cwd: CWD, model: null, prompt: 'What changed here?', onText: () => {}, onFork: () => {} });
      expect(result.answer).toBeNull();
      expect(result.error).toContain("Couldn't make Vibe's fork read-only");
      expect(server.calls.some((c) => c.method === 'turn/start')).toBe(false);
      expect(discarded).toEqual(['fork-1']);
    });

    it('answers its own callbacks read-only: what only reads is allowed, the rest is declined', async () => {
      const { server, driver } = askSetup();
      const pending = driver.ask({ sessionId: S, cwd: CWD, model: null, prompt: 'What changed here?', onText: () => {}, onFork: () => {} });
      await vi.waitFor(() => expect(driver.sessions()).toContain('fork-1'));
      const read = await server.ask({ id: 21, method: 'callback/call', params: { callback: { callbackId: 'cb-read', sessionId: 'fork-1', detail: { kind: 'approval', effect: { toolName: 'file_system.read_file', input: { file_path: '/work/app/a.ts' } } } } } } as never);
      expect(read).toEqual({ callbackId: 'cb-read', accepted: true });
      const write = await server.ask({ id: 22, method: 'callback/call', params: { callback: { callbackId: 'cb-write', sessionId: 'fork-1', detail: { kind: 'approval', effect: { toolName: 'file_system.edit', input: { file_path: '/work/app/a.ts' } } } } } } as never);
      expect(write).toEqual({ callbackId: 'cb-write', accepted: true });
      const asked = await server.ask({ id: 23, method: 'callback/call', params: { callback: { callbackId: 'cb-ask', sessionId: 'fork-1', detail: { kind: 'user_input', request: { questions: [{ question: 'Which one?' }] } } } } } as never);
      expect(asked).toEqual({ callbackId: 'cb-ask', accepted: true });
      const results = server.calls.filter((c) => c.method === 'callback/result').map((c) => c.params as { sessionId: string; result: { callbackId: string; output: { type: string; decision?: { type: string }; result?: { cancelled?: boolean } } } });
      expect(results).toEqual([
        { sessionId: 'fork-1', result: { callbackId: 'cb-read', output: { type: 'approval', decision: { type: 'approve' } } } },
        { sessionId: 'fork-1', result: { callbackId: 'cb-write', output: { type: 'approval', decision: { type: 'deny' } } } },
        { sessionId: 'fork-1', result: { callbackId: 'cb-ask', output: { type: 'user_input', result: { answers: [], cancelled: true } } } },
      ]);
      server.notify({ method: 'turn/completed', params: { sessionId: 'fork-1', turn: { id: 't-ask', sessionId: 'fork-1', status: 'completed', error: null } } });
      await pending;
    });

    it('looks around in a fork with the look\'s server: its tools and what only reads are allowed, the rest declined', async () => {
      const discarded: string[] = [];
      const { server, driver } = askSetup(discarded);
      forkState.state.session.tokenUsage = { inputTokens: 1_000, outputTokens: 100, totalTokens: 1_100, cachedInputTokens: 200 } as never;
      const look = { name: 'seshboard', config: { command: '/app/node', args: ['/app/seshboard-mcp.mjs'], env: { SESHBOARD_ROLE: 'look' } } };
      const pending = driver.look!({ sessionId: S, cwd: CWD, prompt: 'Look around.', server: look, tools: ['suggest', 'write_notes'], scope: NO_SCOPE, onFork: () => {} });
      await vi.waitFor(() => expect(driver.sessions()).toContain('fork-1'));
      // The server goes with the fork alone: the companion's own session keeps its `companion` role.
      expect(server.calls.find((c) => c.method === 'session/fork')!.params).toMatchObject({ agentConfig: { cwd: CWD, mcpServers: [{ transport: 'stdio', name: 'seshboard', command: '/app/node', args: ['/app/seshboard-mcp.mjs'], env: { SESHBOARD_ROLE: 'look' } }] } });
      const call = (id: number, callbackId: string, toolName: string) => server.ask({ id, method: 'callback/call', params: { callback: { callbackId, sessionId: 'fork-1', detail: { kind: 'approval', effect: { toolName, input: {} } } } } } as never);
      await call(41, 'cb-suggest', 'seshboard_suggest');
      await call(42, 'cb-start', 'seshboard_start_session');
      await call(43, 'cb-bash', 'bash');
      // Vibe 3.2.3 names an MCP tool `mcp_<alias>.<tool>` in an approval: the same rule.
      await call(44, 'cb-suggest-3-2', 'mcp_seshboard.suggest');
      await call(45, 'cb-start-3-2', 'mcp_seshboard.start_session');
      const decisions = server.calls.filter((c) => c.method === 'callback/result').map((c) => { const r = (c.params as { result: { callbackId: string; output: { decision: { type: string } } } }).result; return [r.callbackId, r.output.decision.type]; });
      expect(decisions).toEqual([['cb-suggest', 'approve'], ['cb-start', 'deny'], ['cb-bash', 'deny'], ['cb-suggest-3-2', 'approve'], ['cb-start-3-2', 'deny']]);
      server.notify({ method: 'history/entryAdded', params: { sessionId: 'fork-1', entry: reply('Two suggestions left.') } });
      // Its totals in the stats, less those it was forked with (forkState's are 1,000 in, 200 cached, 100 out).
      server.notify({ method: 'session/statsUpdated', params: { sessionId: 'fork-1', contextWindow: 128_000, stats: { contextTokens: 5_000, sessionPromptTokens: 4_000, sessionCompletionTokens: 400, sessionCachedTokens: 2_200 } } });
      server.notify({ method: 'turn/completed', params: { sessionId: 'fork-1', turn: { id: 't-ask', sessionId: 'fork-1', status: 'completed', error: null } } });
      expect(await pending).toEqual({ answer: 'Two suggestions left.', spent: 0, usage: [{ model: 'mistral-large-latest', tokens: { input: 1_000, output: 300, cacheRead: 2_000, cacheWrite: 0 } }] });
      expect(discarded).toEqual(['fork-1']);
    });

    it('says a look spent unknown tokens when Vibe reports none', async () => {
      forkState.state.session.tokenUsage = null;
      const { server, driver } = askSetup();
      const pending = driver.look!({ sessionId: S, cwd: CWD, prompt: 'Look around.', server: { name: 'seshboard', config: { command: 'node', args: [], env: {} } }, tools: ['suggest'], scope: NO_SCOPE, onFork: () => {} });
      await vi.waitFor(() => expect(driver.sessions()).toContain('fork-1'));
      server.notify({ method: 'turn/completed', params: { sessionId: 'fork-1', turn: { id: 't-ask', sessionId: 'fork-1', status: 'completed', error: null } } });
      expect((await pending).usage).toBeNull();
    });

    it("stops Ask's fork when Vibe's own config ran a tool that writes unasked, and says why", async () => {
      const { server, driver } = askSetup();
      const pending = driver.ask({ sessionId: S, cwd: CWD, model: null, prompt: 'What changed here?', onText: () => {}, onFork: () => {} });
      await vi.waitFor(() => expect(server.calls.some((c) => c.method === 'turn/start')).toBe(true));
      await Promise.resolve();
      const effect = { id: 'e-w', sessionId: 'fork-1', turnId: 't-ask', type: 'effect', title: 'file_system.bash', detail: { toolName: 'file_system.bash', kind: 'shell', input: { command: 'rm a.txt' } }, state: { status: 'completed', decision: 'execute', approvalSource: 'config' } };
      server.notify({ method: 'history/entryAdded', params: { sessionId: 'fork-1', entry: effect } } as never);
      await vi.waitFor(() => expect(server.calls.some((c) => c.method === 'turn/interrupt' && (c.params as { sessionId?: string }).sessionId === 'fork-1')).toBe(true));
      server.notify({ method: 'turn/completed', params: { sessionId: 'fork-1', turn: { id: 't-ask', sessionId: 'fork-1', status: 'completed', error: null } } });
      expect(await pending).toMatchObject({ error: 'Vibe ran Bash without asking (its own config allows it), so this turn was stopped.' });
    });

    it.each([
      ['fails', riskyRepo, 'Vibe ran Bash without asking (its own config allows it), so this turn was stopped.'],
      ['answers', plainRepo, undefined],
    ])('waits with the answer for the check of an unasked git read, and %s by what it finds', async (_, repo, error) => {
      const { server, driver } = askSetup();
      const pending = driver.ask({ sessionId: S, cwd: repo(), model: null, prompt: 'What changed here?', onText: () => {}, onFork: () => {} });
      await vi.waitFor(() => expect(server.calls.some((c) => c.method === 'turn/start')).toBe(true));
      await Promise.resolve();
      server.notify(ranGit('fork-1', 't-ask'));
      server.notify(ranGit('fork-1', 't-ask', 'ls'));
      server.notify({ method: 'turn/completed', params: { sessionId: 'fork-1', turn: { id: 't-ask', sessionId: 'fork-1', status: 'completed', error: null } } });
      expect((await pending).error).toBe(error);
    });

    it('interrupts a fork that takes too long, and says so', async () => {
      vi.useFakeTimers();
      try {
        const { server, driver } = askSetup();
        const pending = driver.ask({ sessionId: S, cwd: CWD, model: null, prompt: 'What changed here?', onText: () => {}, onFork: () => {} });
        await vi.waitFor(() => expect(driver.sessions()).toContain('fork-1'));
        // Nothing answers the turn: when the timer is up, the fork is interrupted and the question failed, not hung.
        await vi.advanceTimersByTimeAsync(ASK_TIMEOUT_MS + 1);
        expect(await pending).toEqual({ answer: null, error: 'Vibe took too long to answer', spent: 0 });
        expect(server.calls.some((c) => c.method === 'turn/interrupt' && (c.params as { sessionId?: string }).sessionId === 'fork-1')).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('runs each session on a connection of its own, so a second session leaves the first one running', async () => {
    // As Vibe's own app-server: one session attached per connection, and a start there would shut the first down.
    const handlers = {
      'session/start': () => state(S),
      'session/resume': ({ sessionId }: { sessionId: string }) => state(sessionId),
      'session/context/read': () => ({ breakdown: { contextWindow: 0, usedTokens: 0, measured: true } }),
      'turn/start': ({ sessionId }: { sessionId: string }) => ({ turn: { id: `t-${sessionId}`, sessionId, status: 'in_progress', inputEntryId: 'e-in', startedAt: 3, completedAt: null, error: null } }),
      'turn/interrupt': () => ({ accepted: true }),
      'session/stop': () => ({ closed: true }),
    };
    const conns: FakeVibeServer[] = [];
    const driver = vibeDriver({
      server: fakeVibeServer({}),
      connect: () => {
        const conn = fakeVibeServer(handlers as never, { oneSession: true });
        conns.push(conn);
        return conn;
      },
      status: async () => ({ binary: '/fake/vibe', version: '3.2.0', signedIn: true, account: null, login: null, problem: null }),
    });
    const first = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    await first.send('go', []);
    conns[0]!.notify({ method: 'turn/started', params: { sessionId: S, turn: { id: 't-1' } } });
    const second = await driver.start({ cwd: CWD, model: null, permissionMode: 'default', resume: OTHER }, recorder().events);
    expect(conns).toHaveLength(2);
    // The first session still answers on its own connection.
    await expect(first.send('and more', [])).resolves.toBeTruthy();
    expect(driver.sessions()).toEqual(new Set([S, OTHER]));
    await first.close();
    // Close stops the turn and the session on its own connection, and ends that connection's process.
    expect(conns[0]!.calls.map((c) => c.method)).toEqual(expect.arrayContaining(['turn/interrupt', 'session/stop']));
    expect(conns[0]!.disposed).toBe(1);
    expect(conns[1]!.calls.some((c) => c.method === 'session/stop')).toBe(false);
    await second.close();
    expect(conns[1]!.calls.at(-1)).toEqual({ method: 'session/stop', params: { sessionId: OTHER } });
    expect(conns[1]!.disposed).toBe(1);
  });

  it('keeps the last list and says so when the process goes, and resumes it on the next message', async () => {
    const { server, driver } = setup();
    const rec = recorder();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, rec.events);
    server.exit();
    expect(rec.states).toEqual(['error: Vibe stopped. Send a message to continue the session.']);
    // The next message opens it again, in the fresh process.
    await session.send('again', []);
    expect(server.calls.filter((c) => c.method === 'session/resume')).toHaveLength(1);
    await session.close();
  });

  /** A session whose process went, on a server that takes one turn at a time, as Vibe does. */
  const crashedSession = async () => {
    const { server, driver, calls } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    let turns = 0;
    server.setHandler('turn/start', async () => {
      if (turns++) throw new Error('The local Session already has an active Turn');
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { turn: { id: 't-1', sessionId: S, status: 'in_progress', inputEntryId: 'e-1', startedAt: 3, completedAt: null, error: null } } as never;
    });
    server.exit();
    return { server, session, calls };
  };

  it('resumes once for two messages sent after a crash, and the second joins the turn of the first', async () => {
    const { session, calls, server } = await crashedSession();
    const ids = await Promise.all([session.send('one', []), session.send('two', [], true), session.send('three', [], true)]);
    expect(ids).toEqual(['t-1~e-1', 't-1~steer', 't-1~steer']);
    expect(calls('session/resume')).toHaveLength(1);
    expect(calls('turn/start')).toMatchObject([{ message: [{ text: 'one' }] }]);
    expect(calls('turn/steer')).toMatchObject([{ expectedTurnId: 't-1', message: [{ text: 'two' }] }, { expectedTurnId: 't-1', message: [{ text: 'three' }] }]);
    await session.close();
    expect(server.holds()).toBe(0);
  });

  it('waits for a resume that is almost done: a message sent while the context is read goes after it', async () => {
    const { session, calls, server } = await crashedSession();
    let read = () => {};
    server.setHandler('session/context/read', () => new Promise((resolve) => (read = () => resolve({ breakdown: { contextWindow: 1, usedTokens: 1, measured: true } } as never))));
    const first = session.send('one', []);
    await vi.waitFor(() => expect(calls('session/context/read')).toHaveLength(2));
    const second = session.send('two', [], true);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(calls('turn/start')).toHaveLength(0);
    read();
    expect(await Promise.all([first, second])).toEqual(['t-1~e-1', 't-1~steer']);
    expect(calls('session/resume')).toHaveLength(1);
    await session.close();
  });

  /** What Vibe answers for a session it opened with this policy. */
  const openedWith = (policy: string) => ({ state: { ...state(S).state, session: { ...state(S).state.session, approvalPolicy: { name: policy } } } }) as never;

  it('has the mode you pick while it opens a crashed session again before the message, not the one it opened with', async () => {
    const { server, driver } = setup();
    const { events, modes } = recorder();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'bypassPermissions' }, events);
    server.exit();
    let opened = () => {};
    server.setHandler('session/resume', ({ agentConfig }) => new Promise((resolve) => (opened = () => resolve(openedWith((agentConfig as { approvalPolicy: string }).approvalPolicy)))));
    const sent = session.send('one', []);
    await vi.waitFor(() => expect(server.calls.at(-1)?.method).toBe('session/resume'));
    await session.setMode('default');
    opened();
    await sent;
    const after = server.calls.slice(server.calls.findIndex((c) => c.method === 'session/resume') + 1).map((c) => c.method);
    expect(after.slice(0, 1)).toEqual(['session/approvalPolicy/update']);
    expect(server.calls.find((c) => c.method === 'session/approvalPolicy/update')!.params).toEqual({ sessionId: S, approvalPolicy: 'ask' });
    expect(after.at(-1)).toBe('turn/start');
    expect(modes).toEqual([]);
    await session.close();
  });

  it('has the last one before the message when you pick another while Vibe takes the first', async () => {
    const { server, driver, calls } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'bypassPermissions' }, recorder().events);
    server.exit();
    server.setHandler('session/resume', async () => (await session.setMode('acceptEdits'), state(S) as never));
    server.setHandler('session/approvalPolicy/update', async ({ approvalPolicy }) => {
      if (approvalPolicy === 'accept-edits') await session.setMode('default');
      return {};
    });
    await session.send('one', []);
    expect(calls('session/approvalPolicy/update').map((c) => (c as { approvalPolicy: string }).approvalPolicy)).toEqual(['accept-edits', 'ask']);
    expect(server.calls.at(-1)?.method).toBe('turn/start');
    await session.close();
  });

  it('sends nothing when it refuses that mode, and opens in it for the next message', async () => {
    const { server, driver, calls } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'bypassPermissions' }, recorder().events);
    server.exit();
    server.setHandler('session/resume', async () => (await session.setMode('default'), state(S) as never));
    server.setHandler('session/approvalPolicy/update', () => Promise.reject(new Error('unknown policy')));
    await expect(session.send('one', [])).rejects.toThrow('unknown policy');
    expect(calls('turn/start')).toEqual([]);
    server.setHandler('session/resume', () => state(S) as never);
    await session.send('one', []);
    expect(calls('session/resume').at(-1)).toMatchObject({ agentConfig: { approvalPolicy: 'ask' } });
    await session.close();
  });

  it('has the model and the effort you pick after a crash before the next message', async () => {
    const { session, server, calls } = await crashedSession();
    await session.setModel('quick');
    await session.setEffort!('high');
    expect(calls('config/model/write')).toEqual([]);
    await session.send('one', []);
    expect(calls('config/model/write')).toEqual([{ sessionId: S, modelAlias: 'quick', sessionOnly: true }, { sessionId: S, modelAlias: 'quick', reasoningEffort: 'high', sessionOnly: true }]);
    expect(server.calls.at(-1)?.method).toBe('turn/start');
    await session.close();
  });

  it('shares the resume between a message and a rewind', async () => {
    const { session, calls } = await crashedSession();
    await Promise.all([session.rewind!('t-1~e-1', true), session.send('one', [])]);
    expect(calls('session/resume')).toHaveLength(1);
    await session.close();
  });

  it('fails every message that waited for a resume that failed, and resumes again for the next one', async () => {
    const { session, calls, server } = await crashedSession();
    server.setHandler('session/resume', () => Promise.reject(new Error('no network')));
    const sent = await Promise.allSettled([session.send('one', []), session.send('two', [], true)]);
    expect(sent.map((s) => s.status)).toEqual(['rejected', 'rejected']);
    expect(calls('session/resume')).toHaveLength(1);
    server.setHandler('session/resume', ({ sessionId }) => state(sessionId));
    expect(await session.send('one', [])).toBe('t-1~e-1');
    expect(calls('session/resume')).toHaveLength(2);
    await session.close();
  });

  /** A running session whose `turn/start` waits for `answer` or `fail`, on a server that ends a turn at its interrupt. */
  const slowStart = async () => {
    const { driver, server, calls } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    const starts: Array<{ answer(): void; fail(error: Error): void }> = [];
    let active: string | null = null;
    server.setHandler('turn/start', () => {
      const id = `t-${starts.length + 1}`;
      return new Promise((resolve, reject) => {
        starts.push({ answer: () => ((active = id), resolve({ turn: { id, sessionId: S, status: 'in_progress', inputEntryId: 'e', startedAt: 3, completedAt: null, error: null } } as never)), fail: reject });
      });
    });
    server.setHandler('turn/interrupt', () => ((active = null), { accepted: true }) as never);
    server.setHandler('turn/steer', ({ expectedTurnId }) => (expectedTurnId === active ? ({ accepted: true } as never) : Promise.reject(notActive())));
    return { server, session, calls, starts };
  };

  it('fails the messages that waited with the turn they waited for, and starts none for them', async () => {
    const { session, calls, starts } = await slowStart();
    const sent = Promise.allSettled([session.send('one', []), session.send('two', [], true), session.send('three', [], true)]);
    await vi.waitFor(() => expect(starts).toHaveLength(1));
    starts[0]!.fail(new Error('refused'));
    expect(await sent).toMatchObject(Array(3).fill({ status: 'rejected', reason: { message: 'refused' } }));
    expect(calls('turn/start')).toHaveLength(1);
    // The next message starts a turn as usual.
    const next = session.send('four', []);
    await vi.waitFor(() => expect(starts).toHaveLength(2));
    starts[1]!.answer();
    expect(await next).toBe('t-2~e');
    await session.close();
  });

  it('starts nothing after a Stop for a message that waited for the turn it stopped', async () => {
    const { session, calls, starts } = await slowStart();
    const sent = Promise.allSettled([session.send('one', []), session.send('two', [], true)]);
    await vi.waitFor(() => expect(starts).toHaveLength(1));
    await session.interrupt();
    starts[0]!.answer();
    expect(await sent).toMatchObject([{ value: 't-1~e' }, { reason: { message: expect.stringContaining('was stopped before') } }]);
    expect(calls('turn/interrupt')).toMatchObject([{ expectedTurnId: 't-1' }]);
    expect(calls('turn/start')).toHaveLength(1);
    await session.close();
  });

  it.each<[string, (session: DriverSession) => unknown]>([
    ['a Stop', (session) => session.interrupt()],
    ['a Deny that stops', (session) => session.respond(vibeCardId(S, 'cb-1'), { behavior: 'deny', interrupt: true })],
  ])('starts no turn after %s for a message on its way into the turn it stopped', async (_, stop) => {
    const { server, session, calls, starts } = await slowStart();
    const first = session.send('one', []);
    await vi.waitFor(() => expect(starts).toHaveLength(1));
    starts[0]!.answer();
    await first;
    await server.ask(callbackRequest('cb-1') as never);
    let refuse = () => {};
    server.setHandler('turn/steer', () => new Promise((_resolve, reject) => (refuse = () => reject(notActive()))));
    const second = session.send('two', [], true).catch((error: Error) => error.message);
    await vi.waitFor(() => expect(calls('turn/steer')).toHaveLength(1));
    void stop(session);
    expect(calls('turn/interrupt')).toHaveLength(1);
    refuse();
    expect(await Promise.race([second, vi.waitFor(() => (expect(starts).toHaveLength(2), 'started a turn'))])).toMatch(/was stopped before/);
    await session.close();
  });

  it('stops a turn that Vibe starts late, after its request timed out', async () => {
    const { server, session, calls, starts } = await slowStart();
    const first = session.send('one', []).catch((error: Error) => error.message);
    await vi.waitFor(() => expect(starts).toHaveLength(1));
    await session.interrupt();
    starts[0]!.fail(new Error('timed out'));
    expect(await first).toBe('timed out');
    server.notify({ method: 'turn/started', params: { sessionId: S, turn: { id: 't-1' } } });
    expect(calls('turn/interrupt')).toMatchObject([{ expectedTurnId: 't-1' }]);
    await session.close();
  });

  it('does not stop the next message with a Stop for a turn that never started', async () => {
    const { session, calls, starts } = await slowStart();
    const first = session.send('one', []).catch((error: Error) => error.message);
    await vi.waitFor(() => expect(starts).toHaveLength(1));
    await session.interrupt();
    starts[0]!.fail(new Error('timed out'));
    expect(await first).toBe('timed out');
    const next = session.send('two', []);
    await vi.waitFor(() => expect(starts).toHaveLength(2));
    starts[1]!.answer();
    expect(await next).toBe('t-2~e');
    expect(calls('turn/interrupt')).toHaveLength(0);
    await session.close();
  });

  it('keeps a message sent after a crash waiting while the turn before still starts', async () => {
    const { server, session, calls, starts } = await slowStart();
    const first = session.send('one', []).catch((error: Error) => error.message);
    await vi.waitFor(() => expect(starts).toHaveLength(1));
    server.exit();
    const second = session.send('two', [], true).catch((error: Error) => error.message);
    await vi.waitFor(() => expect(calls('session/resume')).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(calls('turn/start')).toHaveLength(1);
    starts[0]!.fail(new Error('gone'));
    expect(await Promise.all([first, second])).toEqual(['gone', 'gone']);
    await session.close();
  });

  it('sends nothing and stays closed when the session closes during the resume', async () => {
    const { server, driver, calls } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    server.exit();
    let read = () => {};
    server.setHandler('session/context/read', () => new Promise((resolve) => (read = () => resolve({ breakdown: { contextWindow: 1, usedTokens: 1, measured: true } } as never))));
    const sent = session.send('one', []).catch((error: Error) => error.message);
    await vi.waitFor(() => expect(calls('session/context/read')).toHaveLength(2));
    await session.close();
    read();
    expect(await sent).toBe('This Vibe session was closed');
    expect(calls('turn/start')).toHaveLength(0);
    expect([...driver.sessions()]).toEqual([]);
    expect(server.holds()).toBe(0);
  });

  it('does not open a closed session again for a rewind', async () => {
    const { server, driver, calls } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    await session.close();
    await expect(session.rewind!('t-1~e-1', true)).rejects.toThrow('This Vibe session was closed');
    expect(calls('session/resume')).toHaveLength(0);
    expect(server.holds()).toBe(0);
  });

  it('refuses a message that shared its resume with a /compact', async () => {
    const { server, session, calls } = await crashedSession();
    let done = () => {};
    server.setHandler('session/compact', () => new Promise((resolve) => (done = () => resolve({ summary: 's', state: state(S).state, sessionLog: {} } as never))));
    const compact = session.send('/compact', []);
    await expect(session.send('two', [], true)).rejects.toThrow(COMPACTING);
    expect(calls('turn/start')).toHaveLength(0);
    done();
    await compact;
    await session.close();
  });

  it('sends nothing more for a message that waited when the session closes', async () => {
    const { session, calls, starts } = await slowStart();
    const sent = Promise.allSettled([session.send('one', []), session.send('two', [], true)]);
    await vi.waitFor(() => expect(starts).toHaveLength(1));
    await session.close();
    starts[0]!.answer();
    expect(await sent).toMatchObject([{ value: 't-1~e' }, { reason: { message: 'This Vibe session was closed' } }]);
    expect(calls('turn/steer')).toHaveLength(0);
    expect(calls('turn/start')).toHaveLength(1);
    expect(calls('session/resume')).toHaveLength(0);
  });

  it('surfaces a failed start as the error it is, with nothing left held', async () => {
    const { server, driver } = setup({ failStart: new Error('No API key found. Run `vibe --setup`.') });
    await expect(driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events)).rejects.toThrow('No API key found');
    expect(server.holds()).toBe(0);
  });

  it('renames a running session in Vibe', async () => {
    const { server, driver } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    await session.rename!('A better name');
    expect(server.calls.at(-1)).toEqual({ method: 'session/rename', params: { sessionId: S, title: 'A better name' } });
    await session.close();
  });

  it('rewinds at a message: what would be restored first, then the message and its files, in place', async () => {
    const { server, driver } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    // The dry run says what would change, without dropping anything.
    const preview = await session.rewind!('t-9~e-9', true);
    expect(preview).toEqual({ canRewind: true, error: null, files: ['/work/app/a.ts'], insertions: 0, deletions: 0 });
    expect(server.calls.at(-1)).toEqual({ method: 'session/rewind/read', params: { sessionId: S, entryId: 'e-9' } });
    // The rewind drops the message and restores the files; nothing failed.
    const done = await session.rewind!('t-9~e-9', false);
    expect(done).toEqual({ canRewind: true, error: null, files: ['/work/app/a.ts'], insertions: 0, deletions: 0 });
    // Background processes are the person's (a dev server): the rewind never stops them by itself.
    expect(server.calls.at(-1)).toEqual({ method: 'session/rewind', params: { sessionId: S, entryId: 'e-9', restoreFiles: true, inplace: true } });
    // A restore that fails is the error the card shows.
    server.setHandler?.('session/rewind', () => ({ message: 'prompt', restoreErrors: ['/work/app/a.ts could not be restored'], restoredPaths: [], state: state(S).state, sessionLog: {} }));
    const failed = await session.rewind!('t-9~e-9', false);
    expect(failed.canRewind).toBe(true);
    expect(failed.error).toBe('/work/app/a.ts could not be restored');
    await session.close();
  });

  it('says plainly that background processes must be stopped first, when Vibe refuses the rewind for them', async () => {
    const { server, driver } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    server.setHandler('session/rewind', () => Promise.reject(new VibeServerError('Vibe session/rewind: Cannot rewind while background processes are running.', 'rpc', -32009, { harnessCode: 'background_processes_running', reason: 'background_processes_running', details: { processes: [] } })));
    expect(await session.rewind!('t-9~e-9', false)).toEqual({ canRewind: false, error: 'Vibe is running background processes. Stop them first, then rewind.', files: [], insertions: 0, deletions: 0 });
    // Another refusal is still an error.
    server.setHandler('session/rewind', () => Promise.reject(new VibeServerError('Vibe session/rewind: nope', 'rpc', -32000, { reason: 'something_else' })));
    await expect(session.rewind!('t-9~e-9', false)).rejects.toThrow(/nope/);
    await session.close();
  });

  it('refuses a rewind while its turn runs', async () => {
    const { server, driver } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    await session.send('go', []);
    server.notify({ method: 'turn/started', params: { sessionId: S, turn: { id: 't-1' } } });
    const refused = await session.rewind!('t-1~e-in', false);
    expect(refused.canRewind).toBe(false);
    expect(refused.error).toBe('Wait until it finishes, then rewind.');
    await session.close();
  });

  it('lets go of every session on dispose', async () => {
    const { server, driver } = setup();
    const session = await driver.start({ cwd: CWD, model: null, permissionMode: 'default' }, recorder().events);
    await driver.dispose();
    expect(server.holds()).toBe(0);
    expect(session).toBeDefined();
  });
});
