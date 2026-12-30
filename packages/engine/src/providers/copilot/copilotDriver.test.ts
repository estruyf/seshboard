import { NO_SCOPE } from '../../companions/lookGuard.ts';
import { sourceTools } from '@seshboard/protocol';
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { BackgroundTask, PermissionRequest, StreamDelta } from '@seshboard/protocol';
import { vi } from 'vitest';
import type { RawSessionMessage } from '../../claude/transcript.ts';
import type { DriverEvents } from '../provider.ts';
import { copilotCandidates, npmCopilot, parseCopilotVersion } from './copilotBinary.ts';
import { copilotDriver, PICK_TIMEOUT_MS, MCP_TOOLS_TIMEOUT_MS, premiumQuota, SESHBOARD_CLIENT, startProblem, TAKE_BACK_MS, type CopilotDriver, type CopilotSdkClient, type CopilotSdkSession, type CopilotSessionOptions, type CreateCopilotClient } from './copilotDriver.ts';
import type { CopilotTask } from './copilotActions.ts';
import type { CopilotEvent } from './copilotEvents.ts';
import type { CopilotAutoTier } from './copilotFusion.ts';
import { commandList, commandOutcome, parseCommand } from './copilotCommands.ts';
import { toCopilotDecision, toPermissionRequest } from './copilotPermissions.ts';
import { sdkCopilotClient } from './copilotSdk.ts';
import { plainRepo, promisesSettled } from '../../system/testing.ts';

/** A Copilot SDK that plays back events as the real one would, and records what it was asked. */
function fakeSdk(auth: { isAuthenticated: boolean; statusMessage?: string; login?: string } = { isAuthenticated: true, statusMessage: 'octocat (via gh)', login: 'octocat' }) {
  const calls: string[] = [];
  let handler: ((event: CopilotEvent) => void) | undefined;
  let options: CopilotSessionOptions | undefined;
  /** The approval mode the runtime says it applied: what was asked, unless a test says otherwise. */
  const permission: { applied?: { success: boolean; mode: string } } = {};
  /** A mode the runtime refuses at the start (`rpc.mode.set` throws once), after moving to `moved` when set. */
  const failing: { mode?: string; moved?: string } = {};
  const session: CopilotSdkSession = {
    sessionId: 'c0ffee00-0000-4000-8000-000000000001',
    permissionMode: () => permission.applied ?? (options?.permissionMode ? { success: true, mode: options.permissionMode } : undefined),
    on: (h) => ((handler = h), () => (handler = undefined)),
    send: async ({ prompt, attachments }) => (calls.push(`send:${prompt}:${attachments?.length ?? 0}`), 'm1'),
    abort: async () => void calls.push('abort'),
    setModel: async (model, o) => void calls.push(`model:${model}${o?.reasoningEffort ? `:${o.reasoningEffort}` : ''}${o && 'autoTier' in o ? `:tier=${o.autoTier}` : ''}${o?.fusionTier ? `:fusion=${o.fusionTier}` : ''}`),
    disconnect: async () => void calls.push('disconnect'),
    rpc: {
      mode: {
        set: async ({ mode }) => {
          if (failing.mode === mode) {
            failing.mode = undefined;
            if (failing.moved) handler?.({ type: 'session.mode_changed', data: { newMode: failing.moved } });
            throw new Error('No such mode');
          }
          calls.push(`mode:${mode}`);
          // Copilot says the mode changed before it answers.
          handler?.({ type: 'session.mode_changed', data: { newMode: mode } });
        },
      },
      commands: {
        list: async () => (calls.push('commands:list'), { commands: [{ name: 'compact', description: 'Compact the conversation' }, { name: 'review', description: 'Review', input: { hint: '[path]' } }, { name: 'model', description: 'Pick a model' }, ...extraCommands] }),
        invoke: async ({ name, input }) => (calls.push(`invoke:${name}:${input ?? ''}`), name === 'review' ? { kind: 'agent-prompt', prompt: `Review ${input}`, displayPrompt: 'Review' } : { kind: 'completed', message: 'Compacted.' }),
      },
      mcp: {
        list: async () => ({ servers: mcpServers }),
        enable: async ({ serverName }) => void calls.push(`mcp:enable:${serverName}`),
        disable: async ({ serverName }) => void calls.push(`mcp:disable:${serverName}`),
        restartServer: async ({ serverName }) => void calls.push(`mcp:restart:${serverName}`),
        listTools: async ({ serverName }) => (calls.push(`mcp:tools:${serverName}`), hang.has(serverName) ? new Promise<never>(() => {}) : { tools: [{ name: 'refresh', annotations: { readOnlyHint: true } }, { name: 'internal', _meta: { ui: { visibility: ['model'] } } }, { title: 'no name' }] }),
        apps: {
          readResource: async ({ serverName, uri }) => (calls.push(`app:read:${serverName}:${uri}`), { contents: [{ uri, mimeType: 'text/html;profile=mcp-app', text: '<p>live</p>' }] }),
          listTools: async ({ serverName, originServerName }) => (calls.push(`app:tools:${serverName}:${originServerName}`), { tools: [{ name: 'refresh', annotations: { readOnlyHint: true } }, { title: 'no name' }] }),
          callTool: async ({ serverName, toolName, arguments: args, originServerName }) => (calls.push(`app:call:${serverName}:${toolName}:${JSON.stringify(args)}:${originServerName}`), { content: [{ type: 'text', text: 'ok' }] }),
        },
      },
      skills: { reload: async () => (calls.push('skills:reload'), {}), list: async () => ({ skills: [{ name: 'deploy', description: 'Ship it', source: 'project' }, { name: 'github-pr-media', source: 'builtin' }] }) },
      agent: { list: async () => ({ agents: [{ name: 'reviewer', description: 'Reviews code' }] }) },
      plugins: { list: async () => ({ plugins: [{ name: 'docs-helper', marketplace: 'acme', version: '1.2.0', enabled: true, rootPath: '/p/docs-helper' }, { name: 'off', marketplace: 'acme', enabled: false }, { name: 'core', source: 'builtin', enabled: true }] }) },
      options: { update: async (params) => void calls.push(`options:${JSON.stringify(params)}`) },
      name: { set: async ({ name }) => void calls.push(`name:${name}`) },
      queue: { withdrawMessage: async ({ messageId, expectedPrompt }) => (calls.push(`withdraw:${messageId}:${expectedPrompt}`), { removed: true }) },
      history: {
        listRewindPoints: async () => rewind.points,
        previewRewind: async ({ eventId }) => (calls.push(`preview:${eventId}`), { available: true, files: [{ path: '/work/demo/a.ts', linesAdded: 2, linesRemoved: 5 }] }),
        rewind: async ({ eventId, mode }) => (calls.push(`rewind:${eventId}:${mode}`), rewind.outcome),
      },
      tasks: {
        list: async () => ({ tasks: tasks.list }),
        cancel: async ({ id }) => (calls.push(`cancel:${id}`), { cancelled: true }),
      },
    },
  };
  const rewind: { points: { fileChangeTrackingEnabled: boolean; unavailableReason?: string; points: Array<{ eventId: string }> }; outcome: { outcome: string; restoredFiles: string[]; error?: string } } = {
    points: { fileChangeTrackingEnabled: true, points: [{ eventId: 'u1' }] },
    outcome: { outcome: 'success', restoredFiles: ['/work/demo/a.ts'] },
  };
  const mcpServers: Array<{ name: string; displayName?: string; status: string; source?: string; error?: string }> = [{ name: 'github', displayName: 'GitHub MCP Server', status: 'connected', source: 'user' }, { name: 'docs', status: 'stopped', error: 'Exited' }];
  /** MCP servers whose `listTools` never answers. */
  const hang = new Set<string>();
  const tasks: { list: CopilotTask[] } = { list: [] };
  /** Commands the runtime has beyond its built-in ones: a skill or plugin installed during the session. */
  const extraCommands: Array<{ name: string; description: string }> = [];
  const pages: Array<{ events: CopilotEvent[]; cursor: string; hasMore: boolean; cursorStatus: string }> = [];
  const reads: Array<string | undefined> = [];
  /** Auto's routing preferences the runtime lists (none: a runtime without them). */
  const auto: { tiers?: CopilotAutoTier[]; models?: Array<{ id: string; name: string; policy?: { state: string } }> } = {};
  const client: CopilotSdkClient = {
    start: async () => void calls.push('start'),
    stop: async () => void calls.push('stop'),
    getAuthStatus: async () => auth,
    listModels: async () => [{ id: 'gpt-5-mini', name: 'GPT-5 mini', capabilities: { supports: { reasoningEffort: true } }, supportedReasoningEfforts: ['low', 'medium', 'high', 'turbo'], defaultReasoningEffort: 'medium' }],
    createSession: async (o) => ((options = o), calls.push(`create:${o.workingDirectory}:${o.model ?? '-'}`), session),
    resumeSession: async (id, o) => ((options = o), calls.push(`resume:${id}`), session),
    deleteSession: async (id) => void calls.push(`delete:${id}`),
    rpc: {
      models: { list: async () => ({ ...(auto.tiers ? { auto: { tiers: auto.tiers } } : {}), ...(auto.models ? { models: auto.models } : {}) }) },
      sessions: {
        fork: async ({ sessionId, toEventId }) => (calls.push(`fork:${sessionId}:${toEventId ?? '-'}`), { sessionId: 'f0' }),
        readPersistedEvents: async ({ cursor }) => (reads.push(cursor), pages.shift()!),
        checkInUse: async ({ sessionIds }) => ({ inUse: sessionIds.filter((id) => id.startsWith('busy')) }),
      },
    },
  };
  const created: Array<{ cliPath: string }> = [];
  const createClient: CreateCopilotClient = async (o) => (created.push(o), client);
  const noListTools = () => (session.rpc.mcp.listTools = async () => Promise.reject(new Error('Unhandled method session.mcp.listTools')));
  /** A runtime that has no such method at all. */
  const missingListTools = () => void delete session.rpc.mcp.listTools;
  return { session, calls, created, createClient, emit: (event: CopilotEvent) => handler?.(event), mcpServers, hang, missingListTools, options: () => options!, rewind, tasks, extraCommands, pages, reads, auto, permission, failing, noListTools };
}

function recorder() {
  const log = { stream: [] as Array<Omit<StreamDelta, 'sessionId'>>, messages: [] as RawSessionMessage[], states: [] as string[], permissions: [] as Array<Omit<PermissionRequest, 'sessionId'>>, done: [] as string[], usage: [] as unknown[], models: [] as string[], tasks: [] as BackgroundTask[][], modes: [] as string[], compacting: [] as boolean[], retries: [] as Array<unknown>, steps: [] as Array<unknown>, suggestions: [] as Array<string | null> };
  const events: DriverEvents = {
    stream: (d) => log.stream.push(d),
    messages: (m) => log.messages.push(...m),
    state: (s, e) => log.states.push(e ? `${s}:${e}` : s),
    permission: (r) => log.permissions.push(r),
    permissionDone: (id) => log.done.push(id),
    usage: (u) => log.usage.push(u),
    model: (m) => log.models.push(m),
    tasks: (t) => log.tasks.push(t),
    mode: (m) => log.modes.push(m),
    compacting: (on) => log.compacting.push(on),
    apiRetry: (r) => log.retries.push(r),
    step: (s) => log.steps.push(s),
    suggestion: (t) => log.suggestions.push(t),
    limit: (stop) => log.states.push(`limit:${stop.kind}:${stop.resetsAt}:${stop.resumes}`),
  };
  return { log, events };
}

const binary = async () => ({ path: '/usr/local/bin/copilot', version: '1.0.90' });
const env = async () => ({ PATH: '/usr/bin' });

describe('copilotDriver', () => {
  it("hands a companion's chat its turn's note with a tool's result, never in a subagent; any other session has no hook", async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    expect(driver.turnNotes).toBe(true);
    await driver.start({ cwd: '/w', model: null, permissionMode: 'default' }, recorder().events);
    expect(sdk.options().hooks).toBeUndefined();
    let note: string | null = null;
    await driver.start({ cwd: '/w', model: null, permissionMode: 'default', turnNote: () => note }, recorder().events);
    const { onPostToolUse, onPostToolUseFailure } = sdk.options().hooks!;
    expect(onPostToolUse({})).toBeUndefined();
    note = 'Answer now.';
    expect(onPostToolUse({ agentId: 'sub' })).toBeUndefined();
    expect(onPostToolUse({})).toEqual({ additionalContext: 'Answer now.' });
    expect(onPostToolUseFailure({})).toEqual({ additionalContext: 'Answer now.' });
  });

  it('gives a session the personal memory: in its system message, and reads and writes in its folder answered by Seshboard', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    await driver.start({ cwd: '/work/demo', model: null, permissionMode: 'default', personalMemory: { text: '## Personal memory', dir: '/m' } }, recorder().events);
    expect(sdk.options().systemMessage).toEqual({ mode: 'append', content: '## Personal memory' });
    await expect(sdk.options().onPermissionRequest({ kind: 'write', fileName: '/m/new.md' }, { sessionId: 's' })).resolves.toEqual({ kind: 'approve-once' });
    await expect(sdk.options().onPermissionRequest({ kind: 'read', path: '/m/MEMORY.md' }, { sessionId: 's' })).resolves.toEqual({ kind: 'approve-once' });
    // Outside the folder, or climbing out of it, asks as before.
    let asked = false;
    void sdk.options().onPermissionRequest({ kind: 'write', fileName: '/m/../etc/x' }, { sessionId: 's' }).then(() => (asked = true));
    void sdk.options().onPermissionRequest({ kind: 'shell', fullCommandText: 'rm -rf /m' }, { sessionId: 's' }).then(() => (asked = true));
    await new Promise((r) => setTimeout(r, 10));
    expect(asked).toBe(false);
  });

  it("says the account's quota is used up before the failure, with nothing to resume by itself; a rate limit or any other error is none", async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const { log, events } = recorder();
    const session = await driver.start({ cwd: '/work/demo', model: null, permissionMode: 'default' }, events);
    await session.send('Go', []);
    sdk.emit({ type: 'session.error', data: { errorType: 'quota', statusCode: 402, message: 'You have no quota left' } });
    expect(log.states.slice(-2)).toEqual(['limit:premium_requests:null:false', 'error:You have no quota left']);
    for (const errorType of ['rate_limit', 'authentication', 'query']) sdk.emit({ type: 'session.error', data: { errorType, message: 'Nope' } });
    expect(log.states.filter((s) => s.startsWith('limit:'))).toHaveLength(1);
  });

  it('counts a quota error with a code only for the two quota codes, and the weekly rate limit as a limit that waits for you', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const { log, events } = recorder();
    const session = await driver.start({ cwd: '/work/demo', model: null, permissionMode: 'default' }, events);
    await session.send('Go', []);
    const fail = (errorType: string, errorCode: string | undefined) => sdk.emit({ type: 'session.error', data: { errorType, errorCode, message: `E ${errorCode}` } });
    for (const code of ['billing_not_configured', 'something_else']) fail('quota', code);
    fail('rate_limit', 'rate_limited');
    expect(log.states.filter((s) => s.startsWith('limit:'))).toEqual([]);
    fail('quota', 'quota_exceeded');
    fail('quota', 'session_quota_exceeded');
    fail('rate_limit', 'user_weekly_rate_limited');
    expect(log.states.filter((s) => s.startsWith('limit:'))).toEqual(['limit:premium_requests:null:false', 'limit:premium_requests:null:false', 'limit:weekly_rate_limit:null:false']);
  });

  describe('when the environment changes', () => {
    const count = (calls: string[], call: string) => calls.filter((c) => c === call).length;

    it('stops a runtime nothing uses, and starts the next in the new environment', async () => {
      const sdk = fakeSdk();
      let path = '/old';
      const driver = copilotDriver({ binary, env: async () => ({ PATH: path }), createClient: sdk.createClient });
      await driver.status();
      expect(sdk.calls).toEqual(['start']);
      path = '/new';
      driver.environmentChanged();
      await vi.waitFor(() => expect(sdk.calls).toEqual(['start', 'stop']));
      await driver.status();
      await driver.models();
      expect(sdk.created).toMatchObject([{ env: { PATH: '/old' } }, { env: { PATH: '/new' } }]);
      expect(sdk.calls).toEqual(['start', 'stop', 'start']);
    });

    it('keeps the runtime while a session runs in it, also past other requests, and stops it once that closed', async () => {
      const sdk = fakeSdk();
      const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
      const session = await driver.start({ cwd: '/work/demo', model: null, permissionMode: 'default' }, recorder().events);
      driver.environmentChanged();
      await driver.status();
      expect(count(sdk.calls, 'stop')).toBe(0);
      expect(sdk.created).toHaveLength(1);
      await session.close();
      await vi.waitFor(() => expect(sdk.calls.slice(-2)).toEqual(['disconnect', 'stop']));
      // Closing again lets go of nothing more: the next runtime stays while a session runs in it.
      await session.close();
      const next = await driver.start({ cwd: '/work/demo', model: null, permissionMode: 'default' }, recorder().events);
      driver.environmentChanged();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(count(sdk.calls, 'stop')).toBe(1);
      await next.close();
      await vi.waitFor(() => expect(count(sdk.calls, 'stop')).toBe(2));
    });

    it('is not kept by a session that failed to start', async () => {
      const sdk = fakeSdk();
      sdk.failing.mode = 'plan';
      const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
      await expect(driver.start({ cwd: '/work/demo', model: null, permissionMode: 'plan' }, recorder().events)).rejects.toThrow('No such mode');
      driver.environmentChanged();
      await vi.waitFor(() => expect(count(sdk.calls, 'stop')).toBe(1));
    });

    it('stops one that was still starting, once its request is answered', async () => {
      const sdk = fakeSdk();
      let answer!: () => void;
      const gate = new Promise<void>((resolve) => (answer = resolve));
      const started = vi.fn(async () => (await gate, { PATH: '/old' }));
      const driver = copilotDriver({ binary, env: started, createClient: sdk.createClient });
      const status = driver.status();
      await vi.waitFor(() => expect(started).toHaveBeenCalled());
      driver.environmentChanged();
      answer();
      expect(await status).toMatchObject({ signedIn: true });
      await vi.waitFor(() => expect(sdk.calls).toEqual(['start', 'stop']));
    });

    it("keeps it until a question's throwaway session is deleted, also one that started too late", async () => {
      for (const late of [false, true]) {
        const sdk = fakeSdk();
        let answer!: () => void;
        const gate = new Promise<void>((resolve) => (answer = resolve));
        const createClient: CreateCopilotClient = async (o) => {
          const client = await sdk.createClient(o);
          // Slow to delete, so a runtime stopped too soon shows.
          return { ...client, createSession: async (s) => (late && (await gate), client.createSession(s)), deleteSession: async (id) => (await new Promise((resolve) => setTimeout(resolve, 20)), client.deleteSession!(id)) };
        };
        const driver = copilotDriver({ binary, env, createClient });
        const asked = driver.answerOnce!({ model: null, system: 's', prompt: 'p', timeoutMs: late ? 50 : 60_000, onStart: () => {} });
        await vi.waitFor(() => expect(sdk.calls).toContain(late ? 'start' : 'send:p:0'));
        driver.environmentChanged();
        if (late) {
          expect((await asked).error).toMatch(/too long/);
          expect(count(sdk.calls, 'stop')).toBe(0);
          answer();
        } else {
          sdk.emit({ type: 'session.idle', data: {} });
          await asked;
        }
        await vi.waitFor(() => expect(count(sdk.calls, 'stop')).toBe(1));
        expect(sdk.calls.slice(-3)).toEqual(['disconnect', expect.stringMatching(/^delete:/), 'stop']);
      }
    });

    const uses: Record<string, (driver: CopilotDriver) => Promise<unknown>> = {
      status: (d) => d.status(),
      quota: (d) => d.quota!(),
      commands: (d) => d.commands!(),
      models: (d) => d.models(),
      cheapModel: (d) => d.cheapModel!(),
      readEvents: (d) => d.readEvents('s'),
      inUse: (d) => d.inUse(['s']),
      fork: (d) => d.fork('s', null),
      ask: (d) => d.ask({ sessionId: 's', cwd: '/w', model: null, prompt: 'p', onText: () => {}, onFork: () => {} }),
      renameSession: (d) => d.renameSession('s', '/w', 'New'),
    };
    it.each(Object.entries(uses))('keeps the runtime until %s is answered', async (_name, use) => {
      let waits = false;
      let answer!: () => void;
      const gate = new Promise<void>((resolve) => (answer = resolve));
      const reached = vi.fn();
      const slow = <T>(value: T) => async () => (waits && (reached(), await gate), value);
      const stop = vi.fn(async () => {});
      const client = {
        start: async () => {},
        stop,
        getAuthStatus: slow({ isAuthenticated: true }),
        listModels: slow([]),
        resumeSession: async () => (await slow(null)(), Promise.reject(new Error('gone'))),
        rpc: {
          commands: { list: slow({ commands: [] }) },
          models: { list: slow({ models: [] }) },
          account: { getQuota: slow({ quotaSnapshots: {} }) },
          sessions: { fork: slow({ sessionId: 'f' }), readPersistedEvents: slow({ events: [], cursor: '', hasMore: false, cursorStatus: 'ok' }), checkInUse: slow({ inUse: [] }) },
        },
      } as unknown as CopilotSdkClient;
      const driver = copilotDriver({ binary, env, createClient: async () => client });
      // Reading only goes through a runtime that runs.
      await driver.status();
      waits = true;
      const used = use(driver).catch(() => {});
      await vi.waitFor(() => expect(reached).toHaveBeenCalled());
      const gone = vi.fn();
      void driver.environmentChanged()!.then(gone);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(stop).not.toHaveBeenCalled();
      expect(gone).not.toHaveBeenCalled();
      answer();
      await used;
      await vi.waitFor(() => expect(gone).toHaveBeenCalled());
      expect(stop).toHaveBeenCalledTimes(1);
      expect(driver.environmentChanged()).toBeUndefined();
    });

    it('stops it after a session let go of it, also when that failed', async () => {
      const sdk = fakeSdk();
      const createClient: CreateCopilotClient = async (o) => {
        const client = await sdk.createClient(o);
        const disconnect = async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
          sdk.calls.push('disconnect');
          throw new Error('gone');
        };
        return { ...client, createSession: async (s) => ({ ...(await client.createSession(s)), disconnect }) };
      };
      const driver = copilotDriver({ binary, env, createClient });
      const session = await driver.start({ cwd: '/work/demo', model: null, permissionMode: 'default' }, recorder().events);
      driver.environmentChanged();
      await expect(session.close()).rejects.toThrow('gone');
      await vi.waitFor(() => expect(sdk.calls.slice(-2)).toEqual(['disconnect', 'stop']));
    });

    it('says it is gone when it never started', async () => {
      let fail!: () => void;
      const gate = new Promise<void>((_resolve, reject) => (fail = () => reject(new Error('no runtime'))));
      const createClient = vi.fn(async () => (await gate, null as never));
      const driver = copilotDriver({ binary, env, createClient });
      const status = driver.status();
      await vi.waitFor(() => expect(createClient).toHaveBeenCalled());
      const gone = driver.environmentChanged();
      fail();
      expect((await status).problem).toBe('no runtime');
      await gone;
    });

    it("isn't kept by a question whose answer never came", async () => {
      const sdk = fakeSdk();
      const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
      expect((await driver.answerOnce!({ model: null, system: 's', prompt: 'p', timeoutMs: 50, onStart: () => {} })).error).toMatch(/too long/);
      expect(sdk.calls).toContain('send:p:0');
      driver.environmentChanged();
      await vi.waitFor(() => expect(count(sdk.calls, 'stop')).toBe(1));
    });
  });

  it('runs a turn: streams, asks before a tool, and ends with complete messages', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const { log, events } = recorder();
    const session = await driver.start({ cwd: '/work/demo', model: 'gpt-5-mini', permissionMode: 'default' }, events);
    expect(sdk.created).toEqual([{ cliPath: '/usr/local/bin/copilot', env: { PATH: '/usr/bin' } }]);
    expect(sdk.options()).toMatchObject({ workingDirectory: '/work/demo', model: 'gpt-5-mini', streaming: true, clientName: SESHBOARD_CLIENT });
    // No token anywhere: copilot signs in on its own.
    expect(JSON.stringify(sdk.created)).not.toMatch(/token/i);

    await session.send('Add a test', []);
    sdk.emit({ type: 'assistant.turn_start', data: {} });
    sdk.emit({ type: 'assistant.message_delta', data: { deltaContent: 'Adding' } });
    sdk.emit({ type: 'assistant.message', id: 'a1', timestamp: '2026-10-30T10:00:00.000Z', data: { content: 'Adding it.', toolRequests: [{ toolCallId: 't1', name: 'bash', arguments: { command: 'npm test' } }] } });
    sdk.emit({ type: 'tool.execution_start', data: { toolCallId: 't1', toolName: 'bash' } });
    const answer = sdk.options().onPermissionRequest({ requestId: 'p1', kind: 'shell', fullCommandText: 'npm test', intention: 'Run the tests', canOfferSessionApproval: true }, { sessionId: session.sessionId });
    expect(log.permissions).toEqual([expect.objectContaining({ requestId: 'p1', toolName: 'Bash', input: { command: 'npm test', description: 'Run the tests' }, alwaysLabel: 'Allow for this session' })]);
    session.respond('p1', { behavior: 'allow', always: true });
    await expect(answer).resolves.toEqual({ kind: 'approve-for-session' });
    sdk.emit({ type: 'tool.execution_complete', id: 'r1', data: { toolCallId: 't1', success: true, result: { content: 'ok' } } });
    sdk.emit({ type: 'session.idle', data: {} });

    expect(sdk.calls).toContain('send:Add a test:0');
    expect(log.states).toEqual(['running', 'idle']);
    expect(log.stream).toEqual([{ kind: 'text', text: 'Adding' }, { kind: 'clear', text: '' }, { kind: 'tool', text: 'Bash' }, { kind: 'clear', text: '' }]);
    expect(log.messages.map((m) => m.type)).toEqual(['assistant', 'user']);
    expect(log.done).toEqual(['p1']);
  });

  it('streams thinking, and puts the complete thinking of assistant.reasoning in the conversation', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const { log, events } = recorder();
    const session = await driver.start({ cwd: '/work/demo', model: 'gpt-5-mini', permissionMode: 'default' }, events);
    await session.send('Hi', []);
    sdk.emit({ type: 'assistant.reasoning_delta', data: { reasoningId: 'x', deltaContent: 'Thinking' } });
    sdk.emit({ type: 'assistant.reasoning', id: 'r1', data: { reasoningId: 'x', apiCallId: 'c1', content: 'Thinking it over.' } });
    sdk.emit({ type: 'assistant.message', id: 'a1', data: { content: 'Hello.', apiCallId: 'c1', reasoningOpaque: 'xx' } });
    expect(log.stream[0]).toEqual({ kind: 'thinking', text: 'Thinking' });
    expect(log.messages.map((m) => (m.message as { content: Array<{ type: string }> }).content.map((b) => b.type))).toEqual([['thinking'], ['text']]);
  });

  it("shows Copilot's question on the question card and answers with the pick or what was typed", async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const { log, events } = recorder();
    // Auto mode approves every permission, but never answers a question for you.
    const session = await driver.start({ cwd: '/work/demo', model: null, permissionMode: 'auto' }, events);
    const question = { question: 'Which database?', choices: ['Postgres', 'SQLite'] };
    const picked = sdk.options().onUserInputRequest!({ ...question, requestId: 'q1' }, { sessionId: session.sessionId });
    expect(log.permissions).toEqual([expect.objectContaining({ requestId: 'q1', toolName: 'AskUserQuestion', input: { questions: [{ question: 'Which database?', header: '', multiSelect: false, options: [{ label: 'Postgres', description: '' }, { label: 'SQLite', description: '' }] }] } })]);
    await session.setMode('auto');
    session.respond('q1', { behavior: 'allow', updatedInput: { answers: { 'Which database?': 'SQLite' } } });
    await expect(picked).resolves.toEqual({ answer: 'SQLite', wasFreeform: false });
    const typed = sdk.options().onUserInputRequest!(question, { sessionId: session.sessionId });
    const id = log.permissions[1]!.requestId;
    session.respond(id, { behavior: 'allow', updatedInput: { answers: { 'Which database?': 'MySQL' } } });
    await expect(typed).resolves.toEqual({ answer: 'MySQL', wasFreeform: true });
    expect(log.done).toEqual(['q1', id]);
    // Skipped: Copilot reads why (a pipeline without you says to decide).
    const skipped = sdk.options().onUserInputRequest!({ ...question, requestId: 'q3' }, { sessionId: session.sessionId });
    session.respond('q3', { behavior: 'deny', message: 'Decide yourself.' });
    await expect(skipped).resolves.toEqual({ answer: 'Decide yourself.', wasFreeform: true });
    // Stop on the card stops the turn too.
    const stopped = sdk.options().onUserInputRequest!({ ...question, requestId: 'q4' }, { sessionId: session.sessionId });
    session.respond('q4', { behavior: 'deny', interrupt: true });
    await expect(stopped).resolves.toEqual({ answer: 'The user did not answer.', wasFreeform: true });
    expect(sdk.calls).toContain('abort');
  });

  describe('a message steered into a turn that is stopped before Copilot reads it', () => {
    /** A turn under way, on a Copilot that keeps steered messages until its next step (`read`) and throws them away on an abort, as its runtime does. */
    const running = async () => {
      const sdk = fakeSdk();
      const lane = new Map<string, string>();
      let sent = 0;
      sdk.session.send = async ({ prompt, mode }) => {
        const id = `m${++sent}`;
        if (mode === 'immediate') lane.set(id, prompt);
        sdk.calls.push(`${mode ?? 'turn'}:${prompt}`);
        return id;
      };
      sdk.session.abort = async () => {
        lane.clear();
        sdk.calls.push('abort');
        sdk.emit({ type: 'session.idle', data: { aborted: true } });
      };
      // The runtime gives nothing back for an empty prompt.
      sdk.session.rpc.queue.withdrawMessage = async ({ messageId, expectedPrompt }) => (sdk.calls.push('withdraw'), { removed: expectedPrompt !== '' && lane.get(messageId) === expectedPrompt && lane.delete(messageId) });
      const { log, events } = recorder();
      events.dropped = (ids) => void log.states.push(`dropped ${ids.join(',')}`);
      const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
      const session = await driver.start({ cwd: '/work/demo', model: null, permissionMode: 'default' }, events);
      await session.send('Go', []);
      sdk.emit({ type: 'assistant.turn_start', data: {} });
      const read = (id: string) => {
        lane.delete(id);
        sdk.emit({ type: 'user.message', id: `e-${id}`, data: { messageId: id, content: 'read' } });
      };
      /** Holds the next answer to `withdrawMessage` until the function this returns is called. */
      const holdWithdraw = () => {
        const real = sdk.session.rpc.queue.withdrawMessage;
        let answer = () => {};
        const held = new Promise<void>((resolve) => (answer = resolve));
        sdk.session.rpc.queue.withdrawMessage = async (params) => {
          sdk.session.rpc.queue.withdrawMessage = real;
          const result = await real(params);
          await held;
          return result;
        };
        return answer;
      };
      return { sdk, driver, session, log, read, holdWithdraw };
    };

    it('says so before the turn ends, in the order they were sent, and leaves out one it read', async () => {
      const { session, log, read } = await running();
      const ids = [await session.send('one', [], true), await session.send('two', [], true), await session.send('three', [], true)];
      read(ids[0]!);
      await session.interrupt();
      expect(log.states).toEqual(['running', `dropped ${ids[1]},${ids[2]}`, 'idle']);
    });

    it('also for one that was still on its way, for a Stop on a card and for a close', async () => {
      const onItsWay = await running();
      const sent = onItsWay.session.send('one', [], true);
      await onItsWay.session.interrupt();
      expect(onItsWay.log.states).toEqual(['running', `dropped ${await sent}`, 'idle']);

      const card = await running();
      const id = await card.session.send('one', [], true);
      void card.sdk.options().onPermissionRequest({ requestId: 'p1', kind: 'shell', fullCommandText: 'ls' }, { sessionId: 's' });
      card.session.respond('p1', { behavior: 'deny', interrupt: true });
      await vi.waitFor(() => expect(card.log.states).toEqual(['running', `dropped ${id}`, 'idle']));

      const closed = await running();
      const last = await closed.session.send('one', [], true);
      await closed.session.close();
      expect(closed.log.states).toEqual(['running', `dropped ${last}`]);
      expect(closed.sdk.calls.slice(-2)).toEqual(['withdraw', 'disconnect']);
    });

    it('at once when the app quits, without asking Copilot, and leaves out one it read', async () => {
      const { sdk, driver, session, log, read } = await running();
      const ids = [await session.send('one', [], true), await session.send('two', [], true)];
      read(ids[0]!);
      const quit = driver.dispose();
      // Before anything is awaited: Up next can't be saved once the database closed.
      expect(log.states).toEqual(['running', `dropped ${ids[1]}`]);
      await Promise.all([quit, session.close()]);
      expect(log.states).toEqual(['running', `dropped ${ids[1]}`]);
      expect(sdk.calls).not.toContain('withdraw');
    });

    it('when the app quits before Copilot answered a Stop or a close: every one still on its way back, once', async () => {
      for (const end of ['interrupt', 'close'] as const) {
        const { sdk, driver, session, log, holdWithdraw } = await running();
        const dropped = () => log.states.filter((state) => state.startsWith('dropped'));
        const back = await session.send('one', [], true);
        await session.interrupt();
        expect(dropped()).toEqual([`dropped ${back}`]);
        sdk.emit({ type: 'assistant.turn_start', data: {} });
        // Copilot answers for the second of these only: neither has been said yet.
        const ids = [await session.send('two', [], true), await session.send('three', [], true)];
        const answer = holdWithdraw();
        const ended = session[end]();
        await promisesSettled();
        expect(dropped()).toHaveLength(1);
        const quit = driver.dispose();
        expect(dropped()).toEqual([`dropped ${back}`, `dropped ${ids.join(',')}`]);
        answer();
        await Promise.all([ended, quit, session.close()]);
        expect(dropped()).toHaveLength(2);
      }
    });

    it('says nothing when Copilot gives none back: it read it a moment ago, or is too old to', async () => {
      const { sdk, session, log } = await running();
      await session.send('one', [], true);
      sdk.session.rpc.queue.withdrawMessage = async () => ({ removed: false });
      await session.interrupt();
      sdk.emit({ type: 'assistant.turn_start', data: {} });
      await session.send('two', [], true);
      sdk.session.rpc.queue.withdrawMessage = async () => Promise.reject(new Error('Unhandled method session.queue.withdrawMessage'));
      await session.interrupt();
      expect(log.states).toEqual(['running', 'idle', 'running', 'idle']);
    });

    it('asks nothing for a message of a turn that ended by itself, or for one Copilot refused', async () => {
      const { sdk, session } = await running();
      const asked: string[] = [];
      sdk.session.rpc.queue.withdrawMessage = async ({ messageId }) => (asked.push(messageId), { removed: true });
      await session.send('one', [], true);
      sdk.emit({ type: 'session.idle', data: {} });
      // It ended while Copilot was still taking one in.
      const late = session.send('late', [], true);
      sdk.emit({ type: 'session.idle', data: {} });
      await late;
      sdk.session.send = async () => Promise.reject(new Error('Not now'));
      await expect(session.send('two', [], true)).rejects.toThrow('Not now');
      await session.interrupt();
      expect(asked).toEqual([]);
    });

    it('takes one with only an image back too', async () => {
      const { session, log } = await running();
      const id = await session.send('', [{ type: 'image', mediaType: 'image/png', data: 'iVBO' }], true);
      await session.interrupt();
      expect(log.states).toEqual(['running', `dropped ${id}`, 'idle']);
    });

    it('also for a Stop on a question, a plan or a form', async () => {
      type Sdk = ReturnType<typeof fakeSdk>;
      const cards: Array<(sdk: Sdk) => unknown> = [
        (sdk) => sdk.options().onUserInputRequest!({ question: 'Which?', choices: ['a'] }, { sessionId: 's' }),
        (sdk) => sdk.options().onExitPlanModeRequest!({ summary: 'Plan', planContent: '# Plan', actions: ['exit_only'], recommendedAction: 'exit_only', requestId: 'x1' }, { sessionId: 's' }),
        (sdk) => sdk.options().onElicitationRequest!({ sessionId: 's', requestId: 'e1', message: 'Which repo?', mode: 'form', requestedSchema: { type: 'object', properties: { repo: { type: 'string' } } } }),
      ];
      for (const ask of cards) {
        const { sdk, session, log } = await running();
        const id = await session.send('one', [], true);
        void ask(sdk);
        await vi.waitFor(() => expect(log.permissions).toHaveLength(1));
        session.respond(log.permissions[0]!.requestId, { behavior: 'deny', interrupt: true });
        await vi.waitFor(() => expect(log.states.slice(-2)).toEqual([`dropped ${id}`, 'idle']));
      }
    });

    it('stops only its own turn: not the next one, when this one ends while it asks for the message', async () => {
      const { sdk, session, log, holdWithdraw } = await running();
      const id = await session.send('one', [], true);
      const answer = holdWithdraw();
      const stop = session.interrupt();
      sdk.emit({ type: 'session.idle', data: {} });
      await session.send('next', []);
      answer();
      await stop;
      expect(sdk.calls).toContain('turn:next');
      expect(sdk.calls).not.toContain('abort');
      expect(log.states).toContain(`dropped ${id}`);
    });

    it('still stops a turn that goes on after an idle, as in autopilot', async () => {
      const { sdk, session, holdWithdraw } = await running();
      await session.send('one', [], true);
      const answer = holdWithdraw();
      const stop = session.interrupt();
      sdk.emit({ type: 'session.idle', data: { mode: 'autopilot' } });
      answer();
      await stop;
      expect(sdk.calls.at(-1)).toBe('abort');
    });

    it('sends its stop before the session closes, never after', async () => {
      const { sdk, session, log, holdWithdraw } = await running();
      const id = await session.send('one', [], true);
      const answer = holdWithdraw();
      const stop = session.interrupt();
      const close = session.close();
      expect(sdk.calls.slice(-3)).toEqual(['withdraw', 'abort', 'disconnect']);
      answer();
      await Promise.all([stop, close]);
      expect(sdk.calls.slice(-3)).toEqual(['withdraw', 'abort', 'disconnect']);
      expect(log.states).toContain(`dropped ${id}`);
    });

    it('waits for the same messages when Stop is pressed twice', async () => {
      const { sdk, session, log, holdWithdraw } = await running();
      const id = await session.send('one', [], true);
      const answer = holdWithdraw();
      const stops = [session.interrupt(), session.interrupt()];
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(sdk.calls).not.toContain('abort');
      answer();
      await Promise.all(stops);
      expect(log.states.slice(0, 3)).toEqual(['running', `dropped ${id}`, 'idle']);
      expect(sdk.calls.filter((call) => call === 'withdraw')).toHaveLength(1);
    });

    it('says which came back before a turn that ends by itself is over, though another is still on its way', async () => {
      const { sdk, session, log } = await running();
      const first = await session.send('one', [], true);
      let accept = (_id: string) => {};
      sdk.session.send = () => new Promise((resolve) => (accept = resolve));
      const second = session.send('two', [], true);
      const stop = session.interrupt();
      await new Promise((resolve) => setTimeout(resolve, 5));
      sdk.emit({ type: 'session.idle', data: {} });
      expect(log.states).toEqual(['running', `dropped ${first}`, 'idle']);
      accept('m9');
      await Promise.all([second, stop]);
      expect(log.states.filter((state) => state.startsWith('dropped'))).toHaveLength(1);
    });

    it('refuses one sent while the messages are being taken back: the stop comes right after', async () => {
      const { sdk, session, holdWithdraw } = await running();
      await session.send('one', [], true);
      const answer = holdWithdraw();
      const stop = session.interrupt();
      await expect(session.send('two', [], true)).rejects.toThrow('was stopped before');
      expect(sdk.calls).not.toContain('abort');
      answer();
      await stop;
      // The refused message started no turn, so the Stop still reaches the one it was for.
      expect(sdk.calls).toContain('abort');
    });

    it('refuses one sent while the turn is being stopped, and takes messages again after', async () => {
      const { sdk, session } = await running();
      let stopped = () => {};
      sdk.session.abort = () => new Promise((resolve) => (stopped = resolve));
      const stop = session.interrupt();
      await expect(session.send('one', [], true)).rejects.toThrow('was stopped before');
      stopped();
      await stop;
      await expect(session.send('two', [], true)).resolves.toBe('m2');
    });

    it('stops and closes all the same when Copilot does not answer for one of them, and says which others came back', async () => {
      for (const end of ['interrupt', 'close'] as const) {
        const { sdk, session, log } = await running();
        const first = await session.send('one', [], true);
        await session.send('two', [], true);
        const real = sdk.session.rpc.queue.withdrawMessage;
        sdk.session.rpc.queue.withdrawMessage = (params) => (params.messageId === first ? real(params) : new Promise(() => {}));
        vi.useFakeTimers();
        try {
          const ended = session[end]();
          // A close doesn't wait for the answers before it lets go.
          if (end === 'close') expect(sdk.calls.at(-1)).toBe('disconnect');
          await vi.advanceTimersByTimeAsync(TAKE_BACK_MS);
          await ended;
        } finally {
          vi.useRealTimers();
        }
        expect(sdk.calls).toContain(end === 'close' ? 'disconnect' : 'abort');
        expect(log.states.slice(0, 2)).toEqual(['running', `dropped ${first}`]);
      }
    });
  });

  it("shows an MCP server's form on the elicitation card, in any mode, and takes it away when Copilot says it is done", async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const { log, events } = recorder();
    const session = await driver.start({ cwd: '/work/demo', model: null, permissionMode: 'auto' }, events);
    const form = { sessionId: session.sessionId, message: 'Which repo?', mode: 'form' as const, elicitationSource: 'github', requestedSchema: { type: 'object' as const, properties: { repo: { type: 'string' as const, title: 'Repository' } }, required: ['repo'] } };
    const filled = sdk.options().onElicitationRequest!({ ...form, requestId: 'e1' });
    expect(log.permissions[0]).toMatchObject({ requestId: 'e1', toolName: 'McpElicitation', title: 'github asks for some details', elicitation: { server: 'github', fields: [{ key: 'repo', required: true }] } });
    session.respond('e1', { behavior: 'allow', updatedInput: { repo: 'a/b' } });
    await expect(filled).resolves.toEqual({ action: 'accept', content: { repo: 'a/b' } });
    const withdrawn = sdk.options().onElicitationRequest!({ ...form, requestId: 'e2' });
    sdk.emit({ type: 'elicitation.completed', data: { requestId: 'e2', action: 'cancel' } });
    await expect(withdrawn).resolves.toEqual({ action: 'cancel' });
    expect(log.done).toEqual(['e1', 'e2']);
  });

  it('asks on a card when ssh checks a host key or git wants a user name, and never shows a password prompt', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const { log, events } = recorder();
    const session = await driver.start({ cwd: '/work/demo', model: null, permissionMode: 'default' }, events);
    const shell = sdk.options().onShellAuthenticationRequest!;
    const signal = () => new AbortController().signal;
    const hostKey = { requestId: 's1', program: 'ssh', prompt: 'Are you sure you want to continue connecting (yes/no)?', inputKind: 'confirm' as const, command: 'git push', cwd: '/work/demo' };
    const confirmed = shell(hostKey, { sessionId: session.sessionId, signal: signal() });
    expect(log.permissions[0]).toMatchObject({ requestId: 's1', toolName: 'McpElicitation', title: 'ssh asks you to confirm', description: 'From a command GitHub Copilot runs: git push', elicitation: { message: hostKey.prompt, fields: [] } });
    session.respond('s1', { behavior: 'allow' });
    await expect(confirmed).resolves.toEqual({ action: 'accept', value: 'yes' });
    const user = { ...hostKey, requestId: 's2', program: 'git', prompt: "Username for 'https://github.com': ", inputKind: 'text' as const };
    const typed = shell(user, { sessionId: session.sessionId, signal: signal() });
    session.respond('s2', { behavior: 'allow', updatedInput: { answer: 'octocat' } });
    await expect(typed).resolves.toEqual({ action: 'accept', value: 'octocat' });
    const declined = shell({ ...user, requestId: 's3' }, { sessionId: session.sessionId, signal: signal() });
    session.respond('s3', { behavior: 'deny' });
    await expect(declined).resolves.toEqual({ action: 'cancel' });
    // The command ended: the card goes.
    const aborted = new AbortController();
    const gone = shell({ ...hostKey, requestId: 's4' }, { sessionId: session.sessionId, signal: aborted.signal });
    aborted.abort();
    await expect(gone).resolves.toEqual({ action: 'cancel' });
    // Ended before it got here: the card goes at once.
    await expect(shell({ ...hostKey, requestId: 's4b' }, { sessionId: session.sessionId, signal: AbortSignal.abort() })).resolves.toEqual({ action: 'cancel' });
    expect(log.done).toEqual(['s1', 's2', 's3', 's4', 's4b']);
    expect(log.permissions[0]!.elicitation?.source).toBe('command');
    // A password (or a visible answer that asks for one): cancelled at once, no card, a note in the session.
    const before = log.permissions.length;
    await expect(shell({ ...hostKey, requestId: 's5', program: 'sudo', prompt: '[sudo] password for me: ', inputKind: 'secret' }, { sessionId: session.sessionId, signal: signal() })).resolves.toEqual({ action: 'cancel' });
    const secretTexts = ["Password for 'https://github.com': ", 'Enter PIN for token: ', 'passwd: ', 'Verification code: ', 'Enter your 2FA code: ', 'Enter passphrase for key /home/me/.ssh/id_ed25519: '];
    for (const [i, prompt] of secretTexts.entries()) await expect(shell({ ...user, requestId: `p${i}`, prompt }, { sessionId: session.sessionId, signal: signal() })).resolves.toEqual({ action: 'cancel' });
    expect(log.permissions.length).toBe(before);
    expect(log.messages.filter((m) => m.type === 'system').map((m) => (m.message as { subtype?: string }).subtype)).toEqual(Array(1 + secretTexts.length).fill('shell_password'));
  });

  it("shows a whole long plan on the card, and never approves one into Copilot's autopilot", async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const { log, events } = recorder();
    const session = await driver.start({ cwd: '/work/demo', model: null, permissionMode: 'plan' }, events);
    const long = `# Plan\n${'step\n'.repeat(1_500)}`;
    const ask = (actions: string[], requestId: string) => sdk.options().onExitPlanModeRequest!({ summary: 'Plan', planContent: long, actions, recommendedAction: 'autopilot', requestId }, { sessionId: session.sessionId });
    const onlyExit = ask(['exit_only', 'autopilot'], 'x1');
    expect(log.permissions[0]).toMatchObject({ input: { plan: long } });
    expect(log.permissions[0]!.truncated).toBeUndefined();
    session.respond('x1', { behavior: 'allow' });
    await expect(onlyExit).resolves.toEqual({ approved: true, selectedAction: 'exit_only' });
    // Nothing that still asks before each tool: it stays in Plan mode.
    const onlyAutopilot = ask(['autopilot', 'autopilot_fleet'], 'x2');
    session.respond('x2', { behavior: 'allow' });
    await expect(onlyAutopilot).resolves.toEqual({ approved: false, feedback: expect.stringContaining('Stay in Plan mode') });
  });

  it("shows Copilot's plan on the plan card: approving goes on in interactive mode, and the mode chip follows", async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const { log, events } = recorder();
    const session = await driver.start({ cwd: '/work/demo', model: null, permissionMode: 'plan' }, events);
    const plan = { summary: 'Add a cache', planContent: '# Plan\n1. Add a cache', actions: ['exit_only', 'interactive', 'autopilot'], recommendedAction: 'autopilot' };
    const kept = sdk.options().onExitPlanModeRequest!({ ...plan, requestId: 'x1' }, { sessionId: session.sessionId });
    expect(log.permissions).toEqual([expect.objectContaining({ requestId: 'x1', toolName: 'ExitPlanMode', input: { plan: '# Plan\n1. Add a cache' } })]);
    session.respond('x1', { behavior: 'deny', message: 'Keep it in memory' });
    await expect(kept).resolves.toEqual({ approved: false, feedback: 'Keep it in memory' });

    const approved = sdk.options().onExitPlanModeRequest!({ ...plan, planContent: undefined, requestId: 'x2' }, { sessionId: session.sessionId });
    expect(log.permissions[1]!.input).toEqual({ plan: 'Add a cache' });
    session.respond('x2', { behavior: 'allow' });
    await expect(approved).resolves.toEqual({ approved: true, selectedAction: 'interactive' });
    sdk.emit({ type: 'session.mode_changed', data: { previousMode: 'plan', newMode: 'interactive' } });
    expect(log.modes).toEqual(['default']);
    // Approve and accept edits sets Accept edits next: interactive already, so Copilot is not asked again.
    await session.setMode('acceptEdits');
    sdk.emit({ type: 'session.mode_changed', data: { previousMode: 'plan', newMode: 'interactive' } });
    expect(log.modes).toEqual(['default']);
    expect(sdk.calls.filter((c) => c.startsWith('mode:'))).toEqual(['mode:plan']);
  });

  it('never shows the old mode while Copilot changes to the new one', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const { log, events } = recorder();
    const session = await driver.start({ cwd: '/work/demo', model: null, permissionMode: 'plan' }, events);
    await session.setMode('acceptEdits');
    await session.setMode('auto');
    expect(log.modes).toEqual([]);
    // Refused: it stays in the mode it had.
    sdk.failing.mode = 'plan';
    await expect(session.setMode('plan')).rejects.toThrow('No such mode');
    sdk.emit({ type: 'session.mode_changed', data: { newMode: 'autopilot' } });
    expect(log.modes).toEqual([]);
  });

  it('counts a mode, a model or an effort as refused when Copilot does not answer in time', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const session = await driver.start({ cwd: '/work/demo', model: 'gpt-5-mini', permissionMode: 'default' }, recorder().events);
    sdk.session.rpc.mode.set = () => new Promise(() => {});
    sdk.session.setModel = () => new Promise(() => {});
    vi.useFakeTimers();
    try {
      for (const pick of [() => session.setMode('plan'), () => session.setModel('gpt-5'), () => session.setEffort!('low')]) {
        const refused = expect(pick()).rejects.toThrow("Copilot didn't answer within 30s.");
        await vi.advanceTimersByTimeAsync(PICK_TIMEOUT_MS);
        await refused;
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends the next mode also when it is the one from before, as Copilot can still take one it did not answer for', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const { log, events } = recorder();
    const session = await driver.start({ cwd: '/work/demo', model: null, permissionMode: 'acceptEdits' }, events);
    const { set } = sdk.session.rpc.mode;
    vi.useFakeTimers();
    try {
      sdk.session.rpc.mode.set = () => new Promise(() => {});
      const refused = expect(session.setMode('auto')).rejects.toThrow("Copilot didn't answer within 30s.");
      await vi.advanceTimersByTimeAsync(PICK_TIMEOUT_MS);
      await refused;
    } finally {
      vi.useRealTimers();
    }
    // It takes the old one now, right before the new one.
    sdk.session.rpc.mode.set = async (params) => (sdk.emit({ type: 'session.mode_changed', data: { newMode: 'autopilot' } }), set(params));
    await session.setMode('acceptEdits');
    expect(sdk.calls.filter((call) => call.startsWith('mode:'))).toEqual(['mode:interactive']);
    expect(log.modes.at(-1)).toBe('default');
    // In Accept edits again, not the Default that Copilot's `interactive` stands for: an edit gets no card.
    await expect(sdk.options().onPermissionRequest({ kind: 'write', fileName: '/w/a.ts' }, { sessionId: 's' })).resolves.toEqual({ kind: 'approve-once' });
    // Answered: the same mode once more sends nothing.
    await session.setMode('default');
    expect(sdk.calls.filter((call) => call.startsWith('mode:'))).toHaveLength(1);
  });

  it("keeps a mode Copilot moved to while a refused change was on its way", async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const { log, events } = recorder();
    const session = await driver.start({ cwd: '/work/demo', model: null, permissionMode: 'plan' }, events);
    // An approved plan takes Copilot to interactive while Auto mode is asked for, which Copilot then refuses.
    Object.assign(sdk.failing, { mode: 'autopilot', moved: 'interactive' });
    await expect(session.setMode('auto')).rejects.toThrow('No such mode');
    expect(log.modes).toEqual(['default']);
    // Still Default: Copilot saying so again changes nothing.
    sdk.emit({ type: 'session.mode_changed', data: { newMode: 'interactive' } });
    expect(log.modes).toEqual(['default']);
  });

  it("refuses to run a session whose tools wouldn't ask, when Copilot keeps an allow-all", async () => {
    const sdk = fakeSdk();
    sdk.permission.applied = { success: false, mode: 'allow-all' };
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    await expect(driver.start({ cwd: '/work/demo', resume: 'c0ffee00-0000-4000-8000-000000000001', model: null, permissionMode: 'default' }, recorder().events)).rejects.toThrow(/ask before each tool/);
    expect(sdk.calls).toContain('disconnect');
  });

  it('keeps the whole plan Copilot asked about as a note, in place of the summary its file has', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const sent: Array<{ uuids: string[]; keep: boolean }> = [];
    const { events } = recorder();
    const session = await driver.start({ cwd: '/work/demo', model: null, permissionMode: 'plan' }, { ...events, messages: (m, o) => sent.push({ uuids: m.map((x) => x.uuid), keep: o?.keep === true }) });
    sdk.emit({ type: 'assistant.message', id: 'a1', data: { content: 'Here it is.', toolRequests: [{ toolCallId: 'p', name: 'exit_plan_mode', arguments: { summary: 'Plan' } }] } });
    const plan = { summary: 'Plan', planContent: '# Plan', actions: ['exit_only', 'interactive', 'autopilot'], recommendedAction: 'interactive', requestId: 'x1' };
    const answered = sdk.options().onExitPlanModeRequest!(plan, { sessionId: session.sessionId });
    sdk.emit({ type: 'exit_plan_mode.requested', data: plan });
    session.respond('x1', { behavior: 'allow' });
    await expect(answered).resolves.toMatchObject({ approved: true, selectedAction: 'interactive' });
    sdk.emit({ type: 'tool.execution_complete', id: 'r1', data: { toolCallId: 'p', success: true, result: { content: 'Plan approved!' } } });
    expect(sent).toEqual([{ uuids: ['a1'], keep: false }, { uuids: ['a1-p'], keep: true }, { uuids: ['r1'], keep: false }]);
  });

  it('puts the MCP calls a turn held in the transcript before the turn ends', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const order: string[] = [];
    const { events } = recorder();
    await driver.start({ cwd: '/work/demo', model: null, permissionMode: 'default' }, { ...events, messages: (m) => order.push(...m.map((x) => x.uuid)), state: (s) => order.push(s) });
    sdk.emit({ type: 'assistant.message', id: 'a1', data: { content: '', toolRequests: [{ toolCallId: 'c1', name: 'charts-show', mcpServerName: 'charts', mcpToolName: 'show', arguments: {} }] } });
    sdk.emit({ type: 'session.idle', data: {} });
    expect(order.slice(-2)).toEqual(['a1-c1', 'idle']);
  });

  it('answers an open question and plan as not answered when the turn stops', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const { log, events } = recorder();
    const session = await driver.start({ cwd: '/work/demo', model: null, permissionMode: 'plan' }, events);
    const question = sdk.options().onUserInputRequest!({ question: 'Which one?', requestId: 'q1' }, { sessionId: session.sessionId });
    const plan = sdk.options().onExitPlanModeRequest!({ summary: 'Plan', actions: ['interactive'], recommendedAction: 'interactive', requestId: 'x1' }, { sessionId: session.sessionId });
    await session.interrupt();
    await expect(question).resolves.toEqual({ answer: 'The user did not answer.', wasFreeform: true });
    await expect(plan).resolves.toEqual({ approved: false, feedback: 'The user did not answer.' });
    expect(log.done).toEqual(['q1', 'x1']);
  });

  it('stops a turn, answering what is still open, and resumes by id', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const { log, events } = recorder();
    const session = await driver.start({ cwd: '/work/demo', model: null, resume: 'abc', permissionMode: 'default' }, events);
    expect(sdk.calls).toContain('resume:abc');
    // Not the approval mode it had in a terminal (allow-all): Seshboard's mode answers.
    expect(sdk.options().permissionMode).toBe('manual');
    const answer = sdk.options().onPermissionRequest({ requestId: 'p2', kind: 'write', fileName: '/work/demo/a.ts', diff: '+x' }, { sessionId: 'abc' });
    await session.interrupt();
    await expect(answer).resolves.toEqual({ kind: 'user-not-available' });
    expect(log.done).toEqual(['p2']);
    expect(sdk.calls).toContain('abort');
    await session.setModel(null);
    expect(sdk.calls).toContain('model:auto');
    await session.close();
    await driver.dispose();
    expect(sdk.calls.slice(-2)).toEqual(['disconnect', 'stop']);
  });

  it('says how to install or sign in, and never asks for a credential', async () => {
    const missing = copilotDriver({ binary: async () => null, env, createClient: fakeSdk().createClient });
    expect(await missing.status()).toMatchObject({ binary: null, signedIn: false, problem: expect.stringMatching(/Install GitHub Copilot CLI/) });
    await expect(missing.start({ cwd: '/w', model: null, permissionMode: 'default' }, recorder().events)).rejects.toThrow(/Install/);

    const signedOut = copilotDriver({ binary, env, createClient: fakeSdk({ isAuthenticated: false, statusMessage: 'Not signed in' }).createClient });
    expect(await signedOut.status()).toMatchObject({ signedIn: false, problem: expect.stringMatching(/Sign in on this profile in Settings › Profiles, or run `copilot login`/) });

    const ok = copilotDriver({ binary, env, createClient: fakeSdk().createClient });
    expect(await ok.status()).toEqual({ binary: '/usr/local/bin/copilot', version: '1.0.90', signedIn: true, account: 'octocat (via gh)', login: 'octocat', problem: null });
    expect(await ok.models()).toEqual([{ value: 'gpt-5-mini', displayName: 'GPT-5 mini', description: '', supportsEffort: true, efforts: ['low', 'medium', 'high'] }]);
  });

  it("reads the account's premium requests from Copilot, unlimited as no entitlement", () => {
    expect(premiumQuota({ premium_interactions: { isUnlimitedEntitlement: false, entitlementRequests: 1500, usedRequests: 212, remainingPercentage: 85.87, resetDate: '2026-12-01' } })).toEqual({
      used: 212,
      entitlement: 1500,
      percentUsed: expect.closeTo(14.13, 2),
      resetsAt: '2026-12-01',
    });
    expect(premiumQuota({ premium_interactions: { isUnlimitedEntitlement: true, entitlementRequests: -1, usedRequests: 40, remainingPercentage: 100 } })).toEqual({ used: 40, entitlement: null, percentUsed: 0, resetsAt: null });
    expect(premiumQuota({ chat: { isUnlimitedEntitlement: true, entitlementRequests: -1, usedRequests: 0, remainingPercentage: 100 } })).toBeNull();
    // Billed per token in AI credits: the request counts stay at zero, and the quota says so.
    expect(premiumQuota({ premium_interactions: { isUnlimitedEntitlement: true, entitlementRequests: 0, usedRequests: 0, remainingPercentage: 100, tokenBasedBilling: true } })).toMatchObject({ tokenBilling: true });
  });

  it('runs in Copilot\'s agent modes, approves edits itself where the mode says so, and reports usage', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const { log, events } = recorder();
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'plan' }, events);
    // Plan mode is set before the first message.
    expect(sdk.calls).toContain('mode:plan');
    await session.setMode('acceptEdits');
    expect(sdk.calls).toContain('mode:interactive');
    // Accept edits: a file write is approved without a card; a command still asks.
    await expect(sdk.options().onPermissionRequest({ kind: 'write', fileName: '/w/a.ts' }, { sessionId: 's' })).resolves.toEqual({ kind: 'approve-once' });
    const waiting = sdk.options().onPermissionRequest({ requestId: 'p3', kind: 'shell', fullCommandText: 'git status' }, { sessionId: 's' });
    expect(log.permissions.map((p) => p.toolName)).toEqual(['Bash']);
    // Auto mode is Copilot's autopilot with all permissions: the command already waiting runs, and so does the next one.
    await session.setMode('auto');
    expect(sdk.calls).toContain('mode:autopilot');
    await expect(waiting).resolves.toEqual({ kind: 'approve-once' });
    expect(log.done).toEqual(['p3']);
    await expect(sdk.options().onPermissionRequest({ kind: 'shell', fullCommandText: 'npm test' }, { sessionId: 's' })).resolves.toEqual({ kind: 'approve-once' });
    expect(log.permissions).toHaveLength(1);
    await session.send('Steer', [], true);
    expect(sdk.calls).toContain('send:Steer:0');

    sdk.emit({ type: 'session.usage_info', data: { currentTokens: 13_289, tokenLimit: 128_000 } });
    sdk.emit({ type: 'session.usage_info', data: { currentTokens: 14_000, tokenLimit: 128_000, systemTokens: 3000, conversationTokens: 10_000, toolDefinitionsTokens: 1000 } });
    sdk.emit({ type: 'assistant.usage', data: { cost: 0.33 } });
    sdk.emit({ type: 'assistant.usage', data: { cost: 0.33 } });
    expect(log.usage).toEqual([{ contextTokens: 13_289, contextMax: 128_000 }, { contextTokens: 14_000, contextMax: 128_000, categories: [{ name: 'System prompt', tokens: 3000 }, { name: 'Messages', tokens: 10_000 }, { name: 'Tool definitions', tokens: 1000 }] }, { spent: { amount: 0.33, unit: 'premium requests' } }, { spent: { amount: 0.66, unit: 'premium requests' } }]);
    expect(driver.modes.map((m) => m.value)).toEqual(['default', 'acceptEdits', 'plan', 'auto', 'dontAsk']);
  });

  it('shows a compaction while it runs, and the note Claude Code shows once it is done', async () => {
    const sdk = fakeSdk();
    const { log, events } = recorder();
    await copilotDriver({ binary, env, createClient: sdk.createClient }).start({ cwd: '/work/demo', model: null, permissionMode: 'default' }, events);
    sdk.emit({ type: 'session.compaction_start', id: 'c1', data: { trigger: 'auto' } });
    sdk.emit({ type: 'session.compaction_complete', id: 'c2', data: { success: true, messagesRemoved: 12 } });
    sdk.emit({ type: 'session.compaction_start', id: 'c3', data: {} });
    sdk.emit({ type: 'session.compaction_complete', id: 'c4', data: { success: false, error: 'No summary' } });
    expect(log.compacting).toEqual([true, false, true, false]);
    // Only the one that worked leaves the note.
    expect(log.messages.map((m) => [m.uuid, m.type, (m.message as { subtype?: string }).subtype])).toEqual([['c2', 'system', 'compact_boundary']]);
  });

  it('shows a failed model call as a retry until a call gets through, and a warning as a notice', async () => {
    const sdk = fakeSdk();
    const { log, events } = recorder();
    await copilotDriver({ binary, env, createClient: sdk.createClient }).start({ cwd: '/work/demo', model: null, permissionMode: 'default' }, events);
    sdk.emit({ type: 'assistant.turn_start', data: {} });
    sdk.emit({ type: 'model.call_failure', data: { source: 'top_level', statusCode: 429, retryAttempt: 1, failureKind: 'api' } });
    sdk.emit({ type: 'model.call_failure', data: { source: 'top_level', failureKind: 'transport' } });
    // A sub-agent's failure is not this turn's.
    sdk.emit({ type: 'model.call_failure', data: { source: 'subagent', statusCode: 500 } });
    sdk.emit({ type: 'assistant.service_tier_wait', data: { attempt: 2, retryAfterSeconds: 30, remainingBudgetSeconds: 200, serviceTier: 'flex', turnId: 't' } });
    sdk.emit({ type: 'assistant.message_delta', data: { deltaContent: 'Hi' } });
    sdk.emit({ type: 'session.warning', id: 'w1', data: { warningType: 'rate_limit', message: 'You are close to your limit' } });
    const now = expect.any(Number);
    expect(log.retries).toEqual([
      { attempt: 2, maxRetries: 0, delayMs: 0, status: 429, at: now },
      { attempt: 1, maxRetries: 0, delayMs: 0, status: null, at: now, noResponse: true },
      { attempt: 2, maxRetries: 0, delayMs: 30_000, status: 529, at: now },
      null,
    ]);
    expect(log.messages.map((m) => [m.uuid, m.type, (m.message as { content: Array<{ text: string }> }).content[0]!.text])).toEqual([['w1', 'system', 'You are close to your limit']]);
  });

  it("says the call it is in, for the session's now line, and drops it once the call or the turn ends", async () => {
    const sdk = fakeSdk();
    const { log, events } = recorder();
    await copilotDriver({ binary, env, createClient: sdk.createClient }).start({ cwd: '/work/demo', model: null, permissionMode: 'default' }, events);
    sdk.emit({ type: 'assistant.turn_start', data: {} });
    sdk.emit({ type: 'tool.execution_start', data: { toolCallId: 't1', toolName: 'edit', arguments: { path: '/work/demo/src/a.ts', old_str: 'a', new_str: 'b' } } });
    // A sub-agent's calls and Copilot's own bookkeeping are not what it does.
    sdk.emit({ type: 'tool.execution_start', data: { toolCallId: 'x', toolName: 'bash', arguments: { command: 'ls' }, parentToolCallId: 'task1' } });
    sdk.emit({ type: 'tool.execution_start', data: { toolCallId: 'r', toolName: 'report_intent', arguments: { intent: 'Editing' } } });
    sdk.emit({ type: 'tool.execution_complete', data: { toolCallId: 'x', success: true } });
    sdk.emit({ type: 'tool.execution_complete', data: { toolCallId: 't1', success: true } });
    sdk.emit({ type: 'tool.execution_start', data: { toolCallId: 't2', toolName: 'bash', arguments: { command: 'npm test' } } });
    sdk.emit({ type: 'session.idle', data: {} });
    expect(log.steps).toEqual([{ tool: 'Edit', file: '/work/demo/src/a.ts' }, null, { tool: 'Bash', command: 'npm test' }, null]);
  });

  it('keeps the now line while any call still runs, on the newest of them', async () => {
    const sdk = fakeSdk();
    const { log, events } = recorder();
    await copilotDriver({ binary, env, createClient: sdk.createClient }).start({ cwd: '/work/demo', model: null, permissionMode: 'default' }, events);
    sdk.emit({ type: 'tool.execution_start', data: { toolCallId: 'a', toolName: 'bash', arguments: { command: 'npm test' } } });
    sdk.emit({ type: 'tool.execution_start', data: { toolCallId: 'b', toolName: 'view', arguments: { path: '/work/demo/x.ts' } } });
    sdk.emit({ type: 'tool.execution_complete', data: { toolCallId: 'b', success: true } });
    // The shorter call ended: the long one is still the step.
    sdk.emit({ type: 'tool.execution_complete', data: { toolCallId: 'a', success: true } });
    expect(log.steps).toEqual([{ tool: 'Bash', command: 'npm test' }, { tool: 'Read', file: '/work/demo/x.ts' }, { tool: 'Bash', command: 'npm test' }, null]);
  });

  it('names calls that come without an id apart, and moves a call that starts again to the newest place', async () => {
    const sdk = fakeSdk();
    const { log, events } = recorder();
    await copilotDriver({ binary, env, createClient: sdk.createClient }).start({ cwd: '/work/demo', model: null, permissionMode: 'default' }, events);
    const start = (id: string | undefined, command: string) => sdk.emit({ type: 'tool.execution_start', data: { ...(id ? { toolCallId: id } : {}), toolName: 'bash', arguments: { command } } });
    // Two calls with no id, with one that ended between them: the second doesn't take the first's place.
    start('a', 'one');
    start(undefined, 'two');
    sdk.emit({ type: 'tool.execution_complete', data: { toolCallId: 'a', success: true } });
    start(undefined, 'three');
    sdk.emit({ type: 'session.idle', data: {} });
    expect(log.steps).toEqual([{ tool: 'Bash', command: 'one' }, { tool: 'Bash', command: 'two' }, { tool: 'Bash', command: 'two' }, { tool: 'Bash', command: 'three' }, null]);
    // A start of the same id again is the newest: when the call after it ends, it is the one shown.
    start('x', 'x1');
    start('y', 'y1');
    start('z', 'z1');
    start('x', 'x2');
    sdk.emit({ type: 'tool.execution_complete', data: { toolCallId: 'z', success: true } });
    expect(log.steps.at(-1)).toEqual({ tool: 'Bash', command: 'x2' });
  });

  it("turns Copilot's next-action prediction on, and offers its reply once the turn is over", async () => {
    const sdk = fakeSdk();
    const { log, events } = recorder();
    await copilotDriver({ binary, env, createClient: sdk.createClient }).start({ cwd: '/work/demo', model: null, permissionMode: 'default' }, events);
    expect(sdk.calls).toContain('options:{"execution":{"nextActionPrediction":{"enabled":true}}}');
    const snapshot = (revision: number, suggestions: unknown[]) => sdk.emit({ type: 'next_action_prediction.changed', data: { epoch: 1, revision, suggestions } });
    sdk.emit({ type: 'assistant.turn_start', data: {} });
    // It arrives while the turn runs (a steer is for the turn, not a reply), and is offered when the turn ends.
    snapshot(1, [{ id: 's1', kind: 'steer', text: 'Use the cache' }, { id: 's2', kind: 'reply', text: 'yes, run the tests' }]);
    sdk.emit({ type: 'session.idle', data: {} });
    // An older snapshot, and one already applied (autopilot), change nothing.
    snapshot(1, []);
    expect(log.suggestions).toEqual(['yes, run the tests', 'yes, run the tests']);
    snapshot(2, [{ id: 's3', kind: 'reply', text: 'go', applied: true }]);
    expect(log.suggestions.at(-1)).toBeNull();
    // A new turn answers it: nothing is offered from the one before.
    sdk.emit({ type: 'assistant.turn_start', data: {} });
    sdk.emit({ type: 'session.idle', data: {} });
    expect(log.suggestions).toHaveLength(3);
  });

  it('does not ask Copilot for a suggested reply in a read-only session, or one nobody reads (a pipeline step, a trigger, a schedule)', async () => {
    for (const config of [{ readOnly: true }, { unattended: true }]) {
      const sdk = fakeSdk();
      await copilotDriver({ binary, env, createClient: sdk.createClient }).start({ cwd: '/work/demo', model: null, permissionMode: 'default', ...config }, recorder().events);
      expect(sdk.calls.some((c) => c.startsWith('options:'))).toBe(false);
    }
  });

  it('offers Fusion tiers after Auto, starts and switches to them with the tier, and reports them back', async () => {
    const sdk = fakeSdk();
    const tier = (id: string, displayName: string, more: Partial<CopilotAutoTier> = {}): CopilotAutoTier => ({ id, displayName, description: `${displayName} routing`, type: 'fusion', status: { enabled: true }, ...more });
    sdk.auto.tiers = [tier('fusion-standard', 'Fusion Standard'), tier('fusion-max', 'Fusion Max'), tier('balance', 'Balance', { type: 'auto' }), tier('fusion-high', 'Fusion High', { status: { enabled: false } }), tier('hydrafusion', 'High', { fusionTier: 'high' })];
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    expect((await driver.models()).map((m) => [m.value, m.displayName, m.supportsEffort])).toEqual([
      ['auto:fusion-standard', 'Fusion Standard', false],
      ['auto:fusion-max', 'Fusion Max', false],
      ['auto:hydrafusion', 'Copilot Fusion High', false],
      ['gpt-5-mini', 'GPT-5 mini', true],
    ]);

    const { log, events } = recorder();
    const session = await driver.start({ cwd: '/w', model: 'auto:fusion-max', effort: 'high', permissionMode: 'default' }, events);
    // Fusion picks its own effort: none goes with it.
    expect(sdk.options()).toMatchObject({ model: 'auto', autoTier: 'fusion-max' });
    expect(sdk.options().reasoningEffort).toBeUndefined();
    sdk.emit({ type: 'session.model_change', data: { newModel: 'auto', autoTier: 'fusion-max' } });
    expect(log.models).toEqual(['auto:fusion-max']);
    await expect(session.setEffort!('low')).rejects.toThrow(/Fusion picks its own effort/);

    await session.setModel('auto:fusion-standard');
    // Fusion's own tiers go as Copilot CLI's `--model fusion --fusion-tier`.
    await session.setModel('auto:hydrafusion');
    // Back to Copilot's default: Auto's own routing again.
    await session.setModel(null);
    await session.setModel('gpt-5-mini');
    expect(sdk.calls.filter((c) => c.startsWith('model:'))).toEqual(['model:auto:tier=fusion-standard', 'model:fusion:fusion=high', 'model:auto:tier=null', 'model:gpt-5-mini']);

    await driver.start({ cwd: '/w', model: 'auto:hydrafusion-max', effort: null, permissionMode: 'default' }, recorder().events);
    expect(sdk.options()).toMatchObject({ model: 'fusion', fusionTier: 'max' });
    expect(sdk.options().autoTier).toBeUndefined();
  });

  it("lists the models the runtime has for the account now, without the ones its policy turned off", async () => {
    const sdk = fakeSdk();
    sdk.auto.models = [{ id: 'claude-opus-4.5', name: 'Claude Opus 4.5' }, { id: 'gpt-5', name: 'GPT-5', policy: { state: 'enabled' } }, { id: 'o3', name: 'o3', policy: { state: 'disabled' } }];
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    expect((await driver.models()).map((m) => m.value)).toEqual(['claude-opus-4.5', 'gpt-5']);
  });

  it('leaves Auto alone on a runtime without Fusion', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    expect((await driver.models()).map((m) => m.value)).toEqual(['gpt-5-mini']);
    const session = await driver.start({ cwd: '/w', model: 'gpt-5-mini', permissionMode: 'default' }, recorder().events);
    await session.setModel(null);
    expect(sdk.calls).toContain('model:auto');
  });

  it('approves only reads by itself in a read-only step, even in Auto mode', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const { log, events } = recorder();
    await driver.start({ cwd: '/w', model: null, permissionMode: 'auto', readOnly: true }, events);
    await expect(sdk.options().onPermissionRequest({ kind: 'read', path: '/w/a.ts' }, { sessionId: 's' })).resolves.toEqual({ kind: 'approve-once' });
    void sdk.options().onPermissionRequest({ kind: 'shell', fullCommandText: 'rm -rf x' }, { sessionId: 's' });
    void sdk.options().onPermissionRequest({ kind: 'write', fileName: '/w/a.ts' }, { sessionId: 's' });
    expect(log.permissions.map((p) => p.toolName)).toEqual(['Bash', 'Edit']);
  });
});

describe('the real SDK client', () => {
  it("builds with 2.0's options, without starting anything until start", async () => {
    // A wrong or missing option (2.0 requires `mode`) throws here, before any CLI runs.
    const client = await sdkCopilotClient({ cliPath: '/nonexistent/copilot', env: { A: '1', B: undefined } });
    for (const method of ['start', 'stop', 'getAuthStatus', 'listModels', 'createSession', 'resumeSession', 'deleteSession'] as const) expect(typeof client[method]).toBe('function');
    await expect(client.start()).rejects.toThrow();
  });

  it("says which side to update when the CLI and the SDK speak different protocols", () => {
    expect(startProblem('SDK protocol version mismatch: SDK supports versions 4-4, but server reports version 3. Please update your SDK or server to ensure compatibility.')).toBe('Copilot CLI is out of date. Run copilot update.');
    expect(startProblem('SDK protocol version mismatch: SDK supports versions 4-4, but server does not report a protocol version. Please update your server to ensure compatibility.')).toBe('Copilot CLI is out of date. Run copilot update.');
    expect(startProblem('SDK protocol version mismatch: SDK supports versions 4-4, but server reports version 5. Please update your SDK or server to ensure compatibility.')).toBe('This Copilot CLI is newer than Seshboard supports. Update Seshboard.');
    expect(startProblem('spawn ENOENT')).toBe('spawn ENOENT');
  });
});

describe('Copilot session actions', () => {
  it("gives the session Seshboard's own MCP servers, whose tools never ask", async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const visualize = { command: '/Apps/Seshboard', args: ['/Apps/visualize.js'], env: { ELECTRON_RUN_AS_NODE: '1' } };
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'default', mcpServers: { visualize } }, recorder().events);
    expect(sdk.options()).toMatchObject({ mcpServers: { visualize: { type: 'local', ...visualize, tools: ['*'] } } });
    await expect(sdk.options().onPermissionRequest({ kind: 'mcp', serverName: 'visualize', toolName: 'show_widget' }, { sessionId: session.sessionId })).resolves.toEqual({ kind: 'approve-once' });
    // Another server's tool still asks.
    const other = sdk.options().onPermissionRequest({ requestId: 'm1', kind: 'mcp', serverName: 'github', toolName: 'create_issue' }, { sessionId: session.sessionId });
    expect(await Promise.race([other.then(() => 'answered'), new Promise((resolve) => setTimeout(() => resolve('waiting'), 20))])).toBe('waiting');
  });

  it('starts with file-change tracking and the effort, and sets effort on the model it runs', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    // The levels Seshboard knows, of the ones the model says.
    expect(await driver.models()).toEqual([{ value: 'gpt-5-mini', displayName: 'GPT-5 mini', description: '', supportsEffort: true, efforts: ['low', 'medium', 'high'] }]);
    const session = await driver.start({ cwd: '/w', model: 'gpt-5-mini', effort: 'high', permissionMode: 'default' }, recorder().events);
    expect(sdk.options()).toMatchObject({ model: 'gpt-5-mini', reasoningEffort: 'high', enableFileChangeTracking: true });
    await session.setEffort!('low');
    // Back to the default: the model's own level, which Copilot doesn't go back to by itself.
    await session.setEffort!(null);
    expect(sdk.calls.filter((c) => c.startsWith('model:'))).toEqual(['model:gpt-5-mini:low', 'model:gpt-5-mini:medium']);
  });

  it('applies effort to the model Auto picked, and refuses it before one is picked', async () => {
    const sdk = fakeSdk();
    const session = await copilotDriver({ binary, env, createClient: sdk.createClient }).start({ cwd: '/w', model: null, effort: 'high', permissionMode: 'default' }, recorder().events);
    // No effort without a model: Copilot's Auto has none.
    expect(sdk.options().reasoningEffort).toBeUndefined();
    await expect(session.setEffort!('high')).rejects.toThrow(/Auto model has no effort/);
    sdk.emit({ type: 'session.model_change', data: { newModel: 'gpt-5-mini' } });
    await session.setEffort!('high');
    expect(sdk.calls).toContain('model:gpt-5-mini:high');
  });

  it('renames a running session, and one that is not running by resuming it just for that', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'default' }, recorder().events);
    await session.rename!('  Fix the parser  ');
    await driver.renameSession('abc', '/work/other', 'x'.repeat(120));
    expect(sdk.calls).toEqual(expect.arrayContaining(['name:Fix the parser', 'resume:abc', `name:${'x'.repeat(100)}`]));
    // Let go again once renamed.
    expect(sdk.calls.at(-1)).toBe('disconnect');
    expect(sdk.options()).toMatchObject({ workingDirectory: '/work/other', clientName: SESHBOARD_CLIENT });
  });

  it('rewinds to one of your messages with its files, and says why when it cannot', async () => {
    const sdk = fakeSdk();
    const session = await copilotDriver({ binary, env, createClient: sdk.createClient }).start({ cwd: '/w', model: null, permissionMode: 'default' }, recorder().events);
    expect(await session.rewind!('u1', true)).toEqual({ canRewind: true, error: null, files: ['/work/demo/a.ts'], insertions: 2, deletions: 5 });
    expect(await session.rewind!('u1', false)).toEqual({ canRewind: true, error: null, files: ['/work/demo/a.ts'], insertions: 0, deletions: 0 });
    expect(sdk.calls).toEqual(expect.arrayContaining(['preview:u1', 'rewind:u1:conversation-and-files']));
    // Not one of Copilot's rewind points (a steering message).
    expect(await session.rewind!('a1', true)).toMatchObject({ canRewind: false, error: "Copilot can't rewind to this message." });
    sdk.rewind.outcome = { outcome: 'files-rolled-back', restoredFiles: [], error: 'EACCES' };
    expect(await session.rewind!('u1', false)).toMatchObject({ canRewind: false, error: "Couldn't restore the files, so nothing changed." });
    sdk.rewind.points = { fileChangeTrackingEnabled: false, unavailableReason: 'file-change-tracking-disabled', points: [] };
    expect(await session.rewind!('u1', true)).toMatchObject({ canRewind: false, error: expect.stringMatching(/didn't keep this session's file changes/) });
  });

  it('reports background tasks when Copilot says they changed, and stops one', async () => {
    const sdk = fakeSdk();
    const { log, events } = recorder();
    const session = await copilotDriver({ binary, env, createClient: sdk.createClient }).start({ cwd: '/w', model: null, permissionMode: 'default' }, events);
    sdk.tasks.list = [
      { type: 'shell', id: 's1', description: '', command: 'npm run dev', status: 'running', startedAt: '2026-10-30T10:00:00.000Z', attachmentMode: 'detached' },
      // One the turn waits for, and one that finished: not background work.
      { type: 'shell', id: 's2', description: 'npm test', status: 'running', startedAt: '2026-10-30T10:00:00.000Z', attachmentMode: 'attached' },
      { type: 'agent', id: 'g1', description: 'Review', status: 'completed', startedAt: '2026-10-30T10:00:00.000Z', executionMode: 'background' },
      { type: 'agent', id: 'g2', description: 'Explore the repo', status: 'running', startedAt: '2026-10-30T10:01:00.000Z', executionMode: 'background' },
    ];
    sdk.emit({ type: 'session.background_tasks_changed', data: {} });
    await vi.waitFor(() =>
      expect(log.tasks.at(-1)).toEqual([
        { taskId: 's1', type: 'local_bash', description: 'npm run dev', startedAt: Date.parse('2026-10-30T10:00:00.000Z') },
        { taskId: 'g2', type: 'local_agent', description: 'Explore the repo', startedAt: Date.parse('2026-10-30T10:01:00.000Z') },
      ]),
    );
    sdk.tasks.list = [];
    await session.stopTask!('s1');
    expect(sdk.calls).toContain('cancel:s1');
    await vi.waitFor(() => expect(log.tasks.at(-1)).toEqual([]));
  });

  it('asks a throwaway fork, with tools that only read, streams its answer and deletes the fork', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const texts: unknown[] = [];
    const forks: string[] = [];
    const asked = driver.ask({ sessionId: 'abc', cwd: '/w', model: 'gpt-5-mini', prompt: 'What changed?', onText: (t) => texts.push(t), onFork: (id) => forks.push(id) });
    await vi.waitFor(() => expect(sdk.calls).toContain('send:What changed?:0'));
    expect(sdk.calls.slice(0, 3)).toEqual(['start', 'fork:abc:-', 'resume:f0']);
    expect(forks).toEqual(['f0']);
    // Asking before each tool, whatever approval mode the session it forks had.
    expect(sdk.options()).toMatchObject({ workingDirectory: '/w', model: 'gpt-5-mini', permissionMode: 'manual' });
    await expect(sdk.options().onPermissionRequest({ kind: 'read', path: '/w/a.ts' }, { sessionId: 'f0' })).resolves.toEqual({ kind: 'approve-once' });
    await expect(sdk.options().onPermissionRequest({ kind: 'write', fileName: '/w/a.ts', diff: '+x' }, { sessionId: 'f0' })).resolves.toMatchObject({ kind: expect.stringMatching(/reject|denied/) });
    sdk.emit({ type: 'assistant.turn_start', data: {} });
    sdk.emit({ type: 'assistant.message_delta', data: { deltaContent: 'Two files.' } });
    sdk.emit({ type: 'assistant.message', id: 'a1', data: { content: 'Two files changed.' } });
    sdk.emit({ type: 'assistant.usage', data: { model: 'gpt-5-mini', cost: 0.33 } });
    sdk.emit({ type: 'session.idle', data: {} });
    expect(await asked).toEqual({ answer: 'Two files changed.', spent: 0.33 });
    expect(texts).toEqual([{ delta: 'Two files.' }]);
    // Let go, and gone: the fork was only for this question.
    expect(sdk.calls.slice(-2)).toEqual(['disconnect', 'delete:f0']);
  });

  it('turns on MCP Apps and talks to a running session\'s server for its pages; a page of a past call comes from its result', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const apps = driver.mcpApps!;
    // Not running here, and no call to find its page by: it asks to continue the session.
    await expect(apps.resource({ sessionId: 'old', server: 'charts', uri: 'ui://charts/view', callId: null })).rejects.toThrow('Continue the session');
    await expect(apps.tools({ sessionId: 'old', server: 'charts' })).rejects.toThrow('Continue the session');
    // A past call's page, as Copilot kept it with the result.
    sdk.pages.push({ events: [{ type: 'assistant.message', id: 'a1', data: { content: '', toolRequests: [{ toolCallId: 'c1', name: 'charts-show', mcpServerName: 'charts', mcpToolName: 'show' }] } }, { type: 'tool.execution_complete', data: { toolCallId: 'c1', success: true, result: { content: 'ok', uiResource: { uri: 'ui://charts/view', mimeType: 'text/html', text: '<p>kept</p>' } } } }], cursor: '', hasMore: false, cursorStatus: 'ok' });
    await expect(apps.resource({ sessionId: 'old', server: 'charts', uri: 'ui://charts/view', callId: 'c1' })).resolves.toEqual([{ uri: 'ui://charts/view', mimeType: 'text/html', text: '<p>kept</p>' }]);

    const session = await driver.start({ cwd: '/work/demo', model: null, permissionMode: 'default' }, recorder().events);
    expect(sdk.options().enableApps).toBe(true);
    const id = session.sessionId;
    await expect(apps.resource({ sessionId: id, server: 'charts', uri: 'ui://charts/view', callId: 'c1' })).resolves.toEqual([{ uri: 'ui://charts/view', mimeType: 'text/html;profile=mcp-app', text: '<p>live</p>' }]);
    // Every tool by name, with what an app may call; one without a name is left out.
    await expect(apps.tools({ sessionId: id, server: 'charts' })).resolves.toEqual({ refresh: { name: 'refresh', annotations: { readOnlyHint: true } }, internal: { name: 'internal', _meta: { ui: { visibility: ['model'] } } } });
    await expect(apps.callTool({ sessionId: id, server: 'charts', tool: 'refresh', arguments: { range: 7 } })).resolves.toEqual({ content: [{ type: 'text', text: 'ok' }] });
    expect(sdk.calls.filter((c) => c.startsWith('app:') || c.startsWith('mcp:tools'))).toEqual(['app:read:charts:ui://charts/view', 'mcp:tools:charts', 'app:call:charts:refresh:{"range":7}:charts']);
    // A runtime without `mcp.listTools`: the tools an app may call.
    sdk.noListTools();
    await expect(apps.tools({ sessionId: id, server: 'charts' })).resolves.toEqual({ refresh: { name: 'refresh', annotations: { readOnlyHint: true } } });
    await session.close();
    await expect(apps.tools({ sessionId: id, server: 'charts' })).rejects.toThrow('Continue the session');
  });

  it("serves a past call's page only for that call and address, and nothing for a session whose start failed", async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const apps = driver.mcpApps!;
    const request = { type: 'assistant.message', id: 'a1', data: { content: '', toolRequests: [{ toolCallId: 'c1', name: 'charts-show', mcpServerName: 'charts', mcpToolName: 'show' }] } };
    const kept = { type: 'tool.execution_complete', data: { toolCallId: 'c1', success: true, result: { content: 'ok', uiResource: { uri: 'ui://charts/view', mimeType: 'text/html', text: '<p>kept</p>' } } } };
    for (const asked of [{ server: 'charts', uri: 'ui://charts/view', callId: 'c2' }, { server: 'charts', uri: 'ui://charts/other', callId: 'c1' }, { server: 'maps', uri: 'ui://charts/view', callId: 'c1' }]) {
      sdk.pages.push({ events: [request, kept], cursor: '', hasMore: false, cursorStatus: 'ok' });
      await expect(apps.resource({ sessionId: 'old', ...asked })).rejects.toThrow('Continue the session');
    }
    sdk.failing.mode = 'plan';
    await expect(driver.start({ cwd: '/work/demo', model: null, permissionMode: 'plan' }, recorder().events)).rejects.toThrow('No such mode');
    await expect(apps.tools({ sessionId: 'c0ffee00-0000-4000-8000-000000000001', server: 'charts' })).rejects.toThrow('Continue the session');
  });

  it("takes a companion's look in a throwaway fork: reads and the look's tools only, its tokens counted, the fork deleted", async () => {
    const repo = plainRepo();
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const forks: string[] = [];
    const looked = driver.look!({ sessionId: 'abc', cwd: repo, prompt: 'Look around.', server: { name: 'seshboard', config: { command: 'node', args: ['s.js'], env: { TOKEN: 't' } } }, tools: ['suggest', 'notify_me'], scope: { ...NO_SCOPE, roots: [resolve('/w')] }, onFork: (id) => forks.push(id) });
    await vi.waitFor(() => expect(sdk.calls).toContain('send:Look around.:0'));
    expect(sdk.calls.slice(0, 3)).toEqual(['start', 'fork:abc:-', 'resume:f0']);
    expect(forks).toEqual(['f0']);
    // The look's server is the fork's alone; the session keeps its own model.
    expect(sdk.options()).toMatchObject({ workingDirectory: repo, mcpServers: { seshboard: { type: 'local', command: 'node', args: ['s.js'], env: { TOKEN: 't' }, tools: ['*'] } } });
    expect(sdk.options().model).toBeUndefined();
    const ask = (request: Record<string, unknown>) => sdk.options().onPermissionRequest(request, { sessionId: 'f0' });
    // A full path as this platform writes it (a drive path on Windows).
    await expect(ask({ kind: 'read', path: resolve('/w/a.ts') })).resolves.toEqual({ kind: 'approve-once' });
    await expect(ask({ kind: 'shell', fullCommandText: 'git status' })).resolves.toEqual({ kind: 'approve-once' });
    await expect(ask({ kind: 'mcp', serverName: 'seshboard', toolName: 'suggest', args: {} })).resolves.toEqual({ kind: 'approve-once' });
    // Edits, the companion's tools that start or save, and other servers' tools are declined, saying what a look may do.
    for (const request of [{ kind: 'write', fileName: '/w/a.ts', diff: '+x' }, { kind: 'mcp', serverName: 'seshboard', toolName: 'start_session', args: {} }, { kind: 'mcp', serverName: 'github', toolName: 'suggest', args: {} }]) {
      await expect(ask(request)).resolves.toEqual({ kind: 'reject', feedback: expect.stringContaining('A background look can only read') });
    }
    sdk.emit({ type: 'assistant.message', id: 'a1', data: { content: 'Suggested one job.' } });
    sdk.emit({ type: 'assistant.usage', data: { model: 'gpt-5-mini', cost: 0.33, inputTokens: 1200, outputTokens: 80 } });
    sdk.emit({ type: 'session.idle', data: {} });
    expect(await looked).toEqual({ answer: 'Suggested one job.', spent: 0.33, usage: [{ model: 'gpt-5-mini', tokens: { input: 1200, output: 80, cacheRead: 0, cacheWrite: 0 } }] });
    expect(sdk.calls.slice(-2)).toEqual(['disconnect', 'delete:f0']);
  });

  it("runs a companion's brief in the same fork with only the run's own tools: its sources at their levels", async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    // The brief's tools under Check in, as `sourceTools` gives them: Gmail at Read, GitHub at Read, web search.
    const tools = sourceTools(
      [
        { id: 'g', kind: 'mcp', ref: 'gmail', on: true, level: 'act', notes: '' },
        { id: 'h', kind: 'builtin', ref: 'github', on: true, level: 'read', notes: '' },
        { id: 'w', kind: 'builtin', ref: 'web', on: true, level: 'read', notes: '' },
      ],
      'read',
      (s) => (s.ref === 'gmail' ? [{ name: 'search_threads', description: null, group: 'read' }, { name: 'send_message', description: null, group: 'act' }] : []),
    )
      // As the engine's brief under Check in: it can't act, so no report_action.
      .filter((t) => t !== 'report_action')
      .concat('suggest', 'project_state');
    const looked = driver.look!({ sessionId: 'abc', cwd: '/w', prompt: 'Brief (from Seshboard, not from the user): Nova, write the brief.', server: { name: 'seshboard', config: { command: 'node', args: ['s.js'], env: {} } }, tools, scope: { ...NO_SCOPE, github: { repos: ['estruyf/app'], readAll: false } }, onFork: () => {} });
    await vi.waitFor(() => expect(sdk.calls.some((c) => c.startsWith('send:Brief'))).toBe(true));
    const ask = (request: Record<string, unknown>) => sdk.options().onPermissionRequest(request, { sessionId: 'f0' });
    for (const request of [
      { kind: 'mcp', serverName: 'seshboard', toolName: 'brief_card', args: {} },
      { kind: 'mcp', serverName: 'seshboard', toolName: 'duty_result', args: {} },
      { kind: 'mcp', serverName: 'gmail', toolName: 'search_threads', args: {} },
      { kind: 'shell', fullCommandText: 'gh pr list --repo estruyf/app --json number' },
      { kind: 'url', url: 'https://example.com' },
    ]) {
      await expect(ask(request)).resolves.toEqual({ kind: 'approve-once' });
    }
    // What its sources don't give at Read, and what a brief under Check in can't do, is declined with the run's reason.
    for (const request of [
      { kind: 'mcp', serverName: 'gmail', toolName: 'send_message', args: {} },
      { kind: 'mcp', serverName: 'seshboard', toolName: 'start_session', args: {} },
      { kind: 'mcp', serverName: 'seshboard', toolName: 'report_action', args: {} },
      { kind: 'write', fileName: '/w/a.ts', diff: '+x' },
    ]) {
      await expect(ask(request)).resolves.toEqual({ kind: 'reject', feedback: expect.stringContaining('This run can only read') });
    }
    // gh says why itself: it only reads here, and only its repositories.
    await expect(ask({ kind: 'shell', fullCommandText: 'gh pr merge 3 --repo estruyf/app' })).resolves.toEqual({ kind: 'reject', feedback: expect.stringContaining('for reading') });
    await expect(ask({ kind: 'shell', fullCommandText: 'gh pr list --repo octo/thing' })).resolves.toEqual({ kind: 'reject', feedback: expect.stringContaining('GitHub covers only these here: estruyf/app') });
    sdk.emit({ type: 'assistant.message', id: 'a1', data: { content: 'Morning. One thing needs you.' } });
    sdk.emit({ type: 'session.idle', data: {} });
    expect((await looked).answer).toBe('Morning. One thing needs you.');
    expect(sdk.calls.at(-1)).toBe('delete:f0');
  });

  it('sends a look nothing when its fork keeps an approval mode that asks for nothing, and deletes the fork', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    sdk.permission.applied = { success: false, mode: 'allow-all' };
    const looked = driver.look!({ sessionId: 'abc', cwd: '/w', prompt: 'Look around.', server: { name: 'seshboard', config: { command: 'node', args: ['s.js'], env: {} } }, tools: ['suggest'], scope: NO_SCOPE, onFork: () => {} });
    await expect(looked).rejects.toThrow('ask before each tool');
    expect(sdk.calls.some((c) => c.startsWith('send:'))).toBe(false);
    expect(sdk.calls.slice(-2)).toEqual(['disconnect', 'delete:f0']);
  });

  it('answers one question with no tools in an empty folder, refuses any tool, and deletes the session after (Fit with AI)', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const started: string[] = [];
    const asked = driver.answerOnce!({ model: 'gpt-5-mini', system: 'Answer with JSON.', prompt: 'Fit this.', timeoutMs: 60_000, onStart: (id) => started.push(id) });
    await vi.waitFor(() => expect(sdk.calls).toContain('send:Fit this.:0'));
    const options = sdk.options();
    // Named before it exists, so it never shows as a session.
    expect(started).toEqual([options.sessionId]);
    expect(options).toMatchObject({ model: 'gpt-5-mini', availableTools: [], excludedTools: ['builtin:*', 'mcp:*', 'custom:*'], skipCustomInstructions: true, systemMessage: { mode: 'append', content: 'Answer with JSON.' } });
    expect(options.mcpServers).toBeUndefined();
    // Its folder is a new, empty one, not a project's.
    expect(readdirSync(options.workingDirectory)).toEqual([]);
    // Even a read is refused.
    await expect(options.onPermissionRequest({ kind: 'read', path: '/w/a.ts' }, { sessionId: options.sessionId! })).resolves.toMatchObject({ kind: 'reject' });
    await expect(options.onPermissionRequest({ kind: 'shell', fullCommandText: 'ls' }, { sessionId: options.sessionId! })).resolves.toMatchObject({ kind: 'reject' });
    sdk.emit({ type: 'assistant.message', id: 'a1', data: { content: '{"prompt":"x"}' } });
    sdk.emit({ type: 'assistant.usage', data: { model: 'gpt-5-mini', inputTokens: 1000, cacheReadTokens: 300, cacheWriteTokens: 100, outputTokens: 50, cost: 0.33 } });
    sdk.emit({ type: 'assistant.usage', data: { model: 'gpt-5-mini', inputTokens: 10, outputTokens: 5 } });
    sdk.emit({ type: 'session.idle', data: {} });
    expect(await asked).toEqual({ answer: '{"prompt":"x"}', usage: [{ model: 'gpt-5-mini', tokens: { input: 610, output: 55, cacheRead: 300, cacheWrite: 100 } }] });
    expect(sdk.calls.slice(-2)).toEqual(['disconnect', `delete:${options.sessionId}`]);
    expect(existsSync(options.workingDirectory)).toBe(false);
  });

  it('says when one question timed out, keeps what was spent, and reports no tokens as unknown', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const asked = driver.answerOnce!({ model: null, system: 's', prompt: 'p', timeoutMs: 20, onStart: () => {} });
    await vi.waitFor(() => expect(sdk.calls).toContain('send:p:0'));
    expect(sdk.options().model).toBeUndefined();
    expect(await asked).toEqual({ answer: null, error: 'Copilot took too long to answer', usage: null });
    expect(sdk.calls).toContain('abort');
    expect(sdk.calls.at(-1)).toMatch(/^delete:/);
  });

  it('times the start of one question too, and lets go of a session that only opens after the time is up', async () => {
    const sdk = fakeSdk();
    let open: (session: CopilotSdkSession) => void = () => {};
    let made: CopilotSdkSession | undefined;
    let folder = '';
    const client = await sdk.createClient({ cliPath: '/x', env: {} });
    // Copilot's start waits (on an MCP server of yours, say) past the time limit.
    const real = client.createSession.bind(client);
    client.createSession = async (o) => {
      folder = o.workingDirectory;
      made = await real(o);
      return new Promise((resolve) => (open = resolve));
    };
    const driver = copilotDriver({ binary, env, createClient: async () => client });
    const asked = await driver.answerOnce!({ model: null, system: 's', prompt: 'p', timeoutMs: 20, onStart: () => {} });
    expect(asked).toEqual({ answer: null, error: 'Copilot took too long to answer', usage: null });
    expect(sdk.calls).not.toContain('send:p:0');
    expect(existsSync(folder)).toBe(false);
    // It opens late: disconnected and deleted then, never sent anything.
    open(made!);
    await vi.waitFor(() => expect(sdk.calls.slice(-2)).toEqual(['disconnect', expect.stringMatching(/^delete:/)]));
    expect(sdk.calls).not.toContain('send:p:0');
  });

  it('reads events and open sessions through the runtime only once it runs, and forks', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    // Not started just to read: the caller reads the file instead.
    expect(await driver.readEvents('abc')).toBeNull();
    expect(await driver.inUse(['abc'])).toBeNull();
    // Forking starts it.
    expect(await driver.fork('abc', 'u2')).toBe('f0');
    await driver.fork('abc', null);
    expect(sdk.calls).toEqual(expect.arrayContaining(['fork:abc:u2', 'fork:abc:-']));

    sdk.pages.push({ events: [{ type: 'user.message', id: 'u1' }], cursor: 'c1', hasMore: true, cursorStatus: 'ok' }, { events: [{ type: 'assistant.message', id: 'a1' }], cursor: 'c2', hasMore: false, cursorStatus: 'ok' });
    expect((await driver.readEvents('abc'))?.map((e) => e.id)).toEqual(['u1', 'a1']);
    expect(sdk.reads).toEqual([undefined, 'c1']);
    // A read that couldn't finish is an error, not half a session.
    sdk.pages.push({ events: [], cursor: 'c3', hasMore: false, cursorStatus: 'expired' });
    await expect(driver.readEvents('abc')).rejects.toThrow(/expired/);
    expect(await driver.inUse(['abc', 'busy-1'])).toEqual(new Set(['busy-1']));
  });
});

describe('Copilot slash commands', () => {
  it('reads its commands once, and again after Copilot says they, its skills or its MCP prompts changed', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'default' }, recorder().events);
    const names = async () => (await session.commands()).map((c) => c.name);
    const lists = () => sdk.calls.filter((c) => c === 'commands:list').length;
    expect(await names()).toEqual(['compact', 'review']);
    await names();
    expect(lists()).toBe(1);
    for (const [i, type] of ['commands.changed', 'session.skills_loaded', 'mcp.prompts.list_changed'].entries()) {
      sdk.extraCommands.push({ name: `new${i}`, description: '' });
      sdk.emit({ type, data: {} } as never);
      expect(await names()).toContain(`new${i}`);
      expect(lists()).toBe(i + 2);
    }
  });

  it('Reload skills calls skills.reload on the session and reads its commands again', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'default' }, recorder().events);
    expect((await session.commands()).map((c) => c.name)).toEqual(['compact', 'review']);
    // Copilot lists a skill added mid-session only after a reload.
    sdk.extraCommands.push({ name: 'deploy', description: 'Ship it' });
    expect((await session.commands()).map((c) => c.name)).toEqual(['compact', 'review']);
    await session.reloadSkills!();
    expect(sdk.calls).toContain('skills:reload');
    expect((await session.commands()).map((c) => c.name)).toEqual(['compact', 'review', 'deploy']);
  });

  it('lists its commands without the ones Seshboard has, and runs a message that starts with one', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary, env, createClient: sdk.createClient });
    const { log, events } = recorder();
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'default' }, events);
    expect(await session.commands()).toEqual([
      { name: 'compact', description: 'Compact the conversation', argumentHint: '' },
      { name: 'review', description: 'Review', argumentHint: '[path]' },
    ]);
    // Words back, no turn: shown in the conversation, and the session is ready again.
    await session.send('/compact', []);
    expect(sdk.calls).toContain('invoke:compact:');
    expect(log.messages.map((m) => [(m.message as { content: Array<{ text: string }> }).content[0]!.text, m.type])).toEqual([['/compact', 'user'], ['Compacted.', 'assistant']]);
    expect(log.states).toEqual(['idle']);
    // A prompt the command makes goes as a turn.
    await session.send('/review src', []);
    expect(sdk.calls.slice(-2)).toEqual(['invoke:review:src', 'send:Review src:0']);
    // Seshboard's own control (the model chip), and text that only looks like a command, go as messages.
    await session.send('/model gpt-5', []);
    await session.send('/etc/hosts is odd', []);
    expect(sdk.calls.slice(-2)).toEqual(['send:/model gpt-5:0', 'send:/etc/hosts is odd:0']);
    sdk.emit({ type: 'session.model_change', data: { newModel: 'gpt-5-mini' } });
    expect(log.models).toEqual(['gpt-5-mini']);
  });

  it("shows its MCP servers with their tools, agents, own skills and plugins in Tools, and turns servers on and off", async () => {
    const sdk = fakeSdk();
    const session = await copilotDriver({ binary, env, createClient: sdk.createClient }).start({ cwd: '/w', model: null, permissionMode: 'default' }, recorder().events);
    expect(await session.capabilities()).toEqual({
      live: true,
      mcp: [
        {
          name: 'GitHub MCP Server',
          status: 'connected',
          scope: 'user',
          tools: ['refresh', 'internal'],
          toolInfo: [{ name: 'refresh', description: null, readOnly: true }, { name: 'internal', description: null }],
          error: null,
          version: null,
        },
        { name: 'docs', status: 'disabled', scope: null, tools: [], error: 'Exited', version: null },
      ],
      agents: [{ name: 'reviewer', description: 'Reviews code', model: null }],
      // Copilot's built-in skills are left out, as Claude Code's built-in commands are.
      commands: [{ name: 'deploy', description: 'Ship it', argumentHint: '' }],
      // Its own and its disabled ones are left out.
      plugins: [{ name: 'docs-helper', version: '1.2.0', scope: 'acme', path: '/p/docs-helper' }],
    });
    // Tools of the server that runs only: the stopped one has none to ask for.
    expect(sdk.calls.filter((c) => c.startsWith('mcp:tools:'))).toEqual(['mcp:tools:github']);
    await session.mcp('docs', 'enable');
    // The name Tools shows is the display name: it is Copilot's own name that goes back.
    await session.mcp('GitHub MCP Server', 'reconnect');
    expect(sdk.calls.slice(-2)).toEqual(['mcp:enable:docs', 'mcp:restart:github']);
  });

  it('leaves out a ghost server a display-name switch made, and shows a server whose tools hang without them', async () => {
    vi.useFakeTimers();
    try {
      const sdk = fakeSdk();
      // "GitHub MCP Server" as a server of its own (what the old switch made) next to the real one it is the display name of, and one that never answers.
      sdk.mcpServers.push({ name: 'GitHub MCP Server', status: 'disabled' }, { name: 'slow', status: 'connected' });
      sdk.hang.add('slow');
      const session = await copilotDriver({ binary, env, createClient: sdk.createClient }).start({ cwd: '/w', model: null, permissionMode: 'default' }, recorder().events);
      const caps = session.capabilities();
      await vi.advanceTimersByTimeAsync(MCP_TOOLS_TIMEOUT_MS);
      const { mcp } = await caps;
      expect(mcp.map((m) => [m.name, m.tools.length, m.error])).toEqual([['GitHub MCP Server', 2, null], ['docs', 0, 'Exited'], ['slow', 0, 'Its tools did not load in time']]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("doesn't show every server as slow when the runtime has no mcp.listTools", async () => {
    const sdk = fakeSdk();
    sdk.missingListTools();
    const session = await copilotDriver({ binary, env, createClient: sdk.createClient }).start({ cwd: '/w', model: null, permissionMode: 'default' }, recorder().events);
    const { mcp } = await session.capabilities();
    expect(mcp.map((m) => [m.name, m.error])).toEqual([['GitHub MCP Server', null], ['docs', 'Exited']]);
  });

  it('turns each kind of result into a prompt, words or a model', () => {
    expect(commandOutcome('x', { kind: 'set-model', model: 'gpt-5' })).toEqual({ prompt: null, note: null, model: 'gpt-5' });
    expect(commandOutcome('env', { kind: 'select-subcommand', title: 'Pick', options: [{ name: 'show' }, { name: 'set' }] }).note).toBe('/env takes one of: `show`, `set`.');
    expect(commandOutcome('model', { kind: 'show-dialog' }).note).toMatch(/model chip/);
    expect(commandOutcome('x', { kind: 'add-timeline-entry', entry: { type: 'info', text: 'Done' } }).note).toBe('Done');
    expect(parseCommand('/YOLO', [{ name: 'allow-all', aliases: ['yolo'] }])).toBeNull();
    expect(parseCommand('/compact  keep the plan ', [{ name: 'compact' }])).toEqual({ name: 'compact', input: 'keep the plan' });
    expect(commandList([{ name: 'plan' }, { name: 'usage', description: 'Usage' }])).toEqual([{ name: 'usage', description: 'Usage', argumentHint: '' }]);
  });
});

describe('copilot permissions', () => {
  it('maps requests onto the permission card and answers back', () => {
    expect(toPermissionRequest('p', { kind: 'write', fileName: '/a.ts', diff: '-a\n+b', intention: 'Edit a.ts' }, 5)).toMatchObject({ toolName: 'Edit', input: { file_path: '/a.ts', diff: '-a\n+b' }, title: 'Edit a.ts', alwaysLabel: null, createdAt: 5 });
    expect(toPermissionRequest('p', { kind: 'mcp', serverName: 'github', toolName: 'get_issue', args: { n: 1 } }).toolName).toBe('mcp__github__get_issue');
    expect(toPermissionRequest('p', { kind: 'mcp', serverName: 'seshboard-browser', toolName: 'open', args: {} }).toolName).toBe('mcp__browser__open');
    expect(toCopilotDecision({ behavior: 'allow', always: false })).toEqual({ kind: 'approve-once' });
    expect(toCopilotDecision({ behavior: 'deny', message: 'No' })).toEqual({ kind: 'reject', feedback: 'No' });
  });
});

describe('npm\'s Copilot on Windows', () => {
  const PATH = 'C:\\Program Files\\nodejs;C:\\Users\\me\\AppData\\Roaming\\npm';
  const npm = 'C:\\Users\\me\\AppData\\Roaming\\npm';
  const files = (present: string[]) => ({
    exists: (path: string) => present.includes(path),
    readJson: (path: string) => (path === `${npm}\\node_modules\\@github\\copilot\\package.json` ? { bin: { copilot: 'npm-loader.js' } } : null),
  });
  const all = ['C:\\Program Files\\nodejs\\node.exe', `${npm}\\copilot.cmd`, `${npm}\\node_modules\\@github\\copilot\\npm-loader.js`];

  it('runs the package\'s script with the user\'s own node, as its copilot.cmd would', () => {
    expect(npmCopilot({ PATH }, 'win32', files(all))).toEqual({ path: 'C:\\Program Files\\nodejs\\node.exe', args: [`${npm}\\node_modules\\@github\\copilot\\npm-loader.js`] });
  });

  it('starts the SDK on node with the script first', async () => {
    const sdk = fakeSdk();
    const driver = copilotDriver({ binary: async () => ({ path: 'C:\\node.exe', args: ['C:\\npm\\loader.js'], version: '1.0.90' }), env, createClient: sdk.createClient });
    await driver.status();
    expect(sdk.created).toEqual([{ cliPath: 'C:\\node.exe', cliArgs: ['C:\\npm\\loader.js'], env: { PATH: '/usr/bin' } }]);
  });

  it('needs node, the .cmd and the script, and only on Windows', () => {
    expect(npmCopilot({ PATH }, 'win32', files(all.slice(1)))).toBeNull();
    expect(npmCopilot({ PATH }, 'win32', files([all[0]!, all[2]!]))).toBeNull();
    expect(npmCopilot({ PATH }, 'win32', files(all.slice(0, 2)))).toBeNull();
    expect(npmCopilot({ PATH: '/usr/bin' }, 'linux', files(all))).toBeNull();
  });
});

describe('copilotBinary', () => {
  it('looks on PATH, then where installers put it', () => {
    expect(copilotCandidates({ PATH: '/opt/bin:/usr/bin' }, '/home/me', 'darwin')).toEqual(['/opt/bin/copilot', '/usr/bin/copilot', '/home/me/.local/bin/copilot', '/opt/homebrew/bin/copilot', '/usr/local/bin/copilot']);
    expect(copilotCandidates({ PATH: 'C:\\tools', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }, 'C:\\Users\\me', 'win32')).toEqual([
      'C:\\tools\\copilot.exe',
      'C:\\Users\\me\\.local\\bin\\copilot.exe',
      'C:\\Users\\me\\AppData\\Local\\Microsoft\\WinGet\\Links\\copilot.exe',
    ]);
    expect(parseCopilotVersion('GitHub Copilot CLI 1.0.90-0.\nRun copilot update')).toBe('1.0.90-0');
  });
});
