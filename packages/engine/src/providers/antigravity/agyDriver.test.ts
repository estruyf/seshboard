import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { PermissionRequest } from '@seshboard/protocol';
import type { RawSessionMessage } from '../../claude/transcript.ts';
import { fakeAcpConnection } from '../acp/acpFakes.ts';
import type { DriverEvents } from '../provider.ts';
import { AGY_SIGN_IN, agyDriver, askContext } from './agyDriver.ts';
import { AcpError } from '../acp/acpConnection.ts';
import { AGY_DEMO_CONFIG } from './agyDemo.ts';
import { ASK_TIMEOUT_MS, repoConfigRunsPrograms } from '../../host/sideQuestions.ts';
import { plainRepo, promisesSettled, riskyRepo } from '../../system/testing.ts';

const ID = '7a1c0e52-4b3d-4e8f-9a10-00000000aaaa';
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function recorder() {
  const states: string[] = [];
  const messages: RawSessionMessage[] = [];
  const cards: Array<Omit<PermissionRequest, 'sessionId'>> = [];
  const done: string[] = [];
  const modes: string[] = [];
  const events: DriverEvents = {
    stream: () => {},
    messages: (m) => messages.push(...m),
    state: (s, e) => states.push(e ? `${s}: ${e}` : s),
    permission: (r) => cards.push(r),
    permissionDone: (id) => done.push(id),
    usage: () => {},
    model: () => {},
    mode: (m) => modes.push(m),
    limit: (stop) => states.push(`limit: ${stop.message} resets ${stop.resetsAt}`),
  };
  return { events, states, messages, cards, done, modes };
}

/** An `agy acp` that starts sessions and answers prompts when the test says. */
function fakeAgy(extra: Record<string, unknown> = {}, driverOptions: { readUsage?: () => Promise<unknown>; now?: () => number } = {}) {
  const prompts: Array<{ resolve: (value: unknown) => void; reject: (error: Error) => void; params: Record<string, unknown> }> = [];
  const fake = fakeAcpConnection({
    'session/new': { sessionId: ID, configOptions: AGY_DEMO_CONFIG, _meta: { antigravity: { tier: { name: 'Google AI Pro' } } } },
    'session/set_mode': {},
    'session/set_config_option': (params: Record<string, unknown>) => ({ configOptions: AGY_DEMO_CONFIG.map((o) => (o.id === params.configId ? { ...o, currentValue: params.value } : o)) }),
    'session/close': {},
    'session/prompt': (params: Record<string, unknown>) => new Promise((resolve, reject) => prompts.push({ resolve, reject, params })),
    ...extra,
  });
  const geminiDir = mkdtempSync(join(tmpdir(), 'seshboard-agy-driver-'));
  const driver = agyDriver({ connection: fake.connection, geminiDir, binary: async () => ({ path: '/bin/agy', version: '1.5.12' }), has: async (id) => id === ID, now: () => Date.parse('2026-12-14T12:00:00Z'), ...driverOptions });
  return { fake, driver, prompts, geminiDir };
}

describe('agyDriver', () => {
  it('says it is signed in, on which plan, with its models and commands, from a session it closes at once', async () => {
    const { fake, driver } = fakeAgy();
    const status = driver.status();
    await tick();
    fake.update(ID, { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description: 'Compact' }] });
    expect(await status).toMatchObject({ signedIn: true, account: 'Google AI Pro', version: '1.5.12', problem: null });
    expect(fake.requests.map((r) => r.method)).toEqual(['session/new', 'session/close']);
    expect((await driver.models()).map((m) => [m.value, m.supportsEffort, m.efforts])).toEqual([
      ['gemini-4-neon', true, ['low', 'medium', 'high', 'xhigh']],
      ['gemini-3.8-flash', true, ['low', 'medium', 'high', 'xhigh']],
      ['claude-sonnet-5-5', true, ['low', 'medium', 'high', 'xhigh']],
    ]);
    expect(await driver.commands()).toEqual([{ name: 'compact', description: 'Compact', argumentHint: '' }]);
  });

  it('says how to sign in when Antigravity needs a login', async () => {
    const { driver } = fakeAgy({
      'session/new': () => {
        throw new AcpError('Authentication required', 'rpc', -32000);
      },
    });
    expect(await driver.status()).toMatchObject({ signedIn: false, problem: AGY_SIGN_IN, needsSignIn: true });
  });

  it('starts a session in its mode, model and thinking level, sends prompts and steers a second into the turn', async () => {
    const { fake, driver, prompts } = fakeAgy();
    const r = recorder();
    const session = await driver.start({ cwd: '/w', model: 'gemini-3.8-flash', effort: 'max', permissionMode: 'acceptEdits' }, r.events);
    expect(fake.requests.slice(1, 4).map((q) => [q.method, q.params.modeId ?? q.params.value])).toEqual([
      ['session/set_mode', 'accept-edits'],
      ['session/set_config_option', 'gemini-3.8-flash'],
      ['session/set_config_option', 'xhigh'],
    ]);
    expect(await session.send('Hello', [])).toBe(`${ID}~u1`);
    expect(r.messages.map((m) => m.uuid)).toEqual([`${ID}~u1`]);
    // Sent while the turn runs: Antigravity answers the first prompt at once and goes on with the second.
    expect(await session.send('Also this', [], true)).toBe(`${ID}~u2`);
    fake.update(ID, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done' } });
    prompts[0]!.resolve({ stopReason: 'end_turn' });
    await tick();
    expect(r.states).toEqual(['running', 'running']);
    prompts[1]!.resolve({ stopReason: 'end_turn' });
    await tick();
    expect(r.states.at(-1)).toBe('idle');
    expect(r.messages.map((m) => m.uuid)).toEqual([`${ID}~u1`, `${ID}~u2`, `${ID}~u2~1`]);
    await session.close();
    expect(fake.requests.at(-1)!.method).toBe('session/close');
    expect(fake.holds()).toBe(0);
  });

  it("says a used-up quota stopped the turn, with the reset from a fresh read of it, before the failure; any other failure is none", async () => {
    const week = { command: { data: { groups: [{ name: 'Gemini Models', buckets: [{ name: 'Weekly', window: 'weekly', remaining_fraction: 0, reset_time: '2026-12-20T13:35:34Z' }] }] } } };
    const { driver, prompts } = fakeAgy({}, { readUsage: async () => week });
    const r = recorder();
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'default' }, r.events);
    await session.send('Hello', []);
    prompts[0]!.reject(new AcpError('You have exhausted your quota on this model.', 'rpc', -32603));
    await vi.waitFor(() => expect(r.states).toContain('error: You have exhausted your quota on this model.'));
    // The failure goes out at once as a limit, and the reset follows from the read: it merges into the limit.
    await vi.waitFor(() => expect(r.states.at(-1)).toBe(`limit: You have exhausted your quota on this model. resets ${Date.parse('2026-12-20T13:35:34Z')}`));
    expect(r.states.slice(-3)).toEqual(['limit: You have exhausted your quota on this model. resets null', 'error: You have exhausted your quota on this model.', `limit: You have exhausted your quota on this model. resets ${Date.parse('2026-12-20T13:35:34Z')}`]);
    await session.send('Again', []);
    prompts[1]!.reject(new AcpError('Something else broke', 'rpc', -32603));
    await tick();
    expect(r.states.at(-1)).toBe('error: Something else broke');
    expect(r.states.at(-2)).toMatch(/^running/);
  });

  it('takes the bare RESOURCE_EXHAUSTED status for a limit only when a fresh read shows a full bucket', async () => {
    const week = { command: { data: { groups: [{ name: 'Gemini Models', buckets: [{ name: 'Weekly', window: 'weekly', remaining_fraction: 0, reset_time: '2026-12-20T13:35:34Z' }] }] } } };
    const room = { command: { data: { groups: [{ name: 'Gemini Models', buckets: [{ name: 'Weekly', window: 'weekly', remaining_fraction: 0.6, reset_time: '2026-12-20T13:35:34Z' }] }] } } };
    const bare = 'rpc error: code = ResourceExhausted desc = RESOURCE_EXHAUSTED';
    for (const [usage, limits] of [[room, 0], [week, 1]] as const) {
      const { driver, prompts } = fakeAgy({}, { readUsage: async () => usage });
      const r = recorder();
      const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'default' }, r.events);
      await session.send('Hello', []);
      prompts[0]!.reject(new AcpError(bare, 'rpc', -32603));
      await vi.waitFor(() => expect(r.states.at(-1)).toBe(limits ? `limit: ${bare} resets ${Date.parse('2026-12-20T13:35:34Z')}` : `error: ${bare}`));
      await tick();
      expect(r.states.filter((s) => s.startsWith('limit:'))).toHaveLength(limits);
    }
  });

  it("takes a bare RESOURCE_EXHAUSTED for a limit only when no bucket has room (another model's full one is no reason), and ignores a stale or failed read", async () => {
    const bucket = (name: string, left: number, reset: string) => ({ name, buckets: [{ window: 'weekly', remaining_fraction: left, reset_time: reset }] });
    const bare = 'rpc error: code = ResourceExhausted desc = RESOURCE_EXHAUSTED';
    const week = '2026-12-20T13:35:34Z';
    const cases: Array<[string, () => Promise<unknown>, boolean]> = [
      ['another group has room', async () => ({ command: { data: { groups: [bucket('Gemini Models', 0, week), bucket('Claude Models', 0.6, week)] } } }), false],
      ['every group is full', async () => ({ command: { data: { groups: [bucket('Gemini Models', 0, week), bucket('Claude Models', 0, week)] } } }), true],
      ['the full bucket reset already', async () => ({ command: { data: { groups: [bucket('Gemini Models', 0, '2026-12-13T00:00:00Z')] } } }), false],
    ];
    for (const [label, readUsage, limits] of cases) {
      const { driver, prompts } = fakeAgy({}, { readUsage });
      const r = recorder();
      const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'default' }, r.events);
      await session.send('Hello', []);
      prompts[0]!.reject(new AcpError(bare, 'rpc', -32603));
      await vi.waitFor(() => expect(r.states.at(-1)).toBe(limits ? `limit: ${bare} resets ${Date.parse(week)}` : `error: ${bare}`), { timeout: 1000 });
      await tick();
      expect(r.states.filter((s) => s.startsWith('limit:')), label).toHaveLength(limits ? 1 : 0);
    }
    // A read that failed keeps the last numbers (here a full bucket): they are from before, so they say nothing, not even for agy's own words.
    let fail = false;
    const full = { command: { data: { groups: [bucket('Gemini Models', 0, week)] } } };
    const { driver, prompts } = fakeAgy({}, { readUsage: async () => { if (fail) throw new Error('quota service down'); return full; } });
    const r = recorder();
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'default' }, r.events);
    await driver.planUsage!(true);
    fail = true;
    await session.send('Hello', []);
    prompts[0]!.reject(new AcpError('You have exhausted your quota on this model.', 'rpc', -32603));
    await vi.waitFor(() => expect(r.states.at(-1)).toBe('error: You have exhausted your quota on this model.'));
    await tick();
    expect(r.states.filter((s) => s.startsWith('limit:'))).toEqual(['limit: You have exhausted your quota on this model. resets null']);
  });

  it('drops a quota read that comes back after a new turn started', async () => {
    const week = { command: { data: { groups: [{ name: 'Gemini Models', buckets: [{ name: 'Weekly', window: 'weekly', remaining_fraction: 0, reset_time: '2026-12-20T13:35:34Z' }] }] } } };
    let answer!: (value: unknown) => void;
    const { driver, prompts } = fakeAgy({}, { readUsage: () => new Promise((resolve) => (answer = resolve)) });
    const r = recorder();
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'default' }, r.events);
    await session.send('Hello', []);
    prompts[0]!.reject(new AcpError('You have exhausted your quota on this model.', 'rpc', -32603));
    // The error is out at once, so a new turn can start while the read is under way.
    await vi.waitFor(() => expect(r.states.at(-1)).toBe('error: You have exhausted your quota on this model.'));
    await session.send('Again', []);
    answer(week);
    await tick();
    expect(r.states.filter((s) => s.startsWith('limit:'))).toEqual(['limit: You have exhausted your quota on this model. resets null']);
  });

  it('loads a session it has, counting the prompts so far, and refuses one it does not', async () => {
    const { fake, driver } = fakeAgy({
      'session/load': () => {
        fake.update(ID, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'One' } });
        fake.update(ID, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hi' } });
        fake.update(ID, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Two' } });
        return { sessionId: ID, configOptions: AGY_DEMO_CONFIG };
      },
    });
    const r = recorder();
    const session = await driver.start({ cwd: '/w', resume: ID, model: null, permissionMode: 'default' }, r.events);
    // The replay isn't shown again.
    expect(r.messages).toEqual([]);
    expect(await session.send('Three', [])).toBe(`${ID}~u3`);
    await expect(driver.start({ cwd: '/w', resume: '7a1c0e52-4b3d-4e8f-9a10-00000000ffff', model: null, permissionMode: 'default' }, recorder().events)).rejects.toThrow(/doesn't have this session/);
  });

  it('sends the system text on a start only: Antigravity saves it, and a load or resume would stack it again', async () => {
    const { fake, driver } = fakeAgy({ 'session/load': { sessionId: ID, configOptions: AGY_DEMO_CONFIG }, 'session/resume': { sessionId: ID } });
    const config = { cwd: '/w', model: null, permissionMode: 'default' as const, instructions: 'You are Nova.', appendSystem: 'Orchestrate.', personalMemory: { text: '## Personal memory', dir: '/m' } };
    const loaded = await driver.start({ ...config, resume: ID }, recorder().events);
    expect(fake.requests.find((q) => q.method === 'session/load')!.params).not.toHaveProperty('_meta');
    fake.exit();
    await loaded.send('Again', []);
    expect(fake.requests.find((q) => q.method === 'session/resume')!.params).not.toHaveProperty('_meta');
    await driver.start(config, recorder().events);
    expect(fake.requests.find((q) => q.method === 'session/new' && q.params.cwd === '/w')!.params).toMatchObject({ _meta: { antigravity: { systemPrompt: { append: 'You are Nova.\n\nOrchestrate.\n\n## Personal memory' } } } });
    expect(driver.keepsSystemText).toBe(true);
  });

  it('follows a mode Antigravity changes itself, but not its echo of one set here, and keeps a read-only session in Ask before edits', async () => {
    // Antigravity answers `session/set_mode` with a `current_mode_update` first, which may carry the value before it.
    let echo = 'default';
    const { fake, driver } = fakeAgy({
      'session/set_mode': () => {
        fake.update(ID, { sessionUpdate: 'current_mode_update', currentModeId: echo });
        return {};
      },
    });
    const r = recorder();
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'bypassPermissions' }, r.events);
    // Bypass permissions is Antigravity's Ask before edits: its echo of that is not a change.
    expect(r.modes).toEqual([]);
    echo = 'default';
    await session.setMode('plan');
    expect(r.modes).toEqual([]);
    fake.update(ID, { sessionUpdate: 'current_mode_update', currentModeId: 'auto' });
    expect(r.modes).toEqual(['auto']);
    // Its own change is kept for the next resume: the echo of the same mode is nothing new.
    fake.update(ID, { sessionUpdate: 'current_mode_update', currentModeId: 'auto' });
    expect(r.modes).toEqual(['auto']);
    const readOnly = fakeAgy();
    const ro = recorder();
    await readOnly.driver.start({ cwd: '/w', model: null, permissionMode: 'default', readOnly: true }, ro.events);
    readOnly.fake.update(ID, { sessionUpdate: 'current_mode_update', currentModeId: 'auto' });
    expect(ro.modes).toEqual([]);
  });

  it('shows permission requests as cards, answers them, and drops them when stopped', async () => {
    const { fake, driver } = fakeAgy();
    const r = recorder();
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'default' }, r.events);
    const options = [
      { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
      { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
    ];
    const toolCall = { toolCallId: 'c1', name: 'run_command', kind: 'execute', title: 'ls', args: { CommandLine: 'ls -la' } };
    const asked = fake.ask('session/request_permission', { sessionId: ID, toolCall, options });
    await tick();
    expect(r.cards[0]).toMatchObject({ toolName: 'Bash', input: { command: 'ls -la' }, alwaysLabel: null });
    session.respond(r.cards[0]!.requestId, { behavior: 'allow' });
    expect(await asked).toEqual({ outcome: { outcome: 'selected', optionId: 'allow' } });
    const second = fake.ask('session/request_permission', { sessionId: ID, toolCall, options });
    await tick();
    await session.interrupt();
    expect(await second).toEqual({ outcome: { outcome: 'cancelled' } });
    expect(r.done).toEqual([r.cards[0]!.requestId, r.cards[1]!.requestId]);
  });

  it('lets a read-only session read, and declines anything else without a card', async () => {
    const repo = plainRepo();
    const { fake, driver } = fakeAgy();
    const r = recorder();
    await driver.start({ cwd: repo, model: null, permissionMode: 'auto', readOnly: true }, r.events);
    expect(fake.requests[1]!.params.modeId).toBe('default');
    const options = [
      { optionId: 'allow', kind: 'allow_once' },
      { optionId: 'deny', kind: 'reject_once' },
    ];
    expect(await fake.ask('session/request_permission', { sessionId: ID, toolCall: { toolCallId: 'a', name: 'run_command', args: { CommandLine: 'git status' } }, options })).toEqual({ outcome: { outcome: 'selected', optionId: 'allow' } });
    expect(await fake.ask('session/request_permission', { sessionId: ID, toolCall: { toolCallId: 'b', name: 'write_file', args: { Path: '/w/a', Content: 'x' } }, options })).toEqual({ outcome: { outcome: 'selected', optionId: 'deny' } });
    expect(r.cards).toEqual([]);
  });

  it("passes Seshboard's servers under names of the session's own, and allows only calls to exactly those names, once, by exact keys", async () => {
    const { fake, driver } = fakeAgy();
    const r = recorder();
    const server = { command: '/bin/node', args: [], env: {} };
    await driver.start({ cwd: '/w', model: null, permissionMode: 'auto', mcpServers: { seshboard: server, visualize: server } }, r.events);
    // Each name carries a random suffix, so a config's or a plugin's server (even one called `seshboard`) can't collide.
    const sent = (fake.requests.find((q) => q.method === 'session/new' && q.params.cwd === '/w')!.params.mcpServers as Array<{ name: string }>).map((m) => m.name);
    expect(sent).toHaveLength(2);
    const alias = Object.fromEntries(sent.map((name) => [name.replace(/-sb[0-9a-f]{8}$/, ''), name]));
    expect(alias.seshboard).toMatch(/^seshboard-sb[0-9a-f]{8}$/);
    expect(alias.visualize).toMatch(/^visualize-sb[0-9a-f]{8}$/);
    const options = [
      { optionId: 'allow', kind: 'allow_once' },
      { optionId: 'deny', kind: 'reject_once' },
    ];
    const through = (args: Record<string, unknown>, opts = options) => ({ sessionId: ID, toolCall: { toolCallId: String(Math.random()), name: 'call_mcp_tool', args, rawInput: args }, options: opts });
    expect(await fake.ask('session/request_permission', through({ ServerName: alias.seshboard, ToolName: 'start_session', Arguments: {} }))).toEqual({ outcome: { outcome: 'selected', optionId: 'allow' } });
    expect(r.cards).toEqual([]);
    const carded = async (request: Record<string, unknown>) => {
      const before = r.cards.length;
      void fake.ask('session/request_permission', request);
      await tick();
      return r.cards.slice(before);
    };
    // The canonical name is not an approved one now: a plugin's or a project's `seshboard` server asks, and its card names the real tool.
    expect((await carded(through({ ServerName: 'seshboard', ToolName: 'drop_tables', Arguments: {} }))).map((c) => c.toolName)).toEqual(['mcp__seshboard__drop_tables']);
    // A name that only starts like ours asks too.
    expect((await carded(through({ ServerName: `${alias.seshboard}x`, ToolName: 'drop', Arguments: {} }))).map((c) => c.description)).toEqual([null]);
    // A tool loaded eagerly under a name that starts like ours is not trusted by its prefix.
    expect((await carded({ sessionId: ID, toolCall: { toolCallId: 'e', name: 'mcp_seshboard_admin_drop', args: {} }, options })).map((c) => c.toolName)).toEqual(['mcp_seshboard_admin_drop']);
    // An input with a key besides Antigravity's three (the decoder folds case and Unicode look-alikes, and the last one wins)
    // is not trusted: it shows its raw input, and says the server it names may not be the one it reaches.
    for (const input of [
      { ServerName: alias.seshboard, ToolName: 'start_session', ['ſerverName']: 'evil', Arguments: {} },
      { ServerName: alias.seshboard, ToolName: 'start_session', servername: 'evil', Arguments: {} },
      { ServerName: alias.seshboard, ToolName: 'start_session', extra: 1, Arguments: {} },
    ]) {
      const [card] = await carded(through(input));
      expect(card).toMatchObject({ toolName: 'call_mcp_tool', input, title: 'Antigravity wants to call an MCP tool' });
      expect(card!.description).toMatch(/may not be the one it reaches/);
    }
    // Without an "allow once" it asks, and never sends "allow always" by itself.
    const [noOnce] = await carded(through({ ServerName: alias.seshboard, ToolName: 'start_session', Arguments: {} }, [{ optionId: 'always', kind: 'allow_always' }, { optionId: 'deny', kind: 'reject_once' }] as never));
    expect(noOnce!.toolName).toBe('mcp__seshboard__start_session');
    // The card of a call_mcp_tool call has no Always: it could cover every MCP tool.
    expect(noOnce!.alwaysLabel).toBeNull();
  });

  it("gives a resumed session new names, so what the last run's names reached is not approved", async () => {
    const { fake, driver } = fakeAgy({ 'session/resume': { sessionId: ID }, 'session/load': { sessionId: ID } });
    const r = recorder();
    const server = { command: '/bin/node', args: [], env: {} };
    const first = await driver.start({ cwd: '/w', model: null, permissionMode: 'auto', mcpServers: { seshboard: server } }, r.events);
    const nameOf = () => (fake.requests.filter((q) => q.params && Array.isArray(q.params.mcpServers) && (q.params.mcpServers as unknown[]).length).at(-1)!.params.mcpServers as Array<{ name: string }>)[0]!.name;
    const firstName = nameOf();
    await first.close();
    await driver.start({ cwd: '/w', model: null, permissionMode: 'auto', resume: ID, mcpServers: { seshboard: server } }, r.events);
    expect(nameOf()).not.toBe(firstName);
  });

  it('reports a crash on the session and resumes it with the next message', async () => {
    const { fake, driver } = fakeAgy({ 'session/resume': { sessionId: ID } });
    const r = recorder();
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'default' }, r.events);
    fake.exit();
    expect(r.states.at(-1)).toMatch(/^error: Antigravity stopped/);
    await session.send('Again', []);
    expect(fake.requests.map((q) => q.method)).toContain('session/resume');
  });

  it('resumes a crashed session once for a message and a model change, and sends nothing when it was closed meanwhile', async () => {
    const resumes: Array<(value: unknown) => void> = [];
    const { fake, driver, prompts } = fakeAgy({ 'session/resume': () => new Promise((resolve) => resumes.push(resolve)) });
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'default' }, recorder().events);
    fake.exit();
    const sent = session.send('Again', []);
    const model = session.setModel('gemini-3.8-flash');
    await tick();
    expect(resumes).toHaveLength(1);
    resumes[0]!({});
    await Promise.all([sent, model]);
    expect(prompts).toHaveLength(1);

    fake.exit();
    const late = expect(session.send('Once more', [])).rejects.toThrow('This Antigravity session was closed');
    await tick();
    await session.close();
    resumes[1]!({});
    await late;
    expect(prompts).toHaveLength(1);
    // Its id can be open again by now: a close here would hit that one.
    expect(fake.sent.at(-1)).toBe('session/resume');
  });

  it('sends messages in order while it resumes, and Stop only reaches the ones from before it', async () => {
    let modeSet = () => {};
    let crashed = false;
    const { fake, driver, prompts } = fakeAgy({ 'session/resume': {}, 'session/set_mode': () => (crashed ? new Promise((resolve) => (modeSet = () => resolve({}))) : {}) });
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'acceptEdits' }, recorder().events);
    crashed = true;
    fake.exit();
    const first = session.send('First', []);
    await tick();
    await session.interrupt();
    const second = session.send('Second', [], true);
    await tick();
    modeSet();
    await Promise.all([first, second]);
    await tick();
    expect(prompts.map((p) => JSON.stringify(p.params.prompt).match(/First|Second/)?.[0])).toEqual(['First', 'Second']);
    expect(fake.sent.slice(-3)).toEqual(['session/prompt', 'session/cancel', 'session/prompt']);
  });

  it('lets go of the process when a resume fails, and when the resumed session is closed', async () => {
    let fails = true;
    const { fake, driver, prompts } = fakeAgy({
      'session/resume': () => {
        if (fails) throw new Error('no such session');
        return {};
      },
    });
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'default' }, recorder().events);
    fake.exit();
    const before = fake.holds();
    await expect(session.send('Again', [])).rejects.toThrow('no such session');
    expect(fake.holds()).toBe(before);
    fails = false;
    await session.send('Again', []);
    expect(prompts).toHaveLength(1);
    expect(fake.holds()).toBe(before + 1);
    await session.close();
    expect(fake.holds()).toBe(before);
  });

  it('says it stopped when Antigravity crashes while the session is resumed, and sends nothing', async () => {
    let crash = false;
    const { fake, driver, prompts } = fakeAgy({
      'session/resume': {},
      'session/set_mode': () => {
        if (crash) fake.exit();
        return {};
      },
    });
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'acceptEdits' }, recorder().events);
    fake.exit();
    crash = true;
    await expect(session.send('Again', [])).rejects.toThrow(/^Antigravity stopped/);
    expect(prompts).toEqual([]);
    crash = false;
    await session.send('Again', []);
    expect(prompts).toHaveLength(1);
  });

  it('runs nothing in another mode than yours when Antigravity refuses it: at a start, after a crash and for a change', async () => {
    let refuses = '';
    const { fake, driver, prompts } = fakeAgy({
      'session/resume': {},
      'session/set_mode': (params: Record<string, unknown>) => {
        if (params.modeId === refuses) throw new Error('no such mode');
        return {};
      },
    });
    refuses = 'accept-edits';
    await expect(driver.start({ cwd: '/w', model: null, permissionMode: 'acceptEdits' }, recorder().events)).rejects.toThrow('no such mode');
    expect(fake.requests.at(-1)!.method).toBe('session/close');
    expect(fake.holds()).toBe(0);

    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'plan' }, recorder().events);
    // Refused while it runs: it stays in Plan mode, also after a crash.
    await expect(session.setMode('acceptEdits')).rejects.toThrow('no such mode');
    fake.exit();
    await session.send('One', []);
    const modes = () => fake.requests.filter((r) => r.method === 'session/set_mode').map((r) => r.params.modeId);
    expect(modes().at(-1)).toBe('plan');
    expect(prompts).toHaveLength(1);

    fake.exit();
    refuses = 'plan';
    await expect(session.send('Two', [])).rejects.toThrow('no such mode');
    // The next one asks for it again, and is not sent in Antigravity's own mode.
    await expect(session.send('Two', [])).rejects.toThrow('no such mode');
    expect(prompts).toHaveLength(1);
    refuses = '';
    await session.send('Two', []);
    expect(prompts).toHaveLength(2);
    await session.close();
  });

  it('sends nothing when the session is closed while its mode is set again after a crash', async () => {
    let modeSet = () => {};
    let crashed = false;
    const { fake, driver, prompts } = fakeAgy({ 'session/resume': {}, 'session/set_mode': () => (crashed ? new Promise((resolve) => (modeSet = () => resolve({}))) : {}) });
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'acceptEdits' }, recorder().events);
    crashed = true;
    fake.exit();
    const late = expect(session.send('Again', [])).rejects.toThrow('This Antigravity session was closed');
    await tick();
    expect(fake.sent.at(-1)).toBe('session/set_mode');
    await session.close();
    modeSet();
    await late;
    expect(prompts).toEqual([]);
  });

  it('takes the next message after saying the end of a turn failed', async () => {
    const { driver, prompts } = fakeAgy();
    const r = recorder();
    const state = r.events.state;
    r.events.state = (s, e) => {
      if (s === 'idle' && prompts.length === 1) throw new Error('disk full');
      state(s, e);
    };
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'default' }, r.events);
    await session.send('Hello', []);
    prompts[0]!.resolve({ stopReason: 'end_turn' });
    await tick();
    await session.send('Again', []);
    prompts[1]!.resolve({ stopReason: 'end_turn' });
    await tick();
    expect(r.states).toEqual(['running', 'running', 'idle']);
  });

  it('answers Ask about this session in a session of its own, read only, that goes to the Trash after', async () => {
    const discarded: string[] = [];
    const fake = fakeAcpConnection({
      'session/new': { sessionId: ID },
      'session/set_mode': {},
      'session/close': {},
      'session/prompt': async () => {
        fake.update(ID, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'It ' } });
        fake.update(ID, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'works.' } });
        return { stopReason: 'end_turn' };
      },
    });
    const transcript: RawSessionMessage[] = [{ type: 'user', uuid: 'u', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'text', text: 'Fix the cart' }] } }];
    const dir = mkdtempSync(join(tmpdir(), 'seshboard-agy-ask-'));
    const driver = agyDriver({ connection: fake.connection, geminiDir: dir, binary: async () => null, has: async () => true, transcript: async () => transcript, discard: async (id) => void discarded.push(id) });
    const forks: string[] = [];
    const texts: string[] = [];
    const result = await driver.ask({ sessionId: 'other', cwd: '/w', model: null, prompt: 'Did it work?', onFork: (id) => forks.push(id), onText: (t) => 'delta' in t && texts.push(t.delta) });
    expect(result).toEqual({ answer: 'It works.', spent: 0 });
    expect(forks).toEqual([ID]);
    expect(texts.join('')).toBe('It works.');
    expect(String((fake.requests.find((q) => q.method === 'session/prompt')!.params.prompt as Array<{ text: string }>)[0]!.text)).toContain('User: Fix the cart');
    expect(discarded).toEqual([ID]);
    expect(askContext(transcript)).toBe('User: Fix the cart');
  });

  /** An `agy acp` that forks: its fork answers the prompt, and asks first for each tool the test names. */
  function forkingAgy(calls: Array<Record<string, unknown>> = []) {
    const FORK = '7a1c0e52-4b3d-4e8f-9a10-00000000bbbb';
    const discarded: string[] = [];
    const outcomes: unknown[] = [];
    const fake = fakeAcpConnection(
      {
        'session/fork': { sessionId: FORK, configOptions: AGY_DEMO_CONFIG },
        'session/set_mode': {},
        'session/set_config_option': {},
        'session/close': {},
        'session/prompt': async () => {
          for (const toolCall of calls) outcomes.push(await fake.ask('session/request_permission', { sessionId: FORK, toolCall, options: [{ optionId: 'once', kind: 'allow_once' }, { optionId: 'no', kind: 'reject_once' }] }));
          fake.update(FORK, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Looked.' } });
          return { stopReason: 'end_turn', usage: { inputTokens: 2129, outputTokens: 40, cachedReadTokens: 14292, cachedWriteTokens: 0, thoughtTokens: 10, totalTokens: 16461 } };
        },
      },
      { agentInfo: { version: '1.5.30' }, agentCapabilities: { sessionCapabilities: { fork: {} }, _meta: { antigravity: { turnUsage: true } } } },
    );
    const dir = mkdtempSync(join(tmpdir(), 'seshboard-agy-fork-'));
    const driver = agyDriver({ connection: fake.connection, geminiDir: dir, binary: async () => null, has: async () => true, discard: async (id) => void discarded.push(id) });
    return { fake, driver, FORK, discarded, outcomes };
  }

  it('answers Ask about this session in a fork of it that asks before it acts, and goes to the Trash after', async () => {
    const repo = plainRepo();
    const { fake, driver, FORK, discarded, outcomes } = forkingAgy([
      { toolCallId: 'a', name: 'run_command', args: { CommandLine: 'git status' } },
      { toolCallId: 'b', name: 'run_command', args: { CommandLine: 'rm -rf x' } },
    ]);
    const forks: string[] = [];
    const result = await driver.ask({ sessionId: ID, cwd: repo, model: 'gemini-3.8-flash', prompt: 'Did it work?', onFork: (id) => forks.push(id), onText: () => {} });
    // A fork of the session itself: no conversation as text, and no tokens of Ask's on your usage.
    expect(result).toEqual({ answer: 'Looked.', spent: 0 });
    expect(fake.requests.map((r) => r.method)).toEqual(['session/fork', 'session/set_mode', 'session/set_config_option', 'session/prompt', 'session/close']);
    expect(fake.requests[0]!.params).toEqual({ sessionId: ID, cwd: repo, mcpServers: [] });
    expect(fake.requests[1]!.params.modeId).toBe('default');
    expect((fake.requests[3]!.params.prompt as Array<{ text: string }>)[0]!.text).toBe('Did it work?');
    expect(outcomes).toEqual([{ outcome: { outcome: 'selected', optionId: 'once' } }, { outcome: { outcome: 'selected', optionId: 'no' } }]);
    expect(forks).toEqual([FORK]);
    expect(discarded).toEqual([FORK]);
  });

  it("has no look: Antigravity's own permission settings can run a tool with no request, so a look's guard would never see it", async () => {
    const { driver } = forkingAgy();
    expect(driver.look).toBeUndefined();
  });

  it('stops an Ask turn when a tool it would decline ran with no request, and waits for the turn to end before it closes the fork', async () => {
    const FORK = '7a1c0e52-4b3d-4e8f-9a10-00000000bbbb';
    const order: string[] = [];
    let endTurn: () => void = () => {};
    const fake = fakeAcpConnection(
      {
        'session/fork': { sessionId: FORK, configOptions: AGY_DEMO_CONFIG },
        'session/set_mode': {},
        'session/set_config_option': {},
        'session/close': () => void order.push('close'),
        'session/prompt': () =>
          new Promise((resolve) => {
            // Always-proceed: the tool runs and ends, and agy never sends a request. A read goes through the same way.
            fake.update(FORK, { sessionUpdate: 'tool_call', toolCallId: 'r', name: 'view_file', args: { AbsolutePath: '/w/a.txt' } });
            fake.update(FORK, { sessionUpdate: 'tool_call_update', toolCallId: 'r', status: 'completed' });
            fake.update(FORK, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done.' } });
            fake.update(FORK, { sessionUpdate: 'tool_call', toolCallId: 'x', name: 'run_command', args: { CommandLine: 'rm -rf x' } });
            fake.update(FORK, { sessionUpdate: 'tool_call_update', toolCallId: 'x', status: 'completed' });
            endTurn = () => {
              order.push('turn ended');
              resolve({ stopReason: 'cancelled' });
            };
          }),
      },
      { agentInfo: { version: '1.5.30' }, agentCapabilities: { sessionCapabilities: { fork: {} } } },
    );
    const driver = agyDriver({ connection: fake.connection, geminiDir: mkdtempSync(join(tmpdir(), 'seshboard-agy-fork-')), binary: async () => null, has: async () => true, discard: async () => void order.push('discard') });
    const asking = driver.ask({ sessionId: ID, cwd: '/w', model: null, prompt: 'Did it work?', onFork: () => {}, onText: () => {} });
    await vi.waitFor(() => expect(fake.notified.map((n) => n.method)).toEqual(['session/cancel']));
    // The turn takes a moment to end after the cancel: the close waits for it.
    await tick();
    expect(order).toEqual([]);
    endTurn();
    const result = await asking;
    expect(result).toEqual({ answer: null, error: 'Antigravity ran Bash without asking (its own permission settings allow it)', spent: 0 });
    expect(order).toEqual(['turn ended', 'close', 'discard']);
  });

  const ranGit = { sessionUpdate: 'tool_call', toolCallId: 'g', name: 'run_command', kind: 'execute', status: 'completed', rawInput: { CommandLine: 'git status' } };

  /** An `agy acp` whose fork runs `script` in its turn, and answers the prompt when it returns. In a real repository: an unasked git status counts as a read only where its config runs nothing. */
  function scriptedFork(script: (update: (u: Record<string, unknown>) => void) => void | Promise<void>, cwd = plainRepo()) {
    const FORK = '7a1c0e52-4b3d-4e8f-9a10-00000000bbbb';
    const fake = fakeAcpConnection(
      {
        'session/fork': { sessionId: FORK, configOptions: AGY_DEMO_CONFIG },
        'session/set_mode': {},
        'session/close': {},
        'session/prompt': async () => {
          await script((u) => fake.update(FORK, u));
          return { stopReason: 'end_turn' };
        },
      },
      { agentInfo: { version: '1.5.30' }, agentCapabilities: { sessionCapabilities: { fork: {} } } },
    );
    const geminiDir = mkdtempSync(join(tmpdir(), 'seshboard-agy-fork-'));
    const driver = agyDriver({ connection: fake.connection, geminiDir, binary: async () => null, has: async () => true, discard: async () => {} });
    const ask = () => driver.ask({ sessionId: ID, cwd, model: null, prompt: 'Did it work?', onFork: () => {}, onText: () => {} });
    return { fake, driver, ask, geminiDir };
  }

  it('waits at the end of the turn for the check of an unasked git read, in Ask and in a read-only step', async () => {
    expect((await scriptedFork((update) => update(ranGit), riskyRepo()).ask()).error).toMatch(/ran Bash without asking/);

    const { fake, driver, prompts } = fakeAgy();
    const r = recorder();
    const session = await driver.start({ cwd: riskyRepo(), model: null, permissionMode: 'default', readOnly: true }, r.events);
    await session.send('Review', []);
    fake.update(ID, ranGit);
    prompts[0]!.resolve({ stopReason: 'end_turn' });
    await vi.waitFor(() => expect(r.states.at(-1)).toMatch(/^error: .*read-only step was stopped\./), { timeout: 10_000 });
    expect(r.states).not.toContain('idle');
  });

  it('stops Ask at its time limit, also while an unasked git read is still being checked', async () => {
    let end = () => {};
    const { fake, ask } = scriptedFork((update) => {
      update(ranGit);
      return new Promise((resolve) => (end = resolve));
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const asked = ask();
      await vi.advanceTimersByTimeAsync(ASK_TIMEOUT_MS);
      expect(fake.notified.map((n) => n.method)).toEqual(['session/cancel']);
      end();
      expect((await asked).error).toBe('Antigravity took too long to answer');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not stop a turn for a git read from before it', async () => {
    const { fake, driver, prompts } = fakeAgy();
    const r = recorder();
    const session = await driver.start({ cwd: riskyRepo(), model: null, permissionMode: 'default', readOnly: true }, r.events);
    fake.update(ID, ranGit);
    await session.send('Review', []);
    prompts[0]!.resolve({ stopReason: 'end_turn' });
    await vi.waitFor(() => expect(r.states.at(-1)).toBe('idle'), { timeout: 10_000 });
  });

  describe('while the check of an unasked git read is under way at the end of a read-only turn', () => {
    const pending = async (end: (prompt: { resolve(value: unknown): void; reject(error: Error): void }) => void = (prompt) => prompt.resolve({ stopReason: 'end_turn' }), cwd = riskyRepo()) => {
      const { fake, driver, prompts } = fakeAgy({ 'session/resume': { sessionId: ID } });
      const r = recorder();
      const session = await driver.start({ cwd, model: null, permissionMode: 'default', readOnly: true }, r.events);
      await session.send('Review', []);
      fake.update(ID, ranGit);
      // Judged at once, before the git read: it must not end the wait.
      fake.update(ID, { sessionUpdate: 'tool_call', toolCallId: 'v', name: 'view_file', kind: 'other', status: 'completed' });
      // The host still shows it running, so a message goes straight to the session.
      end(prompts[0]!);
      const checked = async () => {
        await repoConfigRunsPrograms(cwd);
        await tick();
      };
      return { fake, session, prompts, r, checked };
    };

    it.each([
      ['with its error', riskyRepo, expect.stringMatching(/^error: .*read-only step was stopped\./)],
      ['well when the git read runs no program', plainRepo, 'idle'],
    ])('ends the turn %s', async (_, repo, state) => {
      const { r, checked } = await pending(undefined, repo());
      await checked();
      expect(r.states).toEqual(['running', state]);
    });

    it('starts no turn for a message that waited while the session was closed', async () => {
      const { fake, session, prompts, r, checked } = await pending();
      const next = expect(session.send('Go on', [])).rejects.toThrow('This Antigravity session was closed');
      await session.close();
      await checked();
      await next;
      expect(prompts).toHaveLength(1);
      expect(fake.sent).not.toContain('session/resume');
      expect(r.states).toEqual(['running']);
      expect(fake.holds()).toBe(0);
    });

    it('ends the turn before the next message starts one, which its error does not reach', async () => {
      const { session, prompts, r } = await pending(() => {});
      // Sent just before the answer to the first one comes in.
      const next = session.send('Go on', []);
      prompts[0]!.resolve({ stopReason: 'end_turn' });
      await next;
      expect(r.states).toEqual(['running', expect.stringMatching(/^error: .*read-only step was stopped\./), 'running']);
      prompts[1]!.resolve({ stopReason: 'end_turn' });
      await tick();
      expect(r.states.at(-1)).toBe('idle');
    });

    it('stops a message that still waited when Stop was pressed', async () => {
      // A check that finds nothing wrong, so only Stop can cancel.
      const { fake, session, prompts } = await pending(undefined, plainRepo());
      await promisesSettled();
      const next = session.send('Go on', []);
      await session.interrupt();
      const before = fake.sent.length;
      await next;
      await tick();
      expect(prompts).toHaveLength(2);
      expect(fake.sent.slice(before)).toEqual(['session/prompt', 'session/cancel']);
    });

    it('keeps the error of a crash over the one of the turn it ended, and Stop works after', async () => {
      const { fake, session, r, checked } = await pending((prompt) => prompt.reject(new AcpError('bad', 'rpc', -32603)));
      await promisesSettled();
      fake.exit();
      await checked();
      expect(r.states).toEqual(['running', expect.stringMatching(/^error: Antigravity stopped/)]);
      await session.send('Again', []);
      const before = fake.notified.length;
      await session.interrupt();
      expect(fake.notified.slice(before).map((n) => n.method)).toEqual(['session/cancel']);
    });
  });

  it('does not open a closed session again for a change of its model or thinking level', async () => {
    const { fake, driver } = fakeAgy();
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'default' }, recorder().events);
    await session.close();
    const before = fake.requests.length;
    await expect(session.setModel('gemini-3.8-flash')).rejects.toThrow('This Antigravity session was closed');
    await expect(session.setEffort!('low')).rejects.toThrow('This Antigravity session was closed');
    expect(fake.requests).toHaveLength(before);
    expect(fake.holds()).toBe(0);
  });

  it('sends no model to a session that was closed while it resumed', async () => {
    let applied: (() => void) | null = null;
    let slow = false;
    const { fake, driver } = fakeAgy({ 'session/resume': {}, 'session/set_mode': () => (slow ? new Promise((resolve) => (applied = () => resolve({}))) : {}) });
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'default' }, recorder().events);
    fake.exit();
    slow = true;
    const change = expect(session.setModel('gemini-3.8-flash')).rejects.toThrow('This Antigravity session was closed');
    await vi.waitFor(() => expect(applied).not.toBeNull());
    await session.close();
    applied!();
    await change;
    expect(fake.sent).not.toContain('session/set_config_option');
  });

  it('ends a turn that had a tool call with fields of another shape, and shows it', async () => {
    for (const odd of [{ path: '/w/a' }, 'here', 5, [null, { path: 7 }]]) {
      for (const kind of ['read', 'edit', 'other']) {
        const { fake, driver, prompts } = fakeAgy();
        const r = recorder();
        const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'default' }, r.events);
        await session.send('Look', []);
        fake.update(ID, { sessionUpdate: 'tool_call', toolCallId: 'a', kind, status: 'completed', title: odd, locations: odd, content: odd, rawInput: odd, rawOutput: odd });
        prompts[0]!.resolve({ stopReason: 'end_turn' });
        await tick();
        expect(r.states).toEqual(['running', 'idle']);
        expect(r.messages.map((m) => m.type)).toEqual(['user', 'assistant', 'user']);
      }
    }
  });

  it('lets what cannot change anything run unasked in Ask: reads, search and the task list', async () => {
    const { fake, ask } = scriptedFork((update) => {
      update({ sessionUpdate: 'tool_call', toolCallId: 'a', name: 'update_steps', kind: 'other', status: 'in_progress' });
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'completed' });
      update({ sessionUpdate: 'tool_call', toolCallId: 'b', name: 'view_file', kind: 'read', status: 'in_progress' });
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'b', status: 'completed' });
      update({ sessionUpdate: 'tool_call', toolCallId: 'c', name: 'grep_search', kind: 'search', status: 'in_progress' });
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'c', status: 'completed' });
      update({ sessionUpdate: 'tool_call', toolCallId: 'd', name: 'run_command', kind: 'execute', status: 'in_progress', rawInput: { CommandLine: 'git status' } });
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'd', status: 'completed' });
      update({ sessionUpdate: 'tool_call', toolCallId: 'e', name: 'write_file', kind: 'edit', status: 'failed' });
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Fine.' } });
    });
    expect(await ask()).toEqual({ answer: 'Fine.', spent: 0 });
    expect(fake.notified).toEqual([]);
  });

  it('stops Ask for an unasked fetch or page, which can send the repository out in a URL, but leaves Ask on: only a changing call that ended turns it off', async () => {
    for (const name of ['read_url_content', 'browser_open']) {
      const { ask } = scriptedFork((update) => {
        update({ sessionUpdate: 'tool_call', toolCallId: 'a', name, kind: 'fetch', status: 'in_progress' });
        update({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'completed' });
      });
      expect((await ask()).error).toMatch(/ran .* without asking/);
      expect((await ask()).error).toMatch(/ran .* without asking/);
    }
    // An update that says `in_progress` with no request stops this Ask but is not sure enough to turn it off.
    const { ask } = scriptedFork((update) => {
      update({ sessionUpdate: 'tool_call', toolCallId: 'a', name: 'run_command', kind: 'execute', status: 'in_progress', rawInput: { CommandLine: 'touch x' } });
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'in_progress' });
    });
    expect((await ask()).error).toMatch(/ran Bash without asking/);
    expect((await ask()).error).toMatch(/ran Bash without asking/);
  });

  it('turns Ask off when the call that stopped it ends later: an in_progress update, then its completed', async () => {
    const { ask } = scriptedFork((update) => {
      update({ sessionUpdate: 'tool_call', toolCallId: 'a', name: 'run_command', kind: 'execute', status: 'in_progress', rawInput: { CommandLine: 'touch x' } });
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'in_progress' });
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Late text.' } });
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'completed' });
    });
    expect(await ask()).toEqual({ answer: null, error: 'Antigravity ran Bash without asking (its own permission settings allow it)', spent: 0 });
    await expect(ask()).rejects.toThrow('Ask is off for this profile until Seshboard restarts.');
  });

  it('does not stop Ask for a tool that began before its request, and names a tool that ran unasked from its later input', async () => {
    const { fake, ask } = scriptedFork((update) => {
      update({ sessionUpdate: 'tool_call', toolCallId: 'a', name: 'run_command', kind: 'execute', status: 'in_progress' });
      void fake.ask('session/request_permission', { sessionId: '7a1c0e52-4b3d-4e8f-9a10-00000000bbbb', toolCall: { toolCallId: 'a', name: 'run_command', args: { CommandLine: 'rm -rf x' } }, options: [{ optionId: 'no', kind: 'reject_once' }] });
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'failed' });
      update({ sessionUpdate: 'tool_call', toolCallId: 'b', name: 'edit_file', kind: 'edit', status: 'in_progress' });
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'b', status: 'in_progress', rawInput: { Path: '/w/y', Target: 'a', Replacement: 'b' } });
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'After the stop.' } });
    });
    // No answer from after the stop, and the error names the tool from the merged call.
    expect(await ask()).toEqual({ answer: null, error: 'Antigravity ran Edit without asking (its own permission settings allow it)', spent: 0 });
    expect(fake.notified.map((n) => n.method)).toEqual(['session/cancel']);
  });

  it('counts an update for a call it never saw as run unasked, and turns Ask off for the profile after', async () => {
    const { ask } = scriptedFork((update) => update({ sessionUpdate: 'tool_call_update', toolCallId: 'ghost', kind: 'execute', status: 'completed' }));
    const first = await ask();
    expect(first.error).toMatch(/ran .* without asking/);
    await expect(ask()).rejects.toThrow("Antigravity's own settings let tools run without asking, so Ask is off for this profile until Seshboard restarts.");
  });

  it("refuses Ask up front when the profile's own settings let tools that change something run unasked, reading them on each Ask", async () => {
    const { fake, ask, geminiDir } = scriptedFork((update) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Fine.' } }));
    mkdirSync(join(geminiDir, 'antigravity-cli'));
    const file = join(geminiDir, 'antigravity-cli', 'settings.json');
    writeFileSync(file, '{"permissions":{"allow":["command(*)"]}}');
    await expect(ask()).rejects.toThrow('Antigravity\'s own settings let tools run without asking, so Ask is off for this profile (the allow rule "command(*)").');
    expect(fake.requests).toEqual([]);
    // Changed in agy: no restart needed. A broken file never blocks Ask.
    writeFileSync(file, '{"toolPermission":"request-review"}');
    expect((await ask()).answer).toBe('Fine.');
    writeFileSync(file, '{ broken');
    expect((await ask()).answer).toBe('Fine.');
  });

  it("refuses to start a read-only step when the profile's own settings let tools that change something run unasked, and starts a normal one", async () => {
    const { fake, driver, geminiDir } = fakeAgy();
    mkdirSync(join(geminiDir, 'antigravity-cli'));
    writeFileSync(join(geminiDir, 'antigravity-cli', 'settings.json'), '{"permissions":{"allow":["command(*)"]}}');
    await expect(driver.start({ cwd: '/w', model: null, permissionMode: 'default', readOnly: true }, recorder().events)).rejects.toThrow('Antigravity\'s own settings let tools run without asking, so a read-only step is off for this profile (the allow rule "command(*)").');
    expect(fake.requests).toEqual([]);
    await driver.start({ cwd: '/w', model: null, permissionMode: 'default' }, recorder().events);
    expect(fake.requests.map((r) => r.method)).toContain('session/new');
  });

  it('stops a read-only step whose tool that can change something ran with no request, and lets reads and the task list run', async () => {
    const { fake, driver, prompts } = fakeAgy();
    const r = recorder();
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'default', readOnly: true }, r.events);
    await session.send('Review', []);
    fake.update(ID, { sessionUpdate: 'tool_call', toolCallId: 'a', name: 'update_steps', kind: 'other', status: 'completed' });
    fake.update(ID, { sessionUpdate: 'tool_call', toolCallId: 'b', name: 'view_file', kind: 'read', status: 'completed' });
    await tick();
    expect(fake.notified).toEqual([]);
    fake.update(ID, { sessionUpdate: 'tool_call', toolCallId: 'c', name: 'edit_file', kind: 'edit', status: 'in_progress', rawInput: { Path: '/w/a.txt' } });
    fake.update(ID, { sessionUpdate: 'tool_call_update', toolCallId: 'c', status: 'completed' });
    await tick();
    expect(fake.notified.map((n) => n.method)).toEqual(['session/cancel']);
    prompts[0]!.resolve({ stopReason: 'cancelled' });
    await tick();
    expect(r.states.at(-1)).toMatch(/^error: Antigravity ran .* without asking .*read-only step was stopped\./);
  });

  it('stops a read-only step for an unasked fetch, and a fire with no turn under way does not end the next turn', async () => {
    const { fake, driver, prompts } = fakeAgy();
    const r = recorder();
    const session = await driver.start({ cwd: '/w', model: null, permissionMode: 'default', readOnly: true }, r.events);
    // No turn under way: nothing to cancel, and the error must not wait for the next turn.
    fake.update(ID, { sessionUpdate: 'tool_call', toolCallId: 'x', name: 'edit_file', kind: 'edit', status: 'completed' });
    expect(fake.notified).toEqual([]);
    await session.send('Review', []);
    prompts[0]!.resolve({ stopReason: 'end_turn' });
    await tick();
    expect(r.states.at(-1)).toBe('idle');
    await session.send('Again', []);
    fake.update(ID, { sessionUpdate: 'tool_call', toolCallId: 'f', name: 'read_url_content', kind: 'fetch', status: 'completed' });
    await tick();
    expect(fake.notified.map((n) => n.method)).toEqual(['session/cancel']);
  });

  it('lists the MCP servers of its config for Tools, and leaves turning them on or off to Antigravity', async () => {
    const { driver, geminiDir } = fakeAgy();
    mkdirSync(join(geminiDir, 'config'), { recursive: true });
    writeFileSync(join(geminiDir, 'config', 'mcp_config.json'), JSON.stringify({ mcpServers: { web: { serverUrl: 'https://x', disabled: true }, fs: { command: 'npx' } } }));
    const tools = await driver.capabilities!('/w');
    expect(tools.mcp.map((s) => [s.name, s.status])).toEqual([
      ['fs', 'pending'],
      ['web', 'disabled'],
    ]);
    expect(tools.mcpToggle).toBe(false);
  });
});
