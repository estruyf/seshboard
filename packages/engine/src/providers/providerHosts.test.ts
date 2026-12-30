import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Effort, PermissionDecision, PermissionMode, PermissionRequest, SessionHostInfo } from '@seshboard/protocol';
import type { TurnOutcome } from '../host/sessionHost.ts';
import type { StoredUpNext } from '../host/upNextStore.ts';
import { RoutedHostManager } from './routedHosts.ts';
import { UnreadError, type DriverEvents, type DriverSession, type ProviderAdapter, type ProviderDriver } from './provider.ts';
import { openCacheDatabase, type CacheDatabase } from '../db/database.ts';
import { LimitStore } from '../usageLimit/limitStore.ts';
import { UsageLimits } from '../usageLimit/usageLimits.ts';
import { ProviderHosts, type ProviderHostsDeps } from './providerHosts.ts';
import { plainRepo } from '../system/testing.ts';

const ID = 'c0ffee00-0000-4000-8000-000000000002';

/** A provider whose driver records what it is asked, and lets the test end turns. */
function setup(stored: StoredUpNext[] = [], extra: Partial<ProviderHostsDeps> = {}) {
  const calls: string[] = [];
  const decisions: Array<[string, PermissionDecision]> = [];
  let events: DriverEvents | undefined;
  let steerable = true;
  const session: DriverSession = {
    sessionId: ID,
    canSteer: () => steerable,
    send: async (text, _a, steer) => (calls.push(`${steer ? 'steer' : 'send'}:${text}`), 'm'),
    interrupt: async () => {
      calls.push('interrupt');
      // A stopped turn ends like any other.
      events!.state('idle');
    },
    setModel: async (m) => void calls.push(`model:${m}`),
    setMode: async (m) => void calls.push(`mode:${m}`),
    commands: async () => [{ name: 'review', description: 'Review the changes', argumentHint: '' }],
    capabilities: async () => ({ live: true, mcp: [], agents: [], commands: [], plugins: [] }),
    mcp: async (server, action) => void calls.push(`mcp:${action}:${server}`),
    reloadSkills: async () => void calls.push('reloadSkills'),
    setEffort: async (e) => void calls.push(`effort:${e}`),
    rename: async (title) => void calls.push(`rename:${title}`),
    rewind: async (id, dryRun) => (calls.push(`rewind:${id}:${dryRun}`), { canRewind: true, error: null, files: [], insertions: 0, deletions: 0 }),
    stopTask: async (id) => void calls.push(`stop:${id}`),
    respond: (id, decision) => (decisions.push([id, decision]), void calls.push(`respond:${id}:${decision.behavior}`)),
    close: async () => void calls.push('close'),
  };
  const driver: ProviderDriver = {
    modes: [
      { value: 'default', label: 'Ask', description: '' },
      { value: 'plan', label: 'Plan', description: '' },
    ],
    status: async () => ({ binary: '/c', version: null, signedIn: true, account: null, login: null, problem: null }),
    models: async () => [],
    commands: async () => [{ name: 'init', description: '', argumentHint: '' }],
    start: async (config, e) => ((events = e), calls.push(`start:${config.resume ?? 'new'}:${config.permissionMode}${config.effort ? `:${config.effort}` : ''}${config.readOnly ? ':read-only' : ''}`), session),
    dispose: async () => {},
  };
  const adapter = { id: 'copilot', profileId: 'work-copilot', home: '/c', driver } as unknown as ProviderAdapter;
  const saved = new Map<string, StoredUpNext[]>([[ID, stored]]);
  const settings = new Map<string, { model?: string | null; effort?: Effort | null; permissionMode?: PermissionMode }>();
  let busyElsewhere = false;
  const infos: SessionHostInfo[] = [];
  const turns: TurnOutcome[] = [];
  const hosts = new ProviderHosts({
    providers: () => [adapter],
    profileOf: () => 'work-copilot',
    sessionCwd: () => '/w',
    openElsewhere: async () => busyElsewhere,
    settings: { get: (id) => settings.get(id) ?? null, set: (id, c) => settings.set(id, { ...settings.get(id), ...c }) },
    upNext: { list: (id) => saved.get(id) ?? [], save: (id, m) => saved.set(id, [...m]) },
    onInfo: (info) => infos.push(info),
    onStream: () => {},
    onMessages: () => {},
    onPermission: () => {},
    onPermissionResolved: () => {},
    onTurnEnd: (_id, outcome) => turns.push(outcome),
    onCreated: () => {},
    log: () => {},
    ...extra,
  });
  const last = () => infos.at(-1)!;
  const turn = { start: () => events!.state('running'), end: () => events!.state('idle') };
  return { hosts, driver, session, calls, decisions, saved, settings, last, turn, turns, events: () => events!, canSteer: (on: boolean) => (steerable = on), elsewhere: (on: boolean) => (busyElsewhere = on) };
}

const send = (hosts: ProviderHosts, text: string, mode?: 'queue' | 'steer' | 'now') => hosts.send({ sessionId: ID, text, attachments: [], ...(mode ? { mode } : {}) });

describe('ProviderHosts visuals', () => {
  it("starts and resumes sessions with the visualize server while it is on, and read-only ones without", async () => {
    const started: Array<Record<string, unknown> | undefined> = [];
    const { hosts, driver } = setup();
    const start = driver.start.bind(driver);
    driver.start = (config, events) => (started.push(config.mcpServers), start(config, events));
    const visualize = { command: '/Apps/Seshboard', args: ['/Apps/visualize.js'], env: { ELECTRON_RUN_AS_NODE: '1' } };
    hosts.setVisuals(visualize);
    await send(hosts, 'draw it');
    expect(started).toEqual([{ visualize }]);
  });
});

describe('ProviderHosts unattended runs', () => {
  it('keeps a scheduled run unattended when it is resumed after a close', async () => {
    const started: Array<boolean | undefined> = [];
    const { hosts, driver } = setup();
    const start = driver.start.bind(driver);
    driver.start = (config, events) => (started.push(config.unattended), start(config, events));
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'Nightly', attachments: [], model: null, unattended: true });
    await hosts.close(ID);
    await send(hosts, 'go on');
    expect(started).toEqual([true, true]);
  });
});

describe('ProviderHosts forked steps', () => {
  it("resumes a pipeline step's fork read-only and unattended on its first send, before the runner has recorded the step", async () => {
    const started: Array<[boolean | undefined, boolean | undefined]> = [];
    const { hosts, driver } = setup();
    const start = driver.start.bind(driver);
    driver.start = (config, events) => (started.push([config.readOnly, config.unattended]), start(config, events));
    hosts.markStep(ID, true);
    await send(hosts, 'Review');
    expect(started).toEqual([[true, true]]);
    expect(hosts.working(ID)).toBe(true);
    // Closed, the mark goes: the runner's record says read-only from then on.
    await hosts.close(ID);
    expect(started.at(-1)).toEqual([true, true]);
    await send(hosts, 'again');
    expect(started.at(-1)).toEqual([false, true]);
    // A step that may write is only unattended.
    const other = setup();
    const start2 = other.driver.start.bind(other.driver);
    other.driver.start = (config, events) => (started.push([config.readOnly, config.unattended]), start2(config, events));
    other.hosts.markStep(ID, false);
    await send(other.hosts, 'Build');
    expect(started.at(-1)).toEqual([false, true]);
  });
});

describe('ProviderHosts orchestrator', () => {
  it('starts and resumes an orchestrator with the orchestrator server and its role, and other sessions without', async () => {
    const started: Array<{ servers: unknown; instructions: unknown }> = [];
    const server = { command: '/Apps/Seshboard', args: ['/Apps/orchestrator-mcp.js'], env: { SESHBOARD_ORCHESTRATOR_TOKEN: 'secret' } };
    const { hosts, driver } = setup([], {
      orchestratorServer: async () => server,
      isOrchestrator: (id) => id === ID,
      appendSystemFor: (id) => (id === ID ? 'You are the orchestrator.' : null),
    });
    const start = driver.start.bind(driver);
    driver.start = (config, events) => (started.push({ servers: config.mcpServers, instructions: config.instructions }), start(config, events));
    // Resumed: the engine says it is one.
    await send(hosts, 'go on');
    // New: the start says so, and a plain new session gets neither.
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'Split this', attachments: [], model: null, orchestrator: true, appendSystem: 'You are the orchestrator.' });
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'Fix it', attachments: [], model: null });
    expect(started).toEqual([
      { servers: { orchestrator: server }, instructions: 'You are the orchestrator.' },
      { servers: { orchestrator: server }, instructions: 'You are the orchestrator.' },
      { servers: undefined, instructions: undefined },
    ]);
  });
});

describe('ProviderHosts companions (#424)', () => {
  it("starts a companion in its own folder with its system text and the server's companion role, and resumes it with both", async () => {
    const started: Array<{ servers: unknown; instructions: unknown; resume: unknown }> = [];
    const folder = '/home/.seshboard/companions/nova';
    const asked: Array<string | null> = [];
    const companion = { command: '/Apps/Seshboard', args: ['/Apps/orchestrator-mcp.js'], env: { SESHBOARD_ORCHESTRATOR_ROLE: 'companion' } };
    // The engine gives a companion's own folder the companion role (`sessionsServer`), and its system text on a resume.
    const { hosts, driver } = setup([], {
      sessionsServer: async (_id, cwd) => (asked.push(cwd), cwd === folder ? companion : null),
      sessionCwd: () => folder,
      appendSystemFor: (id) => (id === ID ? 'You are Nova.' : null),
    });
    const start = driver.start.bind(driver);
    driver.start = (config, events) => (started.push({ servers: config.mcpServers, instructions: config.instructions, resume: config.resume ?? null }), start(config, events));
    await hosts.create({ profileId: 'work-copilot', cwd: folder, prompt: 'Hello', attachments: [], model: null, appendSystem: 'You are Nova.' });
    await hosts.close(ID);
    await send(hosts, 'And now?');
    expect(asked).toEqual([folder, folder]);
    expect(started).toEqual([
      { servers: { seshboard: companion }, instructions: 'You are Nova.', resume: null },
      { servers: { seshboard: companion }, instructions: 'You are Nova.', resume: ID },
    ]);
  });

  it('resumes an idle companion anew before its next message when its scope changed, and not while it is unchanged', async () => {
    const started: Array<{ instructions: unknown; resume: unknown }> = [];
    let scope = 'You are Nova. Projects you reach (all the user added): app, other.';
    const { hosts, driver, turn } = setup([], {
      sessionCwd: () => '/home/.seshboard/companions/nova',
      appendSystemFor: (id) => (id === ID ? scope : null),
      systemOutdated: (id, startedWith) => id === ID && startedWith !== scope,
    });
    const start = driver.start.bind(driver);
    driver.start = (config, events) => (started.push({ instructions: config.instructions, resume: config.resume ?? null }), start(config, events));
    await hosts.create({ profileId: 'work-copilot', cwd: '/home/.seshboard/companions/nova', prompt: 'Hello', attachments: [], model: null, appendSystem: scope });
    turn.end();
    await send(hosts, 'Still here?');
    turn.end();
    expect(started).toHaveLength(1);
    scope = 'You are Nova. Projects you reach: app.';
    await send(hosts, 'Check the open issues');
    expect(started).toEqual([
      { instructions: 'You are Nova. Projects you reach (all the user added): app, other.', resume: null },
      { instructions: 'You are Nova. Projects you reach: app.', resume: ID },
    ]);
  });

  it('does not restart an idle session for a changed scope when its provider keeps the system text', async () => {
    let scope = 'You are Nova. Projects you reach: app, other.';
    const { hosts, driver, turn } = setup([], { sessionCwd: () => '/home/.seshboard/companions/nova', appendSystemFor: (id) => (id === ID ? scope : null), systemOutdated: (id, startedWith) => id === ID && startedWith !== scope });
    driver.keepsSystemText = true;
    const started: unknown[] = [];
    const start = driver.start.bind(driver);
    driver.start = (config, events) => (started.push(config.resume ?? null), start(config, events));
    await hosts.create({ profileId: 'work-copilot', cwd: '/home/.seshboard/companions/nova', prompt: 'Hello', attachments: [], model: null, appendSystem: scope });
    turn.end();
    scope = 'You are Nova. Projects you reach: app.';
    await send(hosts, 'Check the open issues');
    expect(started).toEqual([null]);
  });

  it("looks around only where the driver can, in a fork with the look's server, with the tokens it reports", async () => {
    const { hosts, driver } = setup([], { sessionCwd: () => '/home/.seshboard/companions/nova' });
    expect(hosts.canLook('work-copilot')).toBe(false);
    await expect(hosts.lookAround(ID, 'Look around.', { command: 'node', args: [], env: {} }, ['suggest'])).rejects.toThrow('not available');
    const looks: unknown[] = [];
    const usage = [{ model: 'mistral-large-latest', tokens: { input: 900, output: 120, cacheRead: 3_000, cacheWrite: 0 } }];
    let reported: typeof usage | null = usage;
    driver.look = async (params) => (looks.push({ cwd: params.cwd, server: params.server.name, tools: params.tools }), params.onFork('fork-1'), { answer: 'Left one suggestion.', spent: 0, usage: reported });
    expect(hosts.canLook('work-copilot')).toBe(true);
    const server = { command: 'node', args: [], env: { SESHBOARD_ORCHESTRATOR_ROLE: 'look' } };
    expect(await hosts.lookAround(ID, 'Look around.', server, ['suggest'])).toEqual({ answer: 'Left one suggestion.', usage });
    expect(looks).toEqual([{ cwd: '/home/.seshboard/companions/nova', server: 'seshboard', tools: ['suggest'] }]);
    // A provider that reports nothing: unknown, not 0.
    reported = null;
    expect(await hosts.lookAround(ID, 'Look around.', server, ['suggest'])).toEqual({ answer: 'Left one suggestion.', usage: [], usageUnknown: true });
  });
});

describe('ProviderHosts: a session asks to start another', () => {
  it('starts other sessions with the seshboard server, and an orchestrator without it', async () => {
    const started: unknown[] = [];
    const sessions = { command: '/Apps/Seshboard', args: ['/Apps/orchestrator-mcp.js'], env: { SESHBOARD_ORCHESTRATOR_ROLE: 'session' } };
    const orchestrator = { command: '/Apps/Seshboard', args: ['/Apps/orchestrator-mcp.js'], env: {} };
    const { hosts, driver } = setup([], { sessionsServer: async () => sessions, orchestratorServer: async () => orchestrator });
    const start = driver.start.bind(driver);
    driver.start = (config, events) => (started.push(config.mcpServers), start(config, events));
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'Fix it', attachments: [], model: null });
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'Split this', attachments: [], model: null, orchestrator: true });
    expect(started).toEqual([{ seshboard: sessions }, { orchestrator }]);
  });

  it('asks on a card of its own, Allow or Deny, and hears your answer', async () => {
    const asked: PermissionRequest[] = [];
    const { hosts } = setup([], { onPermission: (request) => void asked.push(request) });
    await send(hosts, 'hello');
    const ask = { title: 'Fix lint', prompt: 'Fix the lint errors.', agent: null, workspace: 'worktree' as const };
    const allowed = hosts.askStart(ID, ask);
    expect(asked[0]).toMatchObject({ toolName: 'mcp__seshboard__start_session', title: expect.stringContaining('wants to start a session: Fix lint'), alwaysLabel: null, input: ask });
    expect(asked[0]!.sessionAllow).toBeUndefined();
    expect(hosts.respond(asked[0]!.requestId, { behavior: 'allow' })).toBe(true);
    await expect(allowed).resolves.toBe(true);
    const denied = hosts.askStart(ID, ask);
    hosts.respond(asked[1]!.requestId, { behavior: 'deny' });
    await expect(denied).resolves.toBe(false);
    await expect(hosts.askStart('not-running', ask)).resolves.toBe(false);
  });

  it("asks as the companion on a companion's own chat, naming the project", async () => {
    const asked: PermissionRequest[] = [];
    const { hosts } = setup([], { onPermission: (request) => void asked.push(request), askerFor: (id) => (id === ID ? 'Smokey' : null) });
    await send(hosts, 'hello');
    void hosts.askStart(ID, { title: 'Fix the login', prompt: 'Fix it.', agent: null, workspace: 'worktree', project: 'acme-store' });
    expect(asked[0]!.title).toBe('Smokey wants to start a session in acme-store: Fix the login');
  });

  it('answers always only on a card for another computer that offered Always allow, and keeps the offer out of the input', async () => {
    const asked: PermissionRequest[] = [];
    const { hosts } = setup([], { onPermission: (request) => void asked.push(request) });
    await send(hosts, 'hello');
    const ask = { title: 'Smoke', prompt: 'Run it.', agent: null, workspace: null, computer: 'mystic', project: 'Work app' };
    const always = hosts.askStart(ID, { ...ask, offerAlways: true });
    expect(asked[0]).toMatchObject({ alwaysLabel: 'Allow starts on mystic in Work app', input: ask });
    expect(asked[0]!.input).not.toHaveProperty('offerAlways');
    hosts.respond(asked[0]!.requestId, { behavior: 'allow', always: true });
    await expect(always).resolves.toBe('always');
    // Always on a card that showed no Always allow is a plain Allow.
    const plain = hosts.askStart(ID, ask);
    expect(asked[1]!.alwaysLabel).toBeNull();
    hosts.respond(asked[1]!.requestId, { behavior: 'allow', always: true });
    await expect(plain).resolves.toBe(true);
    // An approval card the same.
    const approval = { tool: 'mcp__seshboard__message_session', input: {}, title: 'wants to pass on your words', description: '', card: { kind: 'message' as const, allowLabel: 'Allow', lines: [], blocks: [], options: [], editor: null, draft: null } };
    const offered = hosts.askApproval(ID, { ...approval, alwaysLabel: 'Allow any approval on mystic in Work app' });
    expect(asked[2]).toMatchObject({ alwaysLabel: 'Allow any approval on mystic in Work app' });
    hosts.respond(asked[2]!.requestId, { behavior: 'allow', always: true });
    await expect(offered).resolves.toMatchObject({ allowed: true, always: true });
    const once = hosts.askApproval(ID, approval);
    hosts.respond(asked[3]!.requestId, { behavior: 'allow', always: true });
    expect((await once).always).toBeUndefined();
  });
});

describe('ProviderHosts MCP Apps', () => {
  const tools: Record<string, unknown> = {
    list_items: { annotations: { readOnlyHint: true } },
    create_item: { annotations: { title: 'Create item' } },
    delete_all: { _meta: { ui: { visibility: ['model'] } } },
  };
  const withApps = () => {
    const ran: string[] = [];
    const { hosts, driver } = setup();
    driver.mcpApps = {
      resource: async ({ uri, callId }) => [{ uri, mimeType: 'text/html;profile=mcp-app', text: `<p>${callId}</p>` }],
      tools: async () => tools,
      callTool: async ({ tool }) => (ran.push(tool), { content: [] }),
    };
    return { hosts, ran };
  };

  it("reads an app's page from its server", async () => {
    const { hosts } = withApps();
    expect(await hosts.mcpAppResource(ID, 'items', 'ui://items/list', 'call-1')).toEqual([{ uri: 'ui://items/list', mimeType: 'text/html;profile=mcp-app', text: '<p>call-1</p>' }]);
  });

  it('runs a read-only tool at once, asks first for one that changes things, and never runs one apps may not call', async () => {
    const { hosts, ran } = withApps();
    await hosts.mcpAppCall(ID, 'items', 'list_items', {}, false);
    await expect(hosts.mcpAppCall(ID, 'items', 'create_item', {}, false)).rejects.toMatchObject({ code: 'NEEDS_CONFIRMATION', message: 'Create item' });
    await hosts.mcpAppCall(ID, 'items', 'create_item', {}, true);
    await expect(hosts.mcpAppCall(ID, 'items', 'delete_all', {}, true)).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    await expect(hosts.mcpAppCall(ID, 'items', 'missing', {}, true)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(ran).toEqual(['list_items', 'create_item']);
  });

  it('says a provider without MCP Apps has none', async () => {
    const { hosts } = setup();
    await expect(hosts.mcpAppResource(ID, 'items', 'ui://items/list', null)).rejects.toMatchObject({ code: 'UNSUPPORTED' });
  });
});

describe('ProviderHosts session actions', () => {
  it('refuses a model or an effort the provider does not list, and lets anything through when its list is empty or fails', async () => {
    const { hosts, driver, calls, settings } = setup();
    await send(hosts, 'go');
    // An empty list (or one that fails to load) checks nothing.
    await hosts.setModel(ID, 'anything');
    driver.models = async () => {
      throw new Error('signed out');
    };
    await hosts.setModel(ID, 'also-anything');
    driver.models = async () => [
      { value: 'gpt-5', displayName: 'GPT', description: '', supportsEffort: true, efforts: ['low', 'high'] },
      { value: 'any', displayName: 'Any', description: '', supportsEffort: true },
    ];
    await expect(hosts.setModel(ID, 'nope')).rejects.toMatchObject({ code: 'INVALID' });
    await hosts.setModel(ID, null);
    await hosts.setModel(ID, 'gpt-5');
    await expect(hosts.setEffort(ID, 'max')).rejects.toMatchObject({ code: 'INVALID' });
    await hosts.setEffort(ID, 'high');
    await hosts.setModel(ID, 'any');
    await hosts.setEffort(ID, 'max');
    expect(calls.filter((c) => c.startsWith('effort:'))).toEqual(['effort:high', 'effort:max']);
    expect(settings.get(ID)).toMatchObject({ model: 'any', effort: 'max' });
  });

  it('keeps the effort while it is not running and resumes with it; another model drops it', async () => {
    const { hosts, calls, settings, last } = setup();
    settings.set(ID, { model: 'gpt-5-mini' });
    await hosts.setEffort(ID, 'high');
    expect(calls).toEqual([]);
    await send(hosts, 'go on');
    expect(calls[0]).toBe(`start:${ID}:default:high`);
    expect(last().effort).toBe('high');
    await hosts.setEffort(ID, 'low');
    expect(calls.at(-1)).toBe('effort:low');
    await hosts.setModel(ID, 'gpt-5');
    expect(last().effort).toBeNull();
    expect(settings.get(ID)).toMatchObject({ model: 'gpt-5', effort: null });
  });

  describe('what you pick while the session starts', () => {
    /** A resume the test finishes, with a message waiting for it. */
    const opening = async () => {
      const s = setup();
      s.driver.modes.push({ value: 'bypassPermissions', label: 'Bypass', description: '' });
      s.settings.set(ID, { permissionMode: 'bypassPermissions' });
      const start = s.driver.start;
      let opened = () => {};
      s.driver.start = async (config, e) => {
        const session = await start(config, e);
        await new Promise<void>((resolve) => (opened = resolve));
        // The provider says what it opened with, which is not what you picked since.
        e.mode?.(config.permissionMode);
        return session;
      };
      const sent = send(s.hosts, 'go on');
      await vi.waitFor(() => expect(s.calls).toEqual([`start:${ID}:bypassPermissions`]));
      return { ...s, sent, open: () => opened() };
    };

    it('goes to the provider before the message, the last one of each', async () => {
      const { hosts, calls, settings, last, sent, open } = await opening();
      await hosts.setPermissionMode(ID, 'plan');
      await hosts.setPermissionMode(ID, 'default');
      await hosts.setEffort(ID, 'low');
      await hosts.setModel(ID, 'gpt-5');
      await hosts.setEffort(ID, 'high');
      await expect(hosts.setPermissionMode(ID, 'auto')).rejects.toMatchObject({ code: 'INVALID' });
      expect(last()).toMatchObject({ state: 'starting', permissionMode: 'default', model: 'gpt-5', effort: 'high' });
      open();
      await sent;
      expect(calls.slice(1)).toEqual(['mode:default', 'model:gpt-5', 'effort:high', 'send:go on']);
      expect(last()).toMatchObject({ permissionMode: 'default', model: 'gpt-5', effort: 'high' });
      expect(settings.get(ID)).toEqual({ permissionMode: 'default', model: 'gpt-5', effort: 'high' });
    });

    it('holds the message for one more pick that comes while the first is handed over', async () => {
      const { hosts, session, calls, sent, open } = await opening();
      session.setMode = async (m) => {
        calls.push(`mode:${m}`);
        if (m === 'plan') await hosts.setPermissionMode(ID, 'default');
      };
      await hosts.setPermissionMode(ID, 'plan');
      open();
      await sent;
      expect(calls.slice(1)).toEqual(['mode:plan', 'mode:default', 'send:go on']);
    });

    it('sends nothing when the provider refuses it, says why, and starts in it next time', async () => {
      const { hosts, driver, session, calls, last, sent, open } = await opening();
      session.setMode = async () => Promise.reject(new Error('not on this plan'));
      await hosts.setPermissionMode(ID, 'default');
      open();
      await expect(sent).rejects.toThrow('GitHub Copilot refused what you picked while the session started: not on this plan');
      expect(calls.slice(1)).toEqual(['close']);
      expect(last()).toMatchObject({ state: 'closed', permissionMode: 'default' });
      driver.start = async (config) => (calls.push(`again:${config.permissionMode}`), session);
      await send(hosts, 'go on');
      expect(calls.slice(2)).toEqual(['again:default', 'send:go on']);
    });
  });

  it('goes back to the model and the effort it had when the provider refuses the ones you picked while it starts', async () => {
    const { hosts, driver, session, settings, last } = setup();
    settings.set(ID, { model: 'old', effort: 'low' });
    const starts: unknown[] = [];
    driver.start = async (config) => (starts.push([config.model, config.effort]), starts.length === 1 && (await hosts.setModel(ID, 'gone'), await hosts.setEffort(ID, 'high')), session);
    session.setModel = async (m) => (m === 'gone' ? Promise.reject(new Error('no such model')) : undefined);
    await expect(send(hosts, 'go on')).rejects.toThrow('no such model');
    expect(settings.get(ID)).toMatchObject({ model: 'old', effort: 'low' });
    expect(last()).toMatchObject({ state: 'closed', model: 'old', effort: 'low' });
    await send(hosts, 'go on');
    expect(starts).toEqual([['old', 'low'], ['old', 'low']]);
  });

  it('keeps the model you picked while it starts when the provider refuses only the mode', async () => {
    const { hosts, driver, session, settings } = setup();
    settings.set(ID, { model: 'old', effort: 'low' });
    driver.start = async () => (await hosts.setModel(ID, 'gpt-5'), await hosts.setPermissionMode(ID, 'plan'), session);
    session.setMode = async () => Promise.reject(new Error('not on this plan'));
    await expect(send(hosts, 'go on')).rejects.toThrow('not on this plan');
    expect(settings.get(ID)).toEqual({ model: 'gpt-5', effort: null, permissionMode: 'plan' });
  });

  it('goes on with the pick that replaced one the provider refuses while it starts', async () => {
    const { hosts, driver, session, calls, last } = setup();
    driver.start = async () => (await hosts.setPermissionMode(ID, 'default'), session);
    session.setMode = async (m) => {
      calls.push(`mode:${m}`);
      if (m === 'plan') return;
      await hosts.setPermissionMode(ID, 'plan');
      throw new Error('not on this plan');
    };
    await send(hosts, 'go on');
    expect(calls).toEqual(['mode:default', 'mode:plan', 'send:go on']);
    expect(last().permissionMode).toBe('plan');
  });

  it('leaves what you pick after a close alone when the provider refuses the model from before it', async () => {
    const { hosts, driver, session, settings } = setup();
    settings.set(ID, { model: 'old', effort: 'low' });
    driver.start = async () => (await hosts.setModel(ID, 'gone'), session);
    let refuse = () => {};
    session.setModel = () => new Promise((_resolve, reject) => (refuse = () => reject(new Error('no such model'))));
    const sent = expect(send(hosts, 'go on')).rejects.toThrow('This session was closed');
    await vi.waitFor(() => expect(settings.get(ID)?.model).toBe('gone'));
    await new Promise((resolve) => setTimeout(resolve));
    const closed = hosts.close(ID);
    await hosts.setEffort(ID, 'high');
    refuse();
    await Promise.all([sent, closed]);
    expect(settings.get(ID)?.effort).toBe('high');
  });

  describe('what you pick while the session starts, when it does not get that far', () => {
    /** A session that opens in Bypass while you pick Ask, with the provider's answer to that still to come. */
    const picking = async (before = async (_s: ReturnType<typeof setup>) => {}) => {
      const s = setup();
      await before(s);
      s.calls.length = 0;
      s.driver.modes.push({ value: 'bypassPermissions', label: 'Bypass', description: '' });
      s.settings.set(ID, { permissionMode: 'bypassPermissions' });
      const start = s.driver.start;
      let opened = () => {};
      s.driver.start = async (config, e) => {
        const session = await start(config, e);
        await new Promise<void>((resolve) => (opened = resolve));
        return session;
      };
      let take = () => {};
      let refuse = (_error: Error) => {};
      const setMode = s.session.setMode;
      s.session.setMode = (m) => new Promise<void>((resolve, reject) => ((take = resolve), (refuse = reject), void setMode(m)));
      const open = async () => {
        await vi.waitFor(() => expect(s.calls.some((c) => c.startsWith('start:'))).toBe(true));
        await s.hosts.setPermissionMode(ID, 'default');
        opened();
        await vi.waitFor(() => expect(s.calls).toContain('mode:default'));
        s.driver.start = start;
        s.session.setMode = setMode;
      };
      return { ...s, open, take: () => take(), refuse: (error: Error) => refuse(error) };
    };
    it('a close: nothing is sent, and what you pick after it is not undone', async () => {
      const { hosts, calls, settings, last, open, take } = await picking();
      const sent = expect(send(hosts, 'go on')).rejects.toThrow('This session was closed');
      await open();
      const closed = hosts.close(ID);
      await hosts.setPermissionMode(ID, 'plan');
      take();
      await Promise.all([sent, closed]);
      expect(calls.slice(1)).toEqual(['mode:default', 'close']);
      expect(settings.get(ID)?.permissionMode).toBe('plan');
      expect(last().state).toBe('closed');
      await send(hosts, 'again');
      expect(calls.slice(3)).toEqual([`start:${ID}:plan`, 'send:again']);
    });

    it('a close with picks still to hand over: they are left', async () => {
      const { hosts, calls, settings, open, take } = await picking();
      const sent = expect(send(hosts, 'go on')).rejects.toThrow('This session was closed');
      await open();
      // Two at once: the second waits for the first.
      await hosts.setPermissionMode(ID, 'bypassPermissions');
      const closed = hosts.close(ID);
      await hosts.setPermissionMode(ID, 'plan');
      take();
      await Promise.all([sent, closed]);
      expect(calls.slice(1)).toEqual(['mode:default', 'close']);
      expect(settings.get(ID)?.permissionMode).toBe('plan');
    });

    it('a Stop: the message waits in Up next, and the session runs in your pick', async () => {
      const { hosts, calls, last, open, take } = await picking();
      const sent = send(hosts, 'go on');
      await open();
      await hosts.interrupt(ID);
      take();
      expect(await sent).toMatchObject({ queued: true });
      expect(calls.slice(1)).toEqual(['mode:default']);
      expect(last()).toMatchObject({ state: 'idle', permissionMode: 'default', queueHold: 'stopped', queue: [expect.objectContaining({ text: 'go on' })] });
    });

    it('a refusal: Up next keeps what waited and what came back meanwhile, and Try again starts in your pick', async () => {
      let late: DriverEvents | undefined;
      const { hosts, calls, saved, last, open, refuse } = await picking(async (s) => {
        await send(s.hosts, 'go');
        late = s.events();
        await s.hosts.close(ID);
        s.saved.set(ID, [{ id: 'q1', text: 'waiting', attachments: [], createdAt: 1 }]);
      });
      const sent = expect(send(hosts, 'go on')).rejects.toThrow('not on this plan');
      await open();
      // The session from before, slow to close.
      late!.dropped!([], ['came back']);
      refuse(new Error('not on this plan'));
      await sent;
      expect(calls.slice(1)).toEqual(['mode:default', 'close']);
      expect(saved.get(ID)!.map((m) => m.text)).toEqual(['came back', 'waiting']);
      expect(last()).toMatchObject({ state: 'closed', permissionMode: 'default' });
      await hosts.retry(ID);
      expect(calls.slice(3)).toEqual([`start:${ID}:default`, 'send:go on']);
    });

    it('a quit: the message is in Up next once, and is not sent', async () => {
      const { hosts, calls, saved, open, take } = await picking();
      const sent = expect(send(hosts, 'go on')).rejects.toThrow('This session was closed');
      await open();
      const quit = hosts.closeAll();
      expect(saved.get(ID)!.map((m) => m.text)).toEqual(['go on']);
      take();
      await Promise.all([sent, quit]);
      expect(saved.get(ID)!.map((m) => m.text)).toEqual(['go on']);
      expect(calls.filter((c) => c.startsWith('send'))).toEqual([]);
    });
  });

  describe('what you pick on a running session, until the provider answers', () => {
    /** A session between turns, whose provider answers for a mode or a model when the test says so. */
    const running = async (extra: Partial<ProviderHostsDeps> = {}) => {
      const s = setup([], extra);
      s.driver.modes.push({ value: 'bypassPermissions', label: 'Bypass', description: '' });
      s.settings.set(ID, { model: 'old', effort: 'low', permissionMode: 'bypassPermissions' });
      await send(s.hosts, 'go');
      s.events().state('idle');
      s.calls.length = 0;
      const open: Array<{ take: () => void; refuse: () => void }> = [];
      const asked = (call: string) => (s.calls.push(call), new Promise<void>((take, reject) => open.push({ take, refuse: () => reject(new Error('not on this plan')) })));
      s.session.setMode = (m) => asked(`mode:${m}`);
      s.session.setModel = (m) => asked(`model:${m}`);
      return { ...s, open, mode: () => s.settings.get(ID)?.permissionMode };
    };
    const tick = () => new Promise((resolve) => setTimeout(resolve));

    it('keeps your mode as the saved one when the provider still says an older one', async () => {
      const { hosts, events, open, mode, last } = await running();
      const picked = hosts.setPermissionMode(ID, 'plan');
      events().mode!('default');
      expect(mode()).toBe('plan');
      open[0]!.take();
      await picked;
      expect([mode(), last().permissionMode]).toEqual(['plan', 'plan']);
      // From then on it can change by itself again.
      events().mode!('default');
      expect(mode()).toBe('default');
    });

    it('hands over two quick picks one after the other: the last one runs, shows and is saved', async () => {
      const { hosts, calls, open, mode, last } = await running();
      const picks = [hosts.setPermissionMode(ID, 'default'), hosts.setPermissionMode(ID, 'plan')];
      await tick();
      expect(calls).toEqual(['mode:default']);
      open[0]!.take();
      await picks[0];
      expect(mode()).toBe('plan');
      await tick();
      open[1]!.take();
      await picks[1];
      expect(calls).toEqual(['mode:default', 'mode:plan']);
      expect([mode(), last().permissionMode]).toEqual(['plan', 'plan']);
    });

    it('goes on in the first of two quick picks when the second is refused, and saves that one', async () => {
      const { hosts, open, mode, last } = await running();
      const first = hosts.setPermissionMode(ID, 'plan');
      const second = expect(hosts.setPermissionMode(ID, 'default')).rejects.toThrow('not on this plan');
      open[0]!.take();
      await first;
      await tick();
      open[1]!.refuse();
      await second;
      expect([mode(), last().permissionMode]).toEqual(['plan', 'plan']);
    });

    it('keeps the second of two quick picks as the saved one when the first is refused', async () => {
      const { hosts, calls, open, mode } = await running();
      const first = expect(hosts.setPermissionMode(ID, 'plan')).rejects.toThrow('not on this plan');
      const second = hosts.setPermissionMode(ID, 'plan');
      open[0]!.refuse();
      await first;
      expect(mode()).toBe('plan');
      await hosts.close(ID);
      open[1]?.take();
      await second;
      await send(hosts, 'go on');
      expect(calls.filter((c) => c.startsWith('start:'))).toEqual([`start:${ID}:plan:low`]);
    });

    it('does not let the answer for an older model come over a newer one', async () => {
      const { hosts, calls, open, settings, last } = await running();
      const picks = [hosts.setModel(ID, 'one'), hosts.setModel(ID, 'two')];
      await vi.waitFor(() => expect(open).toHaveLength(1));
      await tick();
      open[1]?.take();
      open[0]!.take();
      await picks[0];
      await vi.waitFor(() => expect(open).toHaveLength(2));
      open[1]!.take();
      await picks[1];
      expect(calls).toEqual(['model:one', 'model:two']);
      expect(settings.get(ID)).toMatchObject({ model: 'two', effort: null });
      expect(last().model).toBe('two');
    });

    it('sends a message only once the provider has it', async () => {
      const { hosts, calls, open } = await running();
      const picked = hosts.setPermissionMode(ID, 'plan');
      const sent = send(hosts, 'go on');
      await tick();
      expect(calls).toEqual(['mode:plan']);
      open[0]!.take();
      await Promise.all([picked, sent]);
      expect(calls).toEqual(['mode:plan', 'send:go on']);
    });

    it('sends nothing when it is refused, says why, and Try again has the message', async () => {
      const { hosts, calls, open } = await running();
      const picked = expect(hosts.setPermissionMode(ID, 'plan')).rejects.toThrow('not on this plan');
      const sent = expect(send(hosts, 'go on')).rejects.toThrow('GitHub Copilot refused what you picked, so nothing was sent: not on this plan');
      await tick();
      open[0]!.refuse();
      await Promise.all([picked, sent]);
      expect(calls).toEqual(['mode:plan']);
      await hosts.retry(ID);
      expect(calls.at(-1)).toBe('send:go on');
    });

    it('keeps a message you stop meanwhile in Up next', async () => {
      const { hosts, calls, open, last } = await running();
      const picked = hosts.setPermissionMode(ID, 'plan');
      const sent = send(hosts, 'go on');
      await hosts.interrupt(ID);
      open[0]!.take();
      await picked;
      expect(await sent).toMatchObject({ queued: true });
      expect(calls).toEqual(['mode:plan']);
      expect(last()).toMatchObject({ queueHold: 'stopped', queue: [expect.objectContaining({ text: 'go on' })] });
    });

    it('holds Up next back too: it goes on once the provider has it, and waits for you when it is refused', async () => {
      const { hosts, calls, events, open, last } = await running();
      await send(hosts, 'work');
      await send(hosts, 'first');
      await send(hosts, 'second');
      const picked = hosts.setPermissionMode(ID, 'plan');
      events().state('idle');
      await tick();
      expect(calls).toEqual(['send:work', 'mode:plan']);
      open[0]!.take();
      await picked;
      await vi.waitFor(() => expect(calls.at(-1)).toBe('send:first'));
      const refused = expect(hosts.setPermissionMode(ID, 'default')).rejects.toThrow('not on this plan');
      events().state('idle');
      open[1]!.refuse();
      await refused;
      await tick();
      expect(calls.at(-1)).toBe('mode:default');
      expect(last()).toMatchObject({ state: 'idle', queueHold: 'error', queue: [expect.objectContaining({ text: 'second' })] });
    });

    /** A session whose next message's links load until the test says so. */
    const loading = async () => {
      let loaded = () => {};
      let slow = false;
      const s = await running({ links: { warm: () => (slow ? new Promise<void>((resolve) => (loaded = resolve)) : Promise.resolve()), expand: (_id, text) => text } });
      slow = true;
      return { ...s, loaded: () => loaded() };
    };

    it('sends a message only once the provider has what you picked while its links loaded', async () => {
      const { hosts, calls, open, loaded } = await loading();
      const sent = send(hosts, 'go on');
      await tick();
      const picked = hosts.setPermissionMode(ID, 'plan');
      loaded();
      await tick();
      expect(calls).toEqual(['mode:plan']);
      open[0]!.take();
      await Promise.all([picked, sent]);
      expect(calls).toEqual(['mode:plan', 'send:go on']);
    });

    it('sends a message only once the provider has your pick when the turn it was sent in ended while its links loaded', async () => {
      const { hosts, calls, events, open, loaded } = await loading();
      events().state('running');
      const picked = hosts.setPermissionMode(ID, 'plan');
      const sent = send(hosts, 'go on');
      await tick();
      events().state('idle');
      loaded();
      await tick();
      expect(calls).toEqual(['mode:plan']);
      open[0]!.take();
      await Promise.all([picked, sent]);
      expect(calls).toEqual(['mode:plan', 'send:go on']);
    });

    it('steers into the turn under way at once: that one keeps its mode', async () => {
      const { hosts, calls, events, open } = await running();
      events().state('running');
      const picked = hosts.setPermissionMode(ID, 'plan');
      await hosts.send({ sessionId: ID, text: 'also this', attachments: [], mode: 'steer' });
      expect(calls).toEqual(['mode:plan', 'steer:also this']);
      open[0]!.take();
      await picked;
    });

    it('gives a message back when the session closes before the provider answered', async () => {
      const { hosts, calls } = await running();
      void hosts.setPermissionMode(ID, 'plan');
      const sent = expect(send(hosts, 'go on')).rejects.toThrow('This session was closed');
      await tick();
      await hosts.close(ID);
      await sent;
      expect(hosts.inTurn(ID)).toBe(false);
      await hosts.retry(ID);
      expect(calls).toEqual(['mode:plan', 'close', `start:${ID}:plan:low`, 'send:go on']);
    });

    it('sends it in the session that runs next when it moves to another folder before the provider answered', async () => {
      const { hosts, calls } = await running();
      void hosts.setPermissionMode(ID, 'plan');
      const sent = send(hosts, 'go on');
      await tick();
      await hosts.move(ID, '/elsewhere');
      expect(await sent).toMatchObject({ queued: false });
      expect(calls).toEqual(['mode:plan', 'close', `start:${ID}:plan:low`, 'send:go on']);
    });

    it('gives a message back on Stop without waiting for the answer', async () => {
      const { hosts, calls, last } = await running();
      void hosts.setPermissionMode(ID, 'plan');
      const sent = send(hosts, 'go on');
      await tick();
      await hosts.interrupt(ID);
      expect(await sent).toMatchObject({ queued: true });
      expect(calls).toEqual(['mode:plan']);
      expect(last()).toMatchObject({ queueHold: 'stopped', queue: [expect.objectContaining({ text: 'go on' })] });
    });

    it('holds Up next on Stop while it waits for the answer', async () => {
      const { hosts, calls, events, open, last } = await running();
      await send(hosts, 'work');
      await send(hosts, 'first');
      const picked = hosts.setPermissionMode(ID, 'plan');
      events().state('idle');
      expect(hosts.inTurn(ID)).toBe(true);
      await hosts.interrupt(ID);
      await tick();
      expect(hosts.inTurn(ID)).toBe(false);
      open[0]!.take();
      await picked;
      await tick();
      expect(calls).toEqual(['send:work', 'mode:plan']);
      expect(last()).toMatchObject({ state: 'idle', queueHold: 'stopped', queue: [expect.objectContaining({ text: 'first' })] });
    });

    it('still sends a held message with Send now once the provider answered', async () => {
      const { hosts, calls, open, events, last } = await running();
      await send(hosts, 'work');
      await send(hosts, 'first');
      await hosts.interrupt(ID);
      events().state('idle');
      expect(last().queueHold).toBe('stopped');
      const picked = hosts.setPermissionMode(ID, 'plan');
      const sent = hosts.sendQueuedNow(ID, last().queue![0]!.id);
      await tick();
      expect(calls.at(-1)).toBe('mode:plan');
      open[0]!.take();
      await Promise.all([picked, sent]);
      expect(calls.at(-1)).toBe('send:first');
    });

    it('sends a message when the provider refuses a pick you replaced since, and takes the new one', async () => {
      const { hosts, calls, open } = await running();
      const first = expect(hosts.setPermissionMode(ID, 'default')).rejects.toThrow('not on this plan');
      const sent = send(hosts, 'go on');
      await tick();
      const second = hosts.setPermissionMode(ID, 'plan');
      open[0]!.refuse();
      await first;
      await tick();
      expect(calls).toEqual(['mode:default', 'mode:plan']);
      open[1]!.take();
      await Promise.all([second, sent]);
      expect(calls.at(-1)).toBe('send:go on');
    });

    it('rewinds without waiting for it: that starts no turn', async () => {
      const { hosts, calls } = await running();
      void hosts.setPermissionMode(ID, 'plan');
      expect(await hosts.rewind(ID, 'm', true)).toMatchObject({ canRewind: true });
      expect(calls).toEqual(['mode:plan', 'rewind:m:true']);
    });

    it.each(['model', 'effort'] as const)('does not give the next session a %s from before it closed when you picked again there', async (kind) => {
      const { hosts, driver, session, calls, open, settings } = await running();
      const next = { ...session, setModel: async (m: string | null) => void calls.push(`next model:${m}`), setEffort: async (e: Effort | null) => void calls.push(`next effort:${e}`) };
      session.setEffort = async () => session.setModel('for the effort');
      const late = kind === 'model' ? hosts.setModel(ID, 'late') : hosts.setEffort(ID, 'max');
      await vi.waitFor(() => expect(open).toHaveLength(1));
      await hosts.close(ID);
      driver.start = async () => next;
      await send(hosts, 'go on');
      await hosts.setModel(ID, 'new');
      open[0]!.take();
      await late;
      expect(calls.filter((c) => c.startsWith('next'))).toEqual(['next model:new']);
      expect(settings.get(ID)).toMatchObject({ model: 'new', effort: null });
    });

    it("sends a new session's first message only once the provider has all you picked during the worktree's setup", async () => {
      const { hosts, session, calls } = setup();
      const open: Array<() => void> = [];
      session.setMode = session.setModel = (picked) => (calls.push(`pick:${picked}`), new Promise((resolve) => open.push(resolve)));
      const picks: Array<Promise<void>> = [];
      const made = hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'hi', attachments: [], model: null, beforeFirstMessage: async () => void picks.push(hosts.setPermissionMode(ID, 'plan')) });
      await tick();
      picks.push(hosts.setModel(ID, 'gpt-5'));
      await tick();
      open[0]!();
      await tick();
      expect(calls.slice(1)).toEqual(['pick:plan', 'pick:gpt-5']);
      open[1]!();
      await Promise.all([made, ...picks]);
      expect(calls.at(-1)).toBe('send:hi');
    });

    it("keeps a new session's first message when it refuses what you picked during the worktree's setup", async () => {
      const { hosts, session, calls, last } = setup();
      let refuse = () => {};
      session.setMode = () => new Promise((_resolve, reject) => (refuse = () => reject(new Error('not on this plan'))));
      let picked: Promise<void> | undefined;
      const made = hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'hi', attachments: [], model: null, beforeFirstMessage: async () => void (picked = expect(hosts.setPermissionMode(ID, 'plan')).rejects.toThrow('not on this plan')) });
      await tick();
      refuse();
      await Promise.all([made, picked]);
      expect(calls.filter((c) => c.startsWith('send:'))).toEqual([]);
      expect(last()).toMatchObject({ state: 'idle', queueHold: 'stopped', queue: [expect.objectContaining({ text: 'hi' })] });
    });
  });

  it('does not take a mode the provider says after the session was closed over the one you picked since', async () => {
    const { hosts, events, settings } = setup();
    await send(hosts, 'go');
    await hosts.close(ID);
    await hosts.setPermissionMode(ID, 'plan');
    events().mode!('acceptEdits');
    expect(settings.get(ID)?.permissionMode).toBe('plan');
  });

  it('shows the mode its next start is in when the session closed before the provider answered, also after a refusal', async () => {
    const { hosts, driver, session, last } = setup();
    await send(hosts, 'go');
    let refuse = (_error: Error) => {};
    session.setMode = () => new Promise((_resolve, reject) => (refuse = reject));
    const picked = hosts.setPermissionMode(ID, 'plan');
    await hosts.close(ID);
    refuse(new Error('closed'));
    await picked;
    expect(last()).toMatchObject({ state: 'closed', permissionMode: 'plan' });
    // The next start is where the provider confirms or refuses it.
    driver.start = async (config) => Promise.reject(new Error(`no ${config.permissionMode} here`));
    await expect(send(hosts, 'go on')).rejects.toThrow('no plan here');
  });

  it('starts again in the mode the provider still had to answer for when the session closed', async () => {
    const { hosts, session, calls, last } = setup();
    await send(hosts, 'go');
    let refuse = (_error: Error) => {};
    session.setMode = () => new Promise((_resolve, reject) => (refuse = reject));
    const picked = hosts.setPermissionMode(ID, 'plan');
    await hosts.close(ID);
    await send(hosts, 'go on');
    refuse(new Error('closed'));
    await picked;
    expect(calls.filter((c) => c.startsWith('start:'))).toEqual([`start:${ID}:default`, `start:${ID}:plan`]);
    expect(last().permissionMode).toBe('plan');
  });

  it('keeps the mode it has when the provider refuses another one', async () => {
    const { hosts, session, last, settings } = setup();
    await send(hosts, 'go');
    session.setMode = async () => Promise.reject(new Error('not on this plan'));
    await expect(hosts.setPermissionMode(ID, 'plan')).rejects.toThrow('not on this plan');
    expect(last().permissionMode).toBe('default');
    expect(settings.get(ID)?.permissionMode).toBe('default');
  });

  it('gives a model or an effort to the session that runs now when the one it was picked on closed meanwhile', async () => {
    const { hosts, driver, session, calls, last } = setup();
    await send(hosts, 'go');
    const next = { ...session, setModel: async (m: string | null) => void calls.push(`new model:${m}`), setEffort: async (e: Effort | null) => void calls.push(`new effort:${e}`) };
    const reopen = async () => {
      await hosts.close(ID);
      driver.start = async () => next;
      await send(hosts, 'go on');
    };
    session.setModel = reopen;
    await hosts.setModel(ID, 'gpt-5');
    expect(calls.at(-1)).toBe('new model:gpt-5');
    driver.start = async () => next;
    next.setEffort = async () => {
      next.setEffort = async (e) => void calls.push(`new effort:${e}`);
      await reopen();
    };
    await hosts.setEffort(ID, 'high');
    expect(calls.at(-1)).toBe('new effort:high');
    expect(last()).toMatchObject({ model: 'gpt-5', effort: 'high' });
  });

  it('starts without an effort when no model is picked (the provider\'s Auto has none)', async () => {
    const { hosts, calls } = setup();
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'hi', attachments: [], model: null, effort: 'high' });
    expect(calls[0]).toBe('start:new:default');
  });

  it("asks the driver what a session not running here can use, read-only, else shows its commands only", async () => {
    const { hosts, driver } = setup();
    expect(await hosts.capabilities(ID, '/work')).toEqual({ live: false, mcp: [], agents: [], commands: [{ name: 'init', description: '', argumentHint: '' }], plugins: [] });
    const asked: string[] = [];
    driver.capabilities = async (cwd) => (asked.push(cwd), { live: true, mcp: [{ name: 'docs', status: 'pending', scope: null, tools: [], error: null, version: null }], agents: [], commands: [], plugins: [], mcpToggle: false });
    expect(await hosts.capabilities(ID, '/work')).toMatchObject({ live: false, mcp: [{ name: 'docs' }], mcpToggle: false });
    expect(asked).toEqual(['/work']);
    driver.capabilities = async () => Promise.reject(new Error('Codex is not installed'));
    expect((await hosts.capabilities(ID, '/work')).commands).toEqual([{ name: 'init', description: '', argumentHint: '' }]);
    // Once it runs here, its own lists.
    await send(hosts, 'hi');
    expect((await hosts.capabilities(ID, '/work')).live).toBe(true);
  });

  it("has a running session's provider read its skills again on Reload skills, and on Tools' refresh", async () => {
    const { hosts, calls } = setup();
    await hosts.reloadSkills();
    expect(calls).not.toContain('reloadSkills');
    await send(hosts, 'hi');
    await hosts.reloadSkills();
    expect(calls.filter((c) => c === 'reloadSkills')).toHaveLength(1);
    await hosts.capabilities(ID, '/work');
    expect(calls.filter((c) => c === 'reloadSkills')).toHaveLength(1);
    await hosts.capabilities(ID, '/work', true);
    expect(calls.filter((c) => c === 'reloadSkills')).toHaveLength(2);
  });

  it('gives each session a short time to reload its skills, and logs a failure once per session', async () => {
    const logged: string[] = [];
    const { hosts, session } = setup([], { log: (_l, m) => void logged.push(m) });
    hosts.reloadMs = 20;
    await send(hosts, 'hi');
    // One that never answers doesn't hold Reload skills up.
    session.reloadSkills = () => new Promise(() => {});
    await hosts.reloadSkills();
    expect(logged).toEqual([expect.stringContaining('no answer')]);
    // One that answers late tells the windows once.
    let changed = 0;
    let finishLate: () => void = () => {};
    (hosts as unknown as { deps: ProviderHostsDeps }).deps.commandsChanged = () => void changed++;
    session.reloadSkills = () => new Promise<void>((resolve) => (finishLate = resolve));
    await hosts.reloadSkills();
    expect(changed).toBe(0);
    finishLate();
    await new Promise((r) => setTimeout(r, 5));
    expect(changed).toBe(1);
    // A CLI without the method fails every time and is logged the first time only.
    session.reloadSkills = async () => Promise.reject(new Error('Unhandled method session.skills.reload'));
    await hosts.reloadSkills();
    await hosts.reloadSkills();
    expect(logged.filter((m) => m.includes('Unhandled method'))).toHaveLength(1);
  });

  it('renames a running session through it, and leaves a stopped one to the source', async () => {
    const { hosts, calls } = setup();
    expect(await hosts.rename(ID, 'New name')).toBe(false);
    await send(hosts, 'hi');
    expect(await hosts.rename(ID, 'New name')).toBe(true);
    expect(calls.at(-1)).toBe('rename:New name');
  });

  it('rewinds once the turn is over, resuming the session first, and not while it is open elsewhere', async () => {
    const { hosts, calls, turn, elsewhere } = setup();
    elsewhere(true);
    await expect(hosts.rewind(ID, 'u1', true)).rejects.toMatchObject({ code: 'SESSION_BUSY_ELSEWHERE' });
    elsewhere(false);
    expect(await hosts.rewind(ID, 'u1', true)).toMatchObject({ canRewind: true });
    expect(calls).toEqual([`start:${ID}:default`, 'rewind:u1:true']);
    await send(hosts, 'more');
    turn.start();
    expect(await hosts.rewind(ID, 'u1', false)).toMatchObject({ canRewind: false, error: 'Wait until it finishes, then rewind.' });
    turn.end();
    await hosts.rewind(ID, 'u1', false);
    expect(calls.at(-1)).toBe('rewind:u1:false');
  });

  it('lets a read-only step only read: it answers each request itself, with the read-only rule', async () => {
    const repo = plainRepo();
    const { hosts, calls, events, last } = setup();
    await hosts.create({ profileId: 'work-copilot', cwd: repo, prompt: 'Review it', attachments: [], model: null, readOnly: true });
    expect(calls[0]).toBe('start:new:default:read-only');
    const ask = (requestId: string, toolName: string, input: Record<string, string>) =>
      events().permission({ requestId, toolName, input, toolUseId: null, title: null, description: null, decisionReason: null, blockedPath: null, alwaysLabel: null, agentId: null, createdAt: 0 });
    ask('r1', 'Read', { file_path: '/w/a.ts' });
    ask('r2', 'Bash', { command: 'git diff --stat' });
    ask('r3', 'Edit', { file_path: '/w/a.ts', old_string: 'a', new_string: 'b' });
    ask('r4', 'Bash', { command: 'rm -rf build' });
    // The git read's answer comes once its repository's config is checked.
    await vi.waitFor(() => expect(calls.filter((c) => c.startsWith('respond:')).sort()).toEqual(['respond:r1:allow', 'respond:r2:allow', 'respond:r3:deny', 'respond:r4:deny']), { timeout: 10_000 });
    // Nobody was asked.
    expect(last().state).not.toBe('needs-you');
    expect(hosts.list().permissions).toEqual([]);
  });

  it("lets a pipeline answer a step's cards, and tells a plan step's agent the next step builds its approved plan", async () => {
    const plans: string[] = [];
    const { hosts, decisions, events } = setup([], {
      autoAnswer: (request) => (request.toolName === 'AskUserQuestion' ? { behavior: 'deny', message: 'Decide yourself.' } : null),
      planApproved: (_id, plan) => (plans.push(plan), 'The next step builds it.'),
    });
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'Plan it', attachments: [], model: null, permissionMode: 'plan' });
    const card = (requestId: string, toolName: string, input: PermissionRequest['input']) =>
      events().permission({ requestId, toolName, input, toolUseId: null, title: null, description: null, decisionReason: null, blockedPath: null, alwaysLabel: null, agentId: null, createdAt: 0 });
    card('q1', 'AskUserQuestion', { questions: [] });
    expect(decisions).toEqual([['q1', { behavior: 'deny', message: 'Decide yourself.' }]]);
    expect(hosts.list().permissions).toEqual([]);
    card('x1', 'ExitPlanMode', { plan: '# Plan' });
    expect(hosts.list().permissions).toEqual([expect.objectContaining({ requestId: 'x1' })]);
    hosts.respond('x1', { behavior: 'allow' });
    expect(decisions.at(-1)).toEqual(['x1', { behavior: 'deny', message: 'The next step builds it.', interrupt: false }]);
    expect(plans).toEqual(['# Plan']);
  });

  it("approves a pipeline plan step's plan for you, without a card, and keeps it for the next step", async () => {
    const plans: string[] = [];
    const { hosts, decisions, events } = setup([], {
      autoAnswer: (request) => (request.toolName === 'ExitPlanMode' ? { behavior: 'allow' } : null),
      planApproved: (_id, plan) => (plans.push(plan), 'The next step builds it.'),
    });
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'Plan it', attachments: [], model: null, permissionMode: 'plan' });
    events().permission({ requestId: 'x1', toolName: 'ExitPlanMode', input: { plan: '# Plan' }, toolUseId: null, title: null, description: null, decisionReason: null, blockedPath: null, alwaysLabel: null, agentId: null, createdAt: 0 });
    expect(hosts.list().permissions).toEqual([]);
    expect(decisions).toEqual([['x1', { behavior: 'deny', message: 'The next step builds it.', interrupt: false }]]);
    expect(plans).toEqual(['# Plan']);
  });

  it('answers a request the provider raised while it started, once it has the session', async () => {
    const plans: string[] = [];
    const { hosts, driver, decisions } = setup([], { autoAnswer: () => ({ behavior: 'allow' }), planApproved: (_id, plan) => (plans.push(plan), 'The next step builds it.') });
    const start = driver.start;
    driver.start = async (config, e) => {
      const session = await start(config, e);
      // A resume's pending plan, raised before start returns.
      e.permission({ requestId: 'x1', toolName: 'ExitPlanMode', input: { plan: '# Plan' }, toolUseId: null, title: null, description: null, decisionReason: null, blockedPath: null, alwaysLabel: null, agentId: null, createdAt: 0 });
      expect(decisions).toEqual([]);
      return session;
    };
    await send(hosts, 'go on');
    expect(decisions).toEqual([['x1', { behavior: 'deny', message: 'The next step builds it.', interrupt: false }]]);
    expect(plans).toEqual(['# Plan']);
  });

  it('keeps a session at needs-you for a card raised while it resumed', async () => {
    const { hosts, driver, last } = setup();
    const start = driver.start;
    driver.start = async (config, e) => {
      const session = await start(config, e);
      e.permission({ requestId: 'x1', toolName: 'ExitPlanMode', input: { plan: '# Plan' }, toolUseId: null, title: null, description: null, decisionReason: null, blockedPath: null, alwaysLabel: null, agentId: null, createdAt: 0 });
      return session;
    };
    await hosts.rewind(ID, 'u1', true);
    expect(hosts.list().permissions).toEqual([expect.objectContaining({ requestId: 'x1', sessionId: ID })]);
    expect(last().state).toBe('needs-you');
  });

  it('follows a mode the agent changed itself, and keeps it for the next resume', async () => {
    const { hosts, events, last, settings } = setup();
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'Plan it', attachments: [], model: null, permissionMode: 'plan' });
    events().mode!('default');
    expect(last().permissionMode).toBe('default');
    expect(settings.get(ID)?.permissionMode).toBe('default');
  });

  it('writes linked sessions\' briefs into what it sends, as for Claude Code, but not into a slash command', async () => {
    const warmed: string[] = [];
    const { hosts, calls, turn } = setup([], { links: { warm: async (text) => void warmed.push(text), expand: (id, text) => `${text}\n[brief for ${id}]` } });
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'Carry on from @Plan', attachments: [], model: null });
    turn.end();
    await send(hosts, '/review src');
    expect(warmed).toEqual(['Carry on from @Plan', '/review src']);
    expect(calls).toEqual(['start:new:default', `send:Carry on from @Plan\n[brief for ${ID}]`, 'send:/review src']);
  });

  it('shows its background tasks and stops one', async () => {
    const { hosts, calls, last, events } = setup();
    await expect(hosts.stopTask(ID, 't1')).rejects.toMatchObject({ code: 'NOT_RUNNING' });
    await send(hosts, 'hi');
    const task = { taskId: 't1', type: 'local_bash', description: 'npm run dev', startedAt: 1 };
    events().tasks!([task]);
    expect(last().backgroundTasks).toEqual([task]);
    await hosts.stopTask(ID, 't1');
    expect(calls.at(-1)).toBe('stop:t1');
    // Stop all of them (Stop and archive, a pipeline leaving the step).
    events().tasks!([task, { ...task, taskId: 't2' }]);
    await hosts.stopBackground(ID);
    expect(calls.slice(-2).sort()).toEqual(['stop:t1', 'stop:t2']);
    await hosts.stopBackground('not-hosted');
  });
});

describe('a new session whose driver corrects the mode while it starts', () => {
  it('saves the corrected mode under the new id, and nothing under an empty one', async () => {
    const { hosts, driver, settings } = setup();
    const start = driver.start;
    driver.start = async (config, e) => {
      const session = await start(config, e);
      e.mode?.('default');
      return session;
    };
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null, permissionMode: 'plan' });
    expect(settings.get(ID)?.permissionMode).toBe('default');
    expect(settings.has('')).toBe(false);
  });
});

describe("ProviderHosts Don't ask", () => {
  it('answers each request itself: reads run, the rest is refused, and no card waits for you', async () => {
    const shown: PermissionRequest[] = [];
    const { hosts, driver, decisions, last, events } = setup([], { onPermission: (request) => shown.push(request) });
    driver.modes.push({ value: 'dontAsk', label: "Don't ask", description: '' });
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'Nightly', attachments: [], model: null, permissionMode: 'dontAsk' });
    const ask = (requestId: string, toolName: string, input: PermissionRequest['input']) =>
      events().permission({ requestId, toolName, toolUseId: null, input, title: toolName, description: '', alwaysLabel: null, decisionReason: null, blockedPath: null, agentId: null, createdAt: 0 });
    ask('r1', 'Read', { file_path: '/w/src/a.ts' });
    ask('r2', 'Bash', { command: 'rm -rf build' });
    await vi.waitFor(() => expect(decisions.map(([id, d]) => [id, d.behavior])).toEqual([['r1', 'allow'], ['r2', 'deny']]), { timeout: 10_000 });
    expect(decisions[1]![1]).toMatchObject({ message: expect.stringContaining('Don’t ask') });
    expect(shown).toEqual([]);
    expect(last().state).not.toBe('needs-you');
  });

  it("stays in Don't ask when the agent reports its own asking mode, and leaves it for another", async () => {
    const { hosts, driver, last, events, settings } = setup();
    driver.modes.push({ value: 'dontAsk', label: "Don't ask", description: '' });
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'go', attachments: [], model: null, permissionMode: 'dontAsk' });
    events().mode?.('default');
    expect(last().permissionMode).toBe('dontAsk');
    expect(settings.get(ID)?.permissionMode).toBe('dontAsk');
    events().mode?.('plan');
    expect(last().permissionMode).toBe('plan');
  });
});

describe('ProviderHosts Up next', () => {
  it('puts a steer in Up next while the turn takes no message (a compaction)', async () => {
    const { hosts, calls, last, turn, canSteer } = setup();
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null, permissionMode: 'plan' });
    turn.start();
    canSteer(false);
    expect((await send(hosts, 'wait for it', 'steer')).queued).toBe(true);
    expect(calls).not.toContain('steer:wait for it');
    expect(last().state).toBe('running');
    expect(last().queue.map((q) => q.text)).toEqual(['wait for it']);
    canSteer(true);
    turn.end();
    await Promise.resolve();
    expect(calls.at(-1)).toBe('send:wait for it');
  });

  it('puts an agent’s steer in Up next behind Send now, at a usage limit, and when the provider refuses it', async () => {
    let limited = false;
    const { hosts, session, calls, last, turn, turns } = setup([], { limits: { of: (profileId) => (limited ? { profileId, kind: null, resetsAt: null, since: 0, message: null, sessionIds: [] } : null), hit: () => {}, ok: () => {} } });
    const agent = (text: string) => hosts.send({ sessionId: ID, text, attachments: [], mode: 'steer', agent: true });
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null, permissionMode: 'plan' });
    turn.start();
    expect((await agent('join in')).queued).toBe(false);
    expect(calls.at(-1)).toBe('steer:join in');

    // Refused: the turn goes on as it was, and the message waits.
    const { send: takes } = session;
    session.send = async () => Promise.reject(new Error('timed out'));
    expect((await agent('refused')).queued).toBe(true);
    expect(last()).toMatchObject({ state: 'running', error: null });
    expect(last().queue.map((q) => q.text)).toEqual(['refused']);
    // One of yours says so instead, and the turn goes on too.
    await expect(send(hosts, 'mine', 'steer')).rejects.toThrow('timed out');
    expect(last().state).toBe('running');
    session.send = takes;

    // Send now: the turn is being stopped, and your message has the next one.
    session.interrupt = async () => void calls.push('interrupt');
    await send(hosts, 'Do this now', 'now');
    expect((await agent('report')).queued).toBe(true);
    turn.end();
    await vi.waitFor(() => expect(calls.at(-1)).toBe('send:Do this now'));
    turn.end();
    await vi.waitFor(() => expect(calls.at(-1)).toBe('send:refused'));
    turn.end();
    await vi.waitFor(() => expect(calls.at(-1)).toBe('send:report'));
    turn.end();
    expect(turns).toHaveLength(4);

    limited = true;
    expect((await agent('at the limit')).queued).toBe(true);
    expect(calls.at(-1)).toBe('send:report');
    limited = false;
    hosts.limitChanged('work-copilot');
    await vi.waitFor(() => expect(calls.at(-1)).toBe('send:at the limit'));
  });

  it('keeps an agent’s steer when the turn is stopped or ends meanwhile, and says so when it can’t start a turn', async () => {
    const { hosts, session, calls, last, turn } = setup();
    const agent = (text: string) => hosts.send({ sessionId: ID, text, attachments: [], mode: 'steer', agent: true });
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null, permissionMode: 'plan' });
    // The turn ends while the provider refuses the steer: it starts the next one, not left in Up next.
    turn.start();
    const { send: takes, interrupt } = session;
    session.send = async () => {
      session.send = takes;
      turn.end();
      throw new Error('no turn to steer');
    };
    await agent('too late');
    await vi.waitFor(() => expect(calls.at(-1)).toBe('send:too late'));

    // You stopped it: the message waits for you with the rest.
    session.interrupt = async () => {};
    turn.start();
    await hosts.interrupt(ID);
    expect((await agent('after stop')).queued).toBe(true);
    turn.end();
    expect(last()).toMatchObject({ state: 'idle', queueHold: 'stopped' });
    session.interrupt = interrupt;

    session.send = async () => Promise.reject(new Error('signed out'));
    await expect(agent('no turn')).rejects.toThrow('signed out');
    expect(last().queue.map((q) => q.text)).toEqual(['after stop']);
  });

  it('holds an agent’s steer that is refused after you stopped the turn it was for, also when the turn ended first', async () => {
    const { hosts, session, calls, last, turn } = setup();
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null, permissionMode: 'plan' });
    turn.start();
    const { send: takes } = session;
    let refuse = (_: Error) => {};
    session.send = () => new Promise((_, reject) => (refuse = reject));
    session.interrupt = async () => turn.end();
    const sent = hosts.send({ sessionId: ID, text: 'report', attachments: [], mode: 'steer', agent: true });
    await vi.waitFor(() => expect(last().state).toBe('running'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await hosts.interrupt(ID);
    expect(last()).toMatchObject({ state: 'idle', queueHold: null });
    session.send = takes;
    refuse(new Error('stopped'));
    expect((await sent).queued).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(last()).toMatchObject({ state: 'idle', queueHold: 'stopped', queue: [{ text: 'report' }] });
    expect(calls).not.toContain('send:report');
  });

  describe('with steered messages the provider drops unread', () => {
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    /** A turn under way with `a` and `b` steered into it, and `waits` in Up next. */
    const steered = async () => {
      const all = setup();
      await all.hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null, permissionMode: 'plan' });
      all.turn.start();
      const { send: takes } = all.session;
      all.session.send = async (text, ...rest) => (await takes(text, ...rest), `id-${text}`);
      await send(all.hosts, 'a', 'steer');
      await send(all.hosts, 'b', 'steer');
      await send(all.hosts, 'waits');
      const texts = () => all.last().queue.map((q) => q.text);
      return { ...all, texts };
    };

    it('puts them first in Up next after a Stop, which waits for you', async () => {
      const { hosts, session, calls, last, events, saved, texts } = await steered();
      session.interrupt = async () => (events().dropped!(['id-a', 'id-b']), events().state('idle'));
      await hosts.interrupt(ID);
      expect(texts()).toEqual(['a', 'b', 'waits']);
      expect(saved.get(ID)!.map((q) => q.text)).toEqual(['a', 'b', 'waits']);
      expect(last()).toMatchObject({ state: 'idle', queueHold: 'stopped' });
      expect(calls).not.toContain('send:a');
      await hosts.resumeQueue(ID);
      expect(calls.at(-1)).toBe('send:a');
    });

    it('sends them after the message that Send now stopped the turn for', async () => {
      const { hosts, session, calls, last, events, turn, texts } = await steered();
      session.interrupt = async () => (events().dropped!(['id-a', 'id-b']), events().state('idle'));
      await send(hosts, 'urgent', 'now');
      await vi.waitFor(() => expect(calls.at(-1)).toBe('send:urgent'));
      expect(texts()).toEqual(['a', 'b', 'waits']);
      expect(last().queueHold).toBeNull();
      turn.start();
      turn.end();
      await vi.waitFor(() => expect(calls.at(-1)).toBe('send:a'));
    });

    it('sends them after the one from Up next that Send now stopped the turn for', async () => {
      const { hosts, session, calls, last, events, texts } = await steered();
      await send(hosts, 'urgent');
      session.interrupt = async () => (events().dropped!(['id-a', 'id-b']), events().state('idle'));
      await hosts.sendQueuedNow(ID, last().queue[1]!.id);
      await vi.waitFor(() => expect(calls.at(-1)).toBe('send:urgent'));
      expect(texts()).toEqual(['a', 'b', 'waits']);
    });

    describe('after a Stop from the phone, which lets Up next go on', () => {
      it('goes on with them first when something waits', async () => {
        const { hosts, session, calls, events, turns, texts } = await steered();
        session.interrupt = async () => (events().dropped!(['id-a', 'id-b']), events().state('idle'));
        await hosts.interrupt(ID, 'continue');
        await vi.waitFor(() => expect(calls.at(-1)).toBe('send:a'));
        expect(texts()).toEqual(['b', 'waits']);
        expect(turns.at(-1)).toMatchObject({ stopped: true, superseded: true });
      });

      it('starts nothing when nothing waits', async () => {
        const { hosts, session, calls, last, events, turns, texts } = await steered();
        hosts.dequeue(ID, last().queue[0]!.id);
        session.interrupt = async () => (events().dropped!(['id-a', 'id-b']), events().state('idle'));
        await hosts.interrupt(ID, 'continue');
        await Promise.resolve();
        expect(texts()).toEqual(['a', 'b']);
        expect(last()).toMatchObject({ state: 'idle', queueHold: 'stopped' });
        expect(calls).not.toContain('send:a');
        expect(turns.at(-1)).toMatchObject({ stopped: true });
        expect(turns.at(-1)).not.toHaveProperty('superseded');
      });

      it('starts nothing for an agent’s steer that is refused because of it', async () => {
        const { hosts, session, calls, last, turn, texts } = await steered();
        hosts.dequeue(ID, last().queue[0]!.id);
        let refuse = (_: Error) => {};
        session.send = () => new Promise((_, reject) => (refuse = reject));
        session.interrupt = async () => turn.end();
        const sent = hosts.send({ sessionId: ID, text: 'report', attachments: [], mode: 'steer', agent: true });
        await new Promise((resolve) => setTimeout(resolve, 0));
        const count = calls.length;
        await hosts.interrupt(ID, 'continue');
        refuse(new Error('stopped'));
        expect((await sent).queued).toBe(true);
        expect(texts()).toEqual(['report']);
        expect(last().queueHold).toBe('stopped');
        expect(calls).toHaveLength(count);
      });
    });

    it('waits for you when an agent’s steer fails because the provider crashed', async () => {
      const { hosts, session, last, events, texts } = await steered();
      hosts.dequeue(ID, last().queue[0]!.id);
      let refuse = (_: Error) => {};
      let sends = 0;
      session.send = () => (sends++, new Promise((_, reject) => (refuse = reject)));
      const sent = hosts.send({ sessionId: ID, text: 'report', attachments: [], mode: 'steer', agent: true });
      await new Promise((resolve) => setTimeout(resolve, 0));
      events().state('error', 'crashed');
      refuse(new Error('crashed'));
      expect((await sent).queued).toBe(true);
      expect(texts()).toEqual(['report']);
      expect(last()).toMatchObject({ state: 'error', queueHold: 'error' });
      expect(sends).toBe(1);
    });

    describe('while Up next’s message is still being taken', () => {
      /** `waits` from Up next joined a turn; `drop` stops that turn before it is read. */
      const taking = async () => {
        const all = await steered();
        const takes = all.session.send;
        let refuse = (_: Error) => {};
        all.session.send = () => new Promise((_, reject) => (refuse = reject));
        all.turn.end();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(all.texts()).toEqual([]);
        all.turn.start();
        all.session.send = takes;
        all.session.interrupt = async () => (refuse(new UnreadError('stopped')), all.events().state('idle'));
        return all;
      };
      const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

      it('goes back to Up next behind Send now, and leaves the session as it is', async () => {
        const { hosts, calls, last, texts } = await taking();
        await send(hosts, 'urgent', 'now');
        await tick();
        expect(calls.at(-1)).toBe('send:urgent');
        expect(texts()).toEqual(['waits']);
        expect(last()).toMatchObject({ state: 'running', error: null, queueHold: null });
        expect(last().unsent).toBeUndefined();
        // The turn Send now started is known: a message waits for it.
        expect((await send(hosts, 'more')).queued).toBe(true);
      });

      it('puts the Send now message back at the head, with Try again, when that one fails', async () => {
        const { hosts, session, last, texts } = await taking();
        session.send = async () => {
          await tick();
          throw new Error('socket closed');
        };
        await send(hosts, 'urgent', 'now');
        await vi.waitFor(() => expect(last()).toMatchObject({ state: 'error', unsent: 1 }));
        expect(texts()).toEqual(['urgent', 'waits']);
        const again: string[] = [];
        session.send = async (text) => (again.push(text), 'id');
        await hosts.retry(ID);
        expect(again).toEqual(['urgent']);
        expect(texts()).toEqual(['waits']);
      });

      it('goes back first and waits for you after a Stop', async () => {
        const { hosts, last, texts } = await taking();
        await send(hosts, 'behind');
        await hosts.interrupt(ID);
        await tick();
        expect(texts()).toEqual(['waits', 'behind']);
        expect(last()).toMatchObject({ state: 'idle', error: null, queueHold: 'stopped' });
        await expect(hosts.retry(ID)).rejects.toThrow('Nothing to send again');
      });
    });

    it('puts Up next’s own one back when Codex crashed on it', async () => {
      const { hosts, session, last, events, turn, texts } = await steered();
      session.send = async () => {
        events().state('error', 'crashed');
        throw new UnreadError('crashed');
      };
      turn.end();
      await vi.waitFor(() => expect(last()).toMatchObject({ state: 'error', error: 'crashed', queueHold: 'error' }));
      expect(texts()).toEqual(['waits']);
      expect(last().unsent).toBeUndefined();
      await expect(hosts.retry(ID)).rejects.toThrow('Nothing to send again');
    });

    it('leaves one you sent with you when it was refused unread', async () => {
      const { hosts, session, last, events, turn } = await steered();
      hosts.dequeue(ID, last().queue[0]!.id);
      turn.end();
      session.send = async () => {
        events().state('idle');
        throw new UnreadError('stopped');
      };
      await expect(send(hosts, 'mine')).rejects.toThrow('stopped');
      expect(last()).toMatchObject({ state: 'idle', error: null });
      await expect(hosts.retry(ID)).rejects.toThrow('Nothing to send again');
    });

    it.each([
      ['a Send now', false, 'now'],
      ['a Send now at a usage limit', true, 'now'],
      ['a message', false, 'queue'],
      ['a message at a usage limit', true, 'queue'],
    ] as const)('still waits because of your Stop after %s that failed when nothing ran', async (_, atLimit, mode) => {
      let limited = false;
      const { hosts, session, last, turn, events } = setup([], { limits: { of: (profileId) => (limited ? { profileId, kind: null, resetsAt: null, since: 0, message: null, sessionIds: [] } : null), hit: () => {}, ok: () => {} } });
      await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null, permissionMode: 'plan' });
      turn.start();
      await send(hosts, 'waits');
      session.interrupt = async () => events().state('idle');
      await hosts.interrupt(ID);
      limited = atLimit;
      session.send = async () => {
        throw new Error('refused');
      };
      await expect(send(hosts, 'urgent', mode)).rejects.toThrow('refused');
      expect(last()).toMatchObject({ state: 'error', unsent: 1, queueHold: 'stopped' });
      expect(last().queue.map((q) => q.text)).toEqual(['waits']);
    });

    it('goes on with Up next after Send now when nothing ran', async () => {
      const { hosts, session, calls, last, events, turn } = await steered();
      session.interrupt = async () => events().state('idle');
      await hosts.interrupt(ID);
      expect(last().queueHold).toBe('stopped');
      await send(hosts, 'urgent', 'now');
      expect(calls.at(-1)).toBe('send:urgent');
      expect(last().queueHold).toBeNull();
      turn.start();
      turn.end();
      await vi.waitFor(() => expect(calls.at(-1)).toBe('send:waits'));
    });

    it('takes back one you sent that joined a turn', async () => {
      const { hosts, last, turn, events, texts } = await steered();
      hosts.dequeue(ID, last().queue[0]!.id);
      turn.end();
      await send(hosts, 'mine');
      events().dropped!(['id-mine']);
      expect(texts()).toEqual(['mine']);
    });

    it('sends with Send now, and goes on after it, when Up next was on hold', async () => {
      const { hosts, session, calls, last, events, turn, texts } = await steered();
      events().dropped!(['id-a']);
      expect(last().queueHold).toBe('stopped');
      session.interrupt = async () => events().state('idle');
      await send(hosts, 'urgent', 'now');
      await vi.waitFor(() => expect(calls.at(-1)).toBe('send:urgent'));
      expect(texts()).toEqual(['a', 'waits']);
      turn.start();
      turn.end();
      await vi.waitFor(() => expect(calls.at(-1)).toBe('send:a'));
    });

    it('waits for the usage limit, not for you, when an agent’s steer fails because of that', async () => {
      let limited = false;
      const { hosts, session, last, turn, events } = setup([], { limits: { of: (profileId) => (limited ? { profileId, kind: null, resetsAt: null, since: 0, message: null, sessionIds: [] } : null), hit: () => {}, ok: () => {} } });
      await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null, permissionMode: 'plan' });
      turn.start();
      session.send = async () => {
        limited = true;
        events().state('error', 'limit');
        throw new Error('limit');
      };
      expect((await hosts.send({ sessionId: ID, text: 'report', attachments: [], mode: 'steer', agent: true })).queued).toBe(true);
      expect(last()).toMatchObject({ state: 'error', queueHold: null, queue: [{ text: 'report' }] });
    });

    it('takes back one from Up next that joined a turn', async () => {
      const { hosts, turn, last, events, texts } = await steered();
      turn.end();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(texts()).toEqual([]);
      turn.start();
      await send(hosts, 'later');
      events().dropped!(['id-waits']);
      expect(texts()).toEqual(['waits', 'later']);
      expect(last().queueHold).toBe('stopped');
    });

    describe('and gives back only after the turn has ended', () => {
      it.each(['now', 'continue'] as const)('goes on with them in the next turn (%s)', async (stop) => {
        const { hosts, session, calls, last, events, turn, texts } = await steered();
        session.interrupt = async () => events().state('idle');
        if (stop === 'now') await send(hosts, 'urgent', 'now');
        else await hosts.interrupt(ID, 'continue');
        const next = stop === 'now' ? 'urgent' : 'waits';
        await vi.waitFor(() => expect(calls.at(-1)).toBe(`send:${next}`));
        turn.start();
        events().dropped!(['id-a', 'id-b']);
        expect(texts()).toEqual(stop === 'now' ? ['a', 'b', 'waits'] : ['a', 'b']);
        expect(last().queueHold).toBeNull();
        turn.end();
        await vi.waitFor(() => expect(calls.at(-1)).toBe('send:a'));
      });

      it('goes on with one it confirms only in the next turn', async () => {
        const { hosts, session, calls, last, events, turn } = await steered();
        const { send: takes } = session;
        let confirm = (_id: string) => {};
        session.send = () => new Promise((resolve) => (confirm = resolve));
        const late = send(hosts, 'late', 'steer');
        await tick();
        session.send = takes;
        session.interrupt = async () => events().state('idle');
        await send(hosts, 'urgent', 'now');
        await vi.waitFor(() => expect(calls.at(-1)).toBe('send:urgent'));
        turn.start();
        confirm('id-late');
        await late;
        events().dropped!(['id-late']);
        expect(last()).toMatchObject({ queueHold: null, queue: [{ text: 'late' }, { text: 'waits' }] });
      });

      it('has one that joined the next turn instead, and that turn’s Stop gave back late', async () => {
        const { hosts, session, last, events, turn, texts } = await steered();
        const { send: takes } = session;
        let confirm = (_id: string) => {};
        session.send = () => new Promise((resolve) => (confirm = resolve));
        const late = send(hosts, 'late', 'steer');
        await tick();
        session.send = takes;
        turn.end();
        await tick();
        turn.start();
        confirm('id-late');
        await late;
        session.interrupt = async () => events().state('idle');
        await hosts.interrupt(ID);
        events().dropped!(['id-late']);
        expect(texts()).toEqual(['late']);
        expect(last().queueHold).toBe('stopped');
      });

      it('goes on with them when nothing runs, not when the next message failed', async () => {
        for (const fails of [false, true]) {
          const { hosts, session, calls, last, events, turn } = await steered();
          hosts.dequeue(ID, last().queue[0]!.id);
          session.interrupt = async () => {};
          await send(hosts, 'urgent', 'now');
          const { send: takes } = session;
          if (fails) session.send = async () => Promise.reject(new Error('offline'));
          else hosts.dequeue(ID, last().queue[0]!.id);
          turn.end();
          await vi.waitFor(() => expect(last().state).toBe(fails ? 'error' : 'idle'));
          await tick();
          session.send = takes;
          if (fails) hosts.dequeue(ID, last().queue[0]!.id);
          events().dropped!(['id-a']);
          await tick();
          if (fails) expect(last()).toMatchObject({ queueHold: 'stopped', queue: [{ text: 'a' }] });
          else expect(calls.at(-1)).toBe('send:a');
        }
      });

      it('keeps one for you after a Stop, also when the provider confirmed it only then', async () => {
        const { hosts, session, calls, last, events, turn, texts } = await steered();
        let confirm = (_id: string) => {};
        session.send = () => new Promise((resolve) => (confirm = resolve));
        const late = send(hosts, 'late', 'steer');
        await vi.waitFor(() => expect(last().promptedAt).not.toBeNull());
        await tick();
        session.interrupt = async () => events().state('idle');
        await hosts.interrupt(ID);
        confirm('id-late');
        await late;
        events().dropped!(['id-b', 'id-late']);
        expect(texts()).toEqual(['b', 'late', 'waits']);
        expect(last()).toMatchObject({ state: 'idle', queueHold: 'stopped' });
        turn.start();
        turn.end();
        await tick();
        expect(calls).not.toContain('send:b');
      });

      it('keeps them for you when nothing waited at a phone’s Stop, also while an agent’s turn runs', async () => {
        const { hosts, session, last, events, turn, texts } = await steered();
        hosts.dequeue(ID, last().queue[0]!.id);
        session.interrupt = async () => events().state('idle');
        await hosts.interrupt(ID, 'continue');
        turn.start();
        events().dropped!(['id-a']);
        expect(texts()).toEqual(['a']);
        expect(last().queueHold).toBe('stopped');
      });
    });

    it('waits for you too when the turn was stopped another way', async () => {
      const { calls, last, events, texts } = await steered();
      events().dropped!(['id-a']);
      events().state('idle');
      expect(texts()).toEqual(['a', 'waits']);
      expect(last().queueHold).toBe('stopped');
      expect(calls).not.toContain('send:a');
    });

    it('keeps them when the session closes', async () => {
      const { hosts, session, last, events, saved } = await steered();
      session.close = async () => events().dropped!(['id-a', 'id-b']);
      await hosts.close(ID);
      expect(saved.get(ID)!.map((q) => q.text)).toEqual(['a', 'b', 'waits']);
      expect(last().state).toBe('closed');
    });

    it('gives one that is dropped late to the session that was opened again', async () => {
      const { hosts, last, events, saved, texts } = await steered();
      const old = events();
      await hosts.close(ID);
      await send(hosts, 'again');
      old.dropped!(['id-a']);
      expect(texts()).toEqual(['a', 'waits']);
      expect(saved.get(ID)!.map((q) => q.text)).toEqual(['a', 'waits']);
      expect(last().state).toBe('running');
    });

    it('gives several to a session that is idle by then in the order they were sent', async () => {
      const { hosts, calls, last, events, turn, texts } = await steered();
      hosts.dequeue(ID, last().queue[0]!.id);
      const old = events();
      await hosts.close(ID);
      await send(hosts, 'again');
      turn.start();
      turn.end();
      old.dropped!(['id-a', 'id-b']);
      expect(calls.at(-1)).toBe('send:a');
      expect(texts()).toEqual(['b']);
    });

    it('knows only those of the turn under way and the one before', async () => {
      const { hosts, events, turn, last, texts } = await steered();
      events().dropped!(['unknown']);
      expect(last().queueHold).toBeNull();
      turn.end();
      await tick();
      expect(texts()).toEqual([]);
      events().dropped!(['id-a', 'unknown']);
      expect(texts()).toEqual(['a']);
      hosts.dequeue(ID, last().queue[0]!.id);
      turn.end();
      // Said twice: still one turn.
      turn.end();
      events().dropped!(['id-b']);
      expect(texts()).toEqual([]);
      events().dropped!(['id-waits']);
      expect(texts()).toEqual(['waits']);
    });
  });

  describe('with a message that fails after its session closed', () => {
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    /** A running session whose next message fails when told to. */
    const running = async () => {
      const all = setup();
      await all.hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null, permissionMode: 'plan' });
      const { send: takes } = all.session;
      let refuse = (_: Error) => {};
      const refuseNext = () => (all.session.send = () => new Promise((_, reject) => (refuse = reject)));
      return { ...all, refuseNext, takeAgain: () => (all.session.send = takes), refuse: () => refuse(new Error('was closed')) };
    };
    const agent = (hosts: ProviderHosts, text: string) => hosts.send({ sessionId: ID, text, attachments: [], mode: 'steer', agent: true });

    it('leaves the session closed, and says why to you', async () => {
      const { hosts, last, turn, refuseNext, refuse } = await running();
      turn.start();
      turn.end();
      refuseNext();
      const sent = send(hosts, 'mine').catch((error: Error) => error.message);
      await tick();
      await hosts.close(ID);
      refuse();
      expect(await sent).toContain('was closed');
      expect(last()).toMatchObject({ state: 'closed', error: null });
      expect(last().unsent).toBeUndefined();
    });

    it('keeps an agent’s steer in Up next', async () => {
      const { hosts, last, saved, turn, refuseNext, refuse } = await running();
      turn.start();
      refuseNext();
      const sent = agent(hosts, 'report');
      await tick();
      await hosts.close(ID);
      refuse();
      expect((await sent).queued).toBe(true);
      expect(saved.get(ID)!.map((q) => q.text)).toEqual(['report']);
      expect(last().state).toBe('closed');
    });

    it('puts what Up next was sending back at its head', async () => {
      const lists: string[][] = [];
      const { hosts, last, saved, turn, refuseNext, refuse } = await running();
      (hosts as unknown as { deps: ProviderHostsDeps }).deps.onUpNext = (_id, queue) => lists.push(queue.map((q) => q.text));
      turn.start();
      await send(hosts, 'a');
      await send(hosts, 'b');
      refuseNext();
      turn.end();
      await tick();
      expect(saved.get(ID)!.map((q) => q.text)).toEqual(['b']);
      await hosts.close(ID);
      refuse();
      await vi.waitFor(() => expect(saved.get(ID)!.map((q) => q.text)).toEqual(['a', 'b']));
      expect(lists.at(-1)).toEqual(['a', 'b']);
      expect(last().state).toBe('closed');
    });

    it('gives it to the session that was opened again, and leaves that one as it is', async () => {
      const { hosts, calls, last, saved, turn, refuseNext, takeAgain, refuse } = await running();
      turn.start();
      refuseNext();
      const sent = agent(hosts, 'report');
      await tick();
      await hosts.close(ID);
      takeAgain();
      await send(hosts, 'again');
      expect(calls.at(-1)).toBe('send:again');
      refuse();
      expect((await sent).queued).toBe(true);
      expect(last()).toMatchObject({ state: 'running', queue: [{ text: 'report' }] });
      expect(saved.get(ID)!.map((q) => q.text)).toEqual(['report']);
      turn.end();
      await vi.waitFor(() => expect(calls.at(-1)).toBe('send:report'));
    });

    it('sends it at once when the session that was opened again is idle', async () => {
      const { hosts, calls, turn, refuseNext, takeAgain, refuse } = await running();
      turn.start();
      refuseNext();
      const sent = agent(hosts, 'report');
      await tick();
      await hosts.close(ID);
      takeAgain();
      await send(hosts, 'again');
      turn.end();
      refuse();
      await sent;
      await vi.waitFor(() => expect(calls.at(-1)).toBe('send:report'));
    });

    it('keeps one of each in Up next when the old turn ends after the session was opened again', async () => {
      const { hosts, saved, events, turn } = await running();
      turn.start();
      await send(hosts, 'waits');
      const old = events();
      await hosts.close(ID);
      await send(hosts, 'again');
      old.state('idle');
      await tick();
      expect(saved.get(ID)!.map((q) => q.text)).toEqual(['waits']);
    });

    it('adds it to what waits when the session is still being opened again', async () => {
      const { hosts, driver, saved, last, turn, refuseNext, takeAgain, refuse } = await running();
      turn.start();
      await send(hosts, 'waits');
      refuseNext();
      const sent = agent(hosts, 'report');
      await tick();
      await hosts.close(ID);
      takeAgain();
      let open = () => {};
      const start = driver.start.bind(driver);
      driver.start = async (config, events) => (await new Promise<void>((resolve) => (open = resolve)), start(config, events));
      const again = send(hosts, 'again');
      await tick();
      refuse();
      await sent;
      expect(saved.get(ID)!.map((q) => q.text)).toEqual(['waits', 'report']);
      open();
      await again;
      expect(last().queue.map((q) => q.text)).toEqual(['waits', 'report']);
    });

    it('goes to the session that runs now when it was opened again while the message was made ready', async () => {
      let ready = () => {};
      const { hosts, calls, last, saved, turn } = setup([], { links: { warm: (text: string) => (text === 'late' ? new Promise<void>((resolve) => (ready = resolve)) : Promise.resolve()), expand: (_id: string, text: string) => text } as never });
      await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null, permissionMode: 'plan' });
      turn.start();
      // Closed with a turn under way, opened again with another: it waits behind that one.
      const queued = send(hosts, 'late');
      await tick();
      await hosts.close(ID);
      await send(hosts, 'again');
      ready();
      expect((await queued).queued).toBe(true);
      expect(last()).toMatchObject({ state: 'running', queue: [{ text: 'late' }] });
      expect(saved.get(ID)!.map((q) => q.text)).toEqual(['late']);
      turn.end();
      await vi.waitFor(() => expect(calls.at(-1)).toBe('send:late'));
      turn.end();
      // Idle, and moved to another folder: it is sent there.
      const sent = send(hosts, 'late');
      await tick();
      expect(await hosts.move(ID, '/elsewhere')).toBe('now');
      const count = calls.length;
      ready();
      expect((await sent).queued).toBe(false);
      expect(calls.slice(count)).toEqual(['send:late']);
    });

    it.each([['queue', ['report', 'late']], ['now', ['late', 'report']]] as const)('keeps a message that was made ready during a turn (%s) next to an agent’s that failed', async (mode, waiting) => {
      let ready = () => {};
      const { hosts, session, calls, last, saved, turn } = setup([], { links: { warm: (text: string) => (text === 'late' ? new Promise<void>((resolve) => (ready = resolve)) : Promise.resolve()), expand: (_id: string, text: string) => text } as never });
      await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null, permissionMode: 'plan' });
      turn.start();
      let refuse = (_: Error) => {};
      session.send = () => new Promise((_, reject) => (refuse = reject));
      const report = agent(hosts, 'report');
      const late = send(hosts, 'late', mode);
      await tick();
      await hosts.close(ID);
      refuse(new Error('was closed'));
      expect((await report).queued).toBe(true);
      ready();
      expect((await late).queued).toBe(true);
      expect(saved.get(ID)!.map((q) => q.text)).toEqual(waiting);
      expect(last().state).toBe('closed');
      expect(calls).not.toContain('interrupt');
    });

    it('sends nothing to a session closed while the message was made ready', async () => {
      let ready = () => {};
      const { hosts, calls, last, turn } = setup([], { links: { warm: (text: string) => (text === 'late' ? new Promise<void>((resolve) => (ready = resolve)) : Promise.resolve()), expand: (_id: string, text: string) => text } as never });
      await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null, permissionMode: 'plan' });
      turn.start();
      turn.end();
      const sent = send(hosts, 'late').catch((error: Error) => error.message);
      await tick();
      await hosts.close(ID);
      ready();
      expect(await sent).toContain('was closed');
      expect(calls).not.toContain('send:late');
      expect(last().state).toBe('closed');
    });

    it('starts nothing from Up next when the turn ends while the session closes', async () => {
      const { hosts, session, calls, saved, turn } = await running();
      turn.start();
      await send(hosts, 'waits');
      session.close = async () => turn.end();
      await hosts.close(ID);
      await tick();
      expect(calls).not.toContain('send:waits');
      expect(saved.get(ID)!.map((q) => q.text)).toEqual(['waits']);
    });
  });

  it('sends an agent’s steer that Send now went past after it, without holding it', async () => {
    const { hosts, session, calls, last, turn } = setup();
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null, permissionMode: 'plan' });
    turn.start();
    const { send: takes } = session;
    let refuse = (_: Error) => {};
    session.send = () => new Promise((_, reject) => (refuse = reject));
    session.interrupt = async () => turn.end();
    const sent = hosts.send({ sessionId: ID, text: 'report', attachments: [], mode: 'steer', agent: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    session.send = takes;
    await send(hosts, 'mine first', 'now');
    turn.end();
    refuse(new Error('stopped'));
    await sent;
    await vi.waitFor(() => expect(calls.slice(-2)).toEqual(['send:mine first', 'send:report']));
    expect(last().queueHold).toBeNull();
  });

  it('still sends yours with Send now when an agent’s steer was refused while the turn was being stopped', async () => {
    const { hosts, session, calls, turn } = setup();
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null, permissionMode: 'plan' });
    turn.start();
    const { send: takes } = session;
    session.interrupt = async () => {};
    session.send = async () => {
      await hosts.interrupt(ID);
      throw new Error('stopped');
    };
    await hosts.send({ sessionId: ID, text: 'report', attachments: [], mode: 'steer', agent: true });
    session.send = takes;
    await send(hosts, 'mine first', 'now');
    turn.end();
    await vi.waitFor(() => expect(calls.at(-1)).toBe('send:mine first'));
  });

  it('still tries your unsent message again after an agent’s went to Up next at a usage limit', async () => {
    let limited = false;
    const { hosts, session, calls, last, turn } = setup([], { limits: { of: (profileId) => (limited ? { profileId, kind: null, resetsAt: null, since: 0, message: null, sessionIds: [] } : null), hit: () => {}, ok: () => {} } });
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null, permissionMode: 'plan' });
    turn.start();
    turn.end();
    const { send: takes } = session;
    session.send = async () => Promise.reject(new Error('offline'));
    await expect(send(hosts, 'mine')).rejects.toThrow('offline');
    expect(last()).toMatchObject({ state: 'error', unsent: 1, queueHold: null });
    session.send = takes;
    limited = true;
    await hosts.send({ sessionId: ID, text: 'report', attachments: [], mode: 'steer', agent: true });
    limited = false;
    await hosts.retry(ID);
    expect(calls).toContain('send:mine');
  });

  it('counts a card you denied with a stop as your Stop', async () => {
    const { hosts, session, last, turn, turns, events } = setup();
    await send(hosts, 'first');
    turn.start();
    await send(hosts, 'waits');
    // The provider stops the turn with the answer, and its end can come at once.
    session.respond = () => (events().permissionDone('r1'), turn.end());
    const card = { requestId: 'r1', toolName: 'Bash', input: {}, toolUseId: null, title: null, description: null, decisionReason: null, blockedPath: null, alwaysLabel: null, agentId: null, createdAt: 0 };
    events().permission(card);
    hosts.respond('r1', { behavior: 'deny', message: 'No', interrupt: true });
    expect(last()).toMatchObject({ state: 'idle', queueHold: 'stopped', queue: [{ text: 'waits' }] });
    expect(turns.at(-1)).toMatchObject({ stopped: true });
  });

  describe('on hold', () => {
    /** `waits` on hold in Up next, because you stopped the turn. */
    const held = async (extra: Partial<ProviderHostsDeps> = {}) => {
      const all = setup([], extra);
      await send(all.hosts, 'first');
      all.turn.start();
      await send(all.hosts, 'waits');
      await all.hosts.interrupt(ID);
      expect(all.last().queueHold).toBe('stopped');
      return all;
    };

    it('goes on after a message of your own, not after an agent’s', async () => {
      const { hosts, calls, last, turn } = await held();
      await hosts.send({ sessionId: ID, text: 'report', attachments: [], mode: 'steer', agent: true });
      expect(last().queueHold).toBe('stopped');
      turn.end();
      await send(hosts, 'mine');
      expect(last().queueHold).toBeNull();
      turn.end();
      await vi.waitFor(() => expect(calls.at(-1)).toBe('send:waits'));
    });

    it('goes on after your message to a session that was closed', async () => {
      const { hosts, calls, turn } = await held();
      await hosts.close(ID);
      await send(hosts, 'mine');
      turn.end();
      await vi.waitFor(() => expect(calls.at(-1)).toBe('send:waits'));
    });

    it('stays on hold when your message for the turn under way is refused', async () => {
      const { hosts, session, last, turn } = await held();
      await hosts.send({ sessionId: ID, text: 'report', attachments: [], mode: 'steer', agent: true });
      turn.start();
      session.send = async () => Promise.reject(new Error('refused'));
      await expect(send(hosts, 'mine', 'steer')).rejects.toThrow('refused');
      expect(last()).toMatchObject({ state: 'running', queueHold: 'stopped' });
    });

    it.each([false, true])('stays on hold when a Send now from Up next fails, and that one is back at its head (usage limit: %s)', async (atLimit) => {
      let limited = false;
      const { hosts, session, last } = await held({ limits: { of: (profileId) => (limited ? { profileId, kind: null, resetsAt: null, since: 0, message: null, sessionIds: [] } : null), hit: () => {}, ok: () => {} } });
      await send(hosts, 'mine');
      await send(hosts, 'b');
      await hosts.interrupt(ID);
      expect(last().queue.map((q) => q.text)).toEqual(['waits', 'b']);
      limited = atLimit;
      session.send = async () => Promise.reject(new Error('offline'));
      await hosts.sendQueuedNow(ID, last().queue[1]!.id);
      expect(last()).toMatchObject({ state: 'error', unsent: 1, queueHold: 'stopped' });
      expect(last().queue.map((q) => q.text)).toEqual(['b', 'waits']);
      limited = false;
      hosts.limitChanged('work-copilot');
      expect(last().state).toBe('error');
    });

    it('sends a Send now after the turn it stops, also when Up next was on hold', async () => {
      const { hosts, calls, last, turn, turns } = await held();
      await hosts.sendQueuedNow(ID, 'gone');
      expect(last().queueHold).toBe('stopped');
      await hosts.send({ sessionId: ID, text: 'report', attachments: [], mode: 'steer', agent: true });
      turn.start();
      expect(last().queueHold).toBe('stopped');
      await send(hosts, 'urgent', 'now');
      expect(calls.at(-1)).toBe('send:urgent');
      expect(last()).toMatchObject({ queueHold: null, queue: [{ text: 'waits' }] });
      expect(turns.at(-1)).toMatchObject({ stopped: true, superseded: true });
    });

    it('has the message once when you stop its Try again', async () => {
      const { hosts, session, last } = await held();
      const { close } = session;
      session.send = async () => Promise.reject(new Error('offline'));
      await expect(send(hosts, 'mine')).rejects.toThrow('offline');
      let closed = () => {};
      session.close = () => new Promise((resolve) => (closed = resolve));
      const again = hosts.retry(ID);
      await hosts.interrupt(ID);
      closed();
      await again;
      session.close = close;
      expect(last()).toMatchObject({ state: 'idle', queueHold: 'stopped', queue: [{ text: 'mine' }, { text: 'waits' }] });
      await expect(hosts.retry(ID)).rejects.toThrow('Nothing to send again');
    });

    it('goes on after Try again', async () => {
      const { hosts, session, calls, last, turn } = await held();
      const { send: takes } = session;
      session.send = async () => Promise.reject(new Error('offline'));
      await expect(send(hosts, 'mine')).rejects.toThrow('offline');
      expect(last()).toMatchObject({ unsent: 1, queueHold: 'stopped' });
      session.send = takes;
      await hosts.retry(ID);
      expect(calls.at(-1)).toBe('send:mine');
      expect(last().queueHold).toBeNull();
      turn.end();
      await vi.waitFor(() => expect(calls.at(-1)).toBe('send:waits'));
    });
  });

  describe('with one of its messages that fails', () => {
    const failing = async () => {
      const all = setup();
      await send(all.hosts, 'first');
      all.turn.start();
      await send(all.hosts, 'waits');
      const { send: takes } = all.session;
      all.session.send = async () => Promise.reject(new Error('offline'));
      all.turn.end();
      await vi.waitFor(() => expect(all.last()).toMatchObject({ state: 'error', unsent: 1, queueHold: 'error', queue: [{ text: 'waits' }] }));
      all.session.send = takes;
      return all;
    };

    it('waits for the usage limit, not for you, when Send now fails during one', async () => {
      let limited = false;
      const { hosts, session, last, turn } = setup([], { limits: { of: (profileId) => (limited ? { profileId, kind: null, resetsAt: null, since: 0, message: null, sessionIds: [] } : null), hit: () => {}, ok: () => {} } });
      await send(hosts, 'first');
      turn.start();
      await send(hosts, 'waits');
      limited = true;
      turn.end();
      session.send = async () => Promise.reject(new Error('offline'));
      await hosts.sendQueuedNow(ID, last().queue[0]!.id);
      expect(last()).toMatchObject({ state: 'error', queueHold: null, queue: [{ text: 'waits' }] });
    });

    it('still has it after you send something else', async () => {
      const { hosts, calls, turn } = await failing();
      await send(hosts, 'other');
      expect(calls.at(-1)).toBe('send:other');
      turn.end();
      await vi.waitFor(() => expect(calls.at(-1)).toBe('send:waits'));
    });

    it('sends it once with Try again, unless you stop that', async () => {
      const { hosts, session, calls, last } = await failing();
      const { close } = session;
      let closed = () => {};
      session.close = () => new Promise((resolve) => (closed = resolve));
      const stopped = hosts.retry(ID);
      await hosts.interrupt(ID);
      closed();
      await stopped;
      expect(last()).toMatchObject({ state: 'idle', queue: [{ text: 'waits' }] });
      expect(calls).not.toContain('send:waits');
      session.close = close;
      await hosts.resumeQueue(ID);
      expect(calls.at(-1)).toBe('send:waits');
      expect(last().queue).toEqual([]);
      await expect(hosts.retry(ID)).rejects.toThrow();
    });

    it('sends it with Try again on a session that starts anew', async () => {
      const { hosts, calls, last } = await failing();
      await hosts.retry(ID);
      expect(calls.slice(-3)).toEqual(['close', `start:${ID}:default`, 'send:waits']);
      expect(last().queue).toEqual([]);
    });

    it('has nothing to try again once you take it out', async () => {
      const { hosts, last } = await failing();
      expect(hosts.dequeue(ID, last().queue[0]!.id)?.text).toBe('waits');
      expect(last().unsent).toBeUndefined();
      await expect(hosts.retry(ID)).rejects.toThrow('Nothing to send again');
    });
  });

  it('tries a message again whose start failed, until another one got through', async () => {
    const { hosts, driver, calls, turn } = setup();
    const { start } = driver;
    driver.start = async () => Promise.reject(new Error('no start'));
    await expect(send(hosts, 'mine')).rejects.toThrow('no start');
    await expect(hosts.retry(ID)).rejects.toThrow('no start');
    driver.start = start;
    await hosts.retry(ID);
    expect(calls.at(-1)).toBe('send:mine');
    turn.end();
    await hosts.close(ID);
    driver.start = async () => Promise.reject(new Error('no start'));
    await expect(send(hosts, 'lost')).rejects.toThrow('no start');
    driver.start = start;
    await send(hosts, 'other');
    turn.end();
    await expect(hosts.retry(ID)).rejects.toThrow('Nothing to send again');
  });

  it('has no Try again while the next message is on its way', async () => {
    let ready = () => {};
    const { hosts, session, calls } = setup([], { links: { warm: (text) => (text === 'slow' ? new Promise((resolve) => (ready = resolve)) : Promise.resolve()), expand: (_id, text) => text } });
    const { send: takes } = session;
    session.send = async () => Promise.reject(new Error('offline'));
    await expect(send(hosts, 'mine')).rejects.toThrow('offline');
    session.send = takes;
    const slow = send(hosts, 'slow');
    await expect(hosts.retry(ID)).rejects.toThrow('Nothing to send again');
    ready();
    await slow;
    expect(calls.filter((c) => c.startsWith('send'))).toEqual(['send:slow']);
  });

  it('keeps what Try again sends when an older message of the closed session arrives late', async () => {
    const { hosts, session, calls, last } = setup();
    const { send: takes } = session;
    let arrive = () => {};
    session.send = () => new Promise((resolve) => (arrive = () => resolve('m')));
    const old = send(hosts, 'old');
    await new Promise((resolve) => setTimeout(resolve, 0));
    await hosts.close(ID);
    session.send = async () => Promise.reject(new Error('offline'));
    await expect(send(hosts, 'mine')).rejects.toThrow('offline');
    expect(last()).toMatchObject({ state: 'error', unsent: 1 });
    arrive();
    await old;
    session.send = takes;
    await hosts.retry(ID);
    expect(calls.at(-1)).toBe('send:mine');
  });

  it('keeps what Try again sends when an earlier message goes to Up next behind it', async () => {
    let ready = () => {};
    const { hosts, session, calls, last } = setup([], { links: { warm: (text: string) => (text === 'slow' ? new Promise<void>((resolve) => (ready = resolve)) : Promise.resolve()), expand: (_id: string, text: string) => text } });
    const { send: takes } = session;
    let refuse = (_: Error) => {};
    session.send = () => new Promise((_, reject) => (refuse = reject));
    const slow = send(hosts, 'slow');
    const mine = send(hosts, 'mine').catch((error: Error) => error.message);
    await new Promise((resolve) => setTimeout(resolve, 0));
    ready();
    expect((await slow).queued).toBe(true);
    refuse(new Error('offline'));
    expect(await mine).toBe('offline');
    expect(last()).toMatchObject({ state: 'error', unsent: 1 });
    session.send = takes;
    await hosts.retry(ID);
    expect(calls.at(-1)).toBe('send:mine');
  });

  it('queues while a turn runs, sends the next when it ends, and steers or stops it on request', async () => {
    const { hosts, calls, saved, last, turn, turns } = setup();
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null, permissionMode: 'plan' });
    expect(calls).toEqual(['start:new:plan', 'send:first']);
    turn.start();
    expect((await send(hosts, 'second')).queued).toBe(true);
    expect(last().queue.map((q) => q.text)).toEqual(['second']);
    expect(saved.get(ID)!.map((q) => q.text)).toEqual(['second']);
    await send(hosts, 'join in', 'steer');
    expect(calls.at(-1)).toBe('steer:join in');

    turn.end();
    await Promise.resolve();
    expect(calls.at(-1)).toBe('send:second');
    expect(last().queue).toEqual([]);

    // Send now: the turn stops, the message goes first, and the turn's end says it was superseded.
    turn.start();
    await send(hosts, 'later');
    await send(hosts, 'urgent', 'now');
    await Promise.resolve();
    expect(calls.slice(-2)).toEqual(['interrupt', 'send:urgent']);
    expect(turns.at(-1)).toMatchObject({ stopped: true, superseded: true });
    expect(last().queue.map((q) => q.text)).toEqual(['later']);
  });

  it('holds Up next after Stop until resumed, and edits and reorders it', async () => {
    const { hosts, calls, last, turn } = setup();
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null });
    turn.start();
    await send(hosts, 'a');
    await send(hosts, 'b');
    const [a, b] = last().queue;
    hosts.moveQueued(ID, b!.id, 0);
    expect(last().queue.map((q) => q.text)).toEqual(['b', 'a']);
    expect(hosts.dequeue(ID, a!.id)).toEqual({ text: 'a', attachments: [] });

    await hosts.interrupt(ID);
    expect(last()).toMatchObject({ state: 'idle', queueHold: 'stopped' });
    expect(calls.at(-1)).toBe('interrupt');
    await hosts.resumeQueue(ID);
    expect(calls.at(-1)).toBe('send:b');
    expect(last().queueHold).toBeNull();
  });

  it('brings back what was waiting after a restart, held, and resumes in the last mode', async () => {
    const { hosts, calls, settings, last } = setup([{ id: 'q1', text: 'kept', attachments: [], createdAt: 1 }]);
    settings.set(ID, { permissionMode: 'plan' });
    await hosts.resumeQueue(ID);
    expect(calls).toEqual(['start:c0ffee00-0000-4000-8000-000000000002:plan', 'send:kept']);
    expect(last().queue).toEqual([]);
  });

  it('keeps a mode picked while not running for the next resume, and checks it is one the provider has', async () => {
    const { hosts, settings, calls } = setup();
    expect((await hosts.commands(ID)).map((c) => c.name)).toEqual(['init']);
    await hosts.setPermissionMode(ID, 'plan');
    expect(settings.get(ID)).toEqual({ permissionMode: 'plan' });
    await send(hosts, 'go');
    expect(calls[0]).toBe(`start:${ID}:plan`);
    await expect(hosts.setPermissionMode(ID, 'bypassPermissions')).rejects.toMatchObject({ code: 'INVALID' });
    // A running session's own commands; before that, a new session's.
    expect((await hosts.commands(ID)).map((c) => c.name)).toEqual(['review']);
    await hosts.setPermissionMode(ID, 'default');
    expect(calls.at(-1)).toBe('mode:default');
  });
});

describe('ProviderHosts Stop and close while a session starts', () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const kept: StoredUpNext = { id: 'q1', text: 'kept', attachments: [], createdAt: 1 };
  /** Each start of the driver waits for `open` (or `fail`). */
  const slowStart = (stored: StoredUpNext[] = [], extra: Partial<ProviderHostsDeps> = {}) => {
    const all = setup(stored, extra);
    const waiting: Array<{ open(): void; fail(): void }> = [];
    const start = all.driver.start.bind(all.driver);
    all.driver.start = (config, events) => new Promise((resolve, reject) => waiting.push({ open: () => resolve(start(config, events)), fail: () => reject(new Error('no start')) }));
    const texts = () => all.last().queue.map((q) => q.text);
    return { ...all, waiting, texts };
  };

  it.each(['hold', 'continue'] as const)('keeps the message in Up next, ahead of what waited, when Stop (%s) comes while the session resumes', async (upNext) => {
    const { hosts, calls, last, turn, turns, waiting, texts } = slowStart([kept]);
    const sent = send(hosts, 'mine');
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    expect(last().state).toBe('starting');
    await hosts.interrupt(ID, upNext);
    waiting[0]!.open();
    expect((await sent).queued).toBe(true);
    await tick();
    expect(calls.filter((c) => c.startsWith('send'))).toEqual([]);
    expect(last()).toMatchObject({ state: 'idle', queueHold: 'stopped' });
    expect(texts()).toEqual(['mine', 'kept']);
    // Whoever waits for the turn hears it was stopped, once.
    expect(turns).toEqual([{ ok: true, error: null, stopped: true }]);
    await hosts.resumeQueue(ID);
    expect(calls.at(-1)).toBe('send:mine');
    turn.end();
    await vi.waitFor(() => expect(calls.at(-1)).toBe('send:kept'));
  });

  it('keeps several in the order they would have gone, and sends one you wrote after the Stop', async () => {
    const { hosts, calls, turn, waiting, texts, last } = slowStart([kept]);
    const before = [send(hosts, 'a'), send(hosts, 'b')];
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    await hosts.interrupt(ID);
    waiting[0]!.open();
    await Promise.all(before);
    expect(texts()).toEqual(['a', 'kept', 'b']);

    await hosts.close(ID);
    const early = send(hosts, 'c');
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    await hosts.interrupt(ID);
    const after = send(hosts, 'after');
    waiting[1]!.open();
    expect((await early).queued).toBe(true);
    expect((await after).queued).toBe(false);
    expect(calls.filter((c) => c.startsWith('send'))).toEqual(['send:after']);
    expect(last().queueHold).toBeNull();
    turn.end();
    await vi.waitFor(() => expect(calls.at(-1)).toBe('send:c'));
  });

  it('leaves Up next on hold when Stop comes while Send next resumes the session', async () => {
    const { hosts, calls, last, waiting, texts } = slowStart([kept]);
    const resumed = hosts.resumeQueue(ID);
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    await hosts.interrupt(ID);
    waiting[0]!.open();
    await resumed;
    expect(calls.filter((c) => c.startsWith('send'))).toEqual([]);
    expect(last()).toMatchObject({ state: 'idle', queueHold: 'saved' });
    expect(texts()).toEqual(['kept']);
  });

  it('keeps the message when Stop comes while a move restarts the session', async () => {
    const { hosts, session, calls, last, turn } = setup();
    await send(hosts, 'hello');
    turn.end();
    let closed = () => {};
    session.close = () => new Promise((resolve) => (closed = resolve));
    const moved = hosts.move(ID, '/elsewhere');
    const sent = send(hosts, 'hi');
    await hosts.interrupt(ID);
    closed();
    await moved;
    expect((await sent).queued).toBe(true);
    expect(calls).not.toContain('send:hi');
    expect(last()).toMatchObject({ state: 'idle', queueHold: 'stopped', queue: [{ text: 'hi' }] });
  });

  it('stays closed when you close it while a move restarts it', async () => {
    const { hosts, session, calls, turn } = setup();
    await send(hosts, 'hello');
    turn.end();
    const { close } = session;
    let closed = () => {};
    session.close = () => new Promise((resolve) => (closed = resolve));
    const moved = hosts.move(ID, '/elsewhere');
    const closing = hosts.close(ID);
    session.close = close;
    closed();
    await Promise.all([moved, closing]);
    expect(hosts.has(ID)).toBe(false);
    expect(calls).toEqual([`start:${ID}:default`, 'send:hello']);
    await send(hosts, 'again');
    expect(calls.at(-1)).toBe('send:again');
  });

  it('keeps the first message of a new session when Stop comes while its worktree is set up', async () => {
    const { hosts, calls, last, turns } = setup();
    let ready = () => {};
    const created = hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null, beforeFirstMessage: () => new Promise((resolve) => (ready = resolve)) });
    await vi.waitFor(() => expect(last()?.state).toBe('starting'));
    await tick();
    await hosts.interrupt(ID);
    ready();
    expect(await created).toBe(ID);
    expect(calls).toEqual(['start:new:default']);
    expect(last()).toMatchObject({ state: 'idle', queueHold: 'stopped', queue: [{ text: 'first' }] });
    expect(turns).toEqual([{ ok: true, error: null, stopped: true }]);
    await hosts.resumeQueue(ID);
    expect(calls.at(-1)).toBe('send:first');
  });

  /** A new session whose worktree is still being set up. */
  const settingUp = async () => {
    const all = setup();
    let ready = () => {};
    const created = all.hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null, beforeFirstMessage: () => new Promise((resolve) => (ready = resolve)) });
    await vi.waitFor(() => expect(all.last()?.state).toBe('starting'));
    await tick();
    return { ...all, created, ready: () => ready() };
  };

  it('sends the first message of a new session after the turn of one you sent during its setup', async () => {
    const { hosts, calls, last, turn, created, ready } = await settingUp();
    await send(hosts, 'mine');
    turn.start();
    ready();
    await created;
    expect(last()).toMatchObject({ state: 'running', queueHold: null, queue: [{ text: 'first' }] });
    turn.end();
    await vi.waitFor(() => expect(calls.at(-1)).toBe('send:first'));
  });

  it('keeps the first message of a new session when you stop the turn of one you sent during its setup', async () => {
    const { hosts, calls, last, turn, turns, created, ready } = await settingUp();
    await send(hosts, 'mine');
    turn.start();
    await hosts.interrupt(ID);
    ready();
    await created;
    expect(calls).toEqual(['start:new:default', 'send:mine', 'interrupt']);
    expect(last()).toMatchObject({ state: 'idle', queueHold: 'stopped', queue: [{ text: 'first' }] });
    expect(turns).toEqual([{ ok: true, error: null, stopped: true }]);
  });

  it('starts and keeps nothing of a new session stopped and closed during its setup', async () => {
    const { hosts, calls, last, saved, created, ready } = await settingUp();
    const failed = created.catch((error: Error) => error.message);
    await hosts.interrupt(ID);
    await hosts.close(ID);
    ready();
    expect(await failed).toBe('This session was closed');
    expect(calls).toEqual(['start:new:default', 'close']);
    expect(last().state).toBe('closed');
    expect(saved.get(ID)).toEqual([]);
  });

  it('keeps a Send now first in Up next when you stop it while the session resumes', async () => {
    const { hosts, calls, last, waiting, texts } = slowStart([kept]);
    const a = send(hosts, 'a');
    const urgent = send(hosts, 'urgent', 'now');
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    await hosts.interrupt(ID);
    waiting[0]!.open();
    expect((await urgent).queued).toBe(true);
    await a;
    expect(calls.filter((c) => c.startsWith('send'))).toEqual([]);
    expect(last().queueHold).toBe('stopped');
    expect(texts()).toEqual(['urgent', 'a', 'kept']);
  });

  it('keeps the message when Stop comes while the session closes for a changed system text', async () => {
    let outdated = false;
    const { hosts, session, calls, last, turn, turns } = setup([], { systemOutdated: () => outdated });
    await send(hosts, 'first');
    turn.end();
    outdated = true;
    let closed = () => {};
    session.close = () => new Promise((resolve) => (closed = resolve));
    const sent = send(hosts, 'mine');
    expect(hosts.inTurn(ID)).toBe(true);
    await hosts.interrupt(ID);
    expect(hosts.inTurn(ID)).toBe(false);
    closed();
    expect((await sent).queued).toBe(true);
    expect(calls).not.toContain('send:mine');
    expect(last()).toMatchObject({ state: 'idle', queueHold: 'stopped', queue: [{ text: 'mine' }] });
    expect(turns).toHaveLength(2);
  });

  it('keeps the message when Stop comes while its links are read, after the session resumed', async () => {
    let ready = () => {};
    const { hosts, calls, last } = setup([], { links: { warm: () => new Promise((resolve) => (ready = resolve)), expand: (_id, text) => text } });
    const sent = send(hosts, 'mine');
    await vi.waitFor(() => expect(last()?.state).toBe('idle'));
    await hosts.interrupt(ID);
    ready();
    expect((await sent).queued).toBe(true);
    expect(calls).toEqual([`start:${ID}:default`]);
    expect(last()).toMatchObject({ state: 'idle', queueHold: 'stopped', queue: [{ text: 'mine' }] });
  });

  /** `mine` waits for its links, stopped, and a turn of an agent's started since. */
  const stoppedBehindTurn = async (upNext: 'hold' | 'continue', mode?: 'now') => {
    let ready = () => {};
    const all = setup([], { links: { warm: (text) => (text === 'mine' ? new Promise((resolve) => (ready = resolve)) : Promise.resolve()), expand: (_id, text) => text } });
    const sent = send(all.hosts, 'mine', mode);
    await vi.waitFor(() => expect(all.last()?.state).toBe('idle'));
    await all.hosts.interrupt(ID, upNext);
    await all.hosts.send({ sessionId: ID, text: 'report', attachments: [], mode: 'steer', agent: true });
    all.turn.start();
    return { ...all, sent, ready: () => ready() };
  };

  it.each(['hold', 'continue'] as const)('keeps a message you stopped (%s) for you behind a turn that started since', async (upNext) => {
    const { hosts, calls, last, turn, sent, ready } = await stoppedBehindTurn(upNext);
    ready();
    expect((await sent).queued).toBe(true);
    expect(last()).toMatchObject({ state: 'running', queueHold: 'stopped', queue: [{ text: 'mine' }] });
    turn.end();
    await tick();
    expect(last()).toMatchObject({ state: 'idle', queueHold: 'stopped', queue: [{ text: 'mine' }] });
    expect(calls.at(-1)).toBe('send:report');
    await hosts.resumeQueue(ID);
    expect(calls.at(-1)).toBe('send:mine');
  });

  it('does not put a Send now you stopped ahead of the one the turn is being stopped for', async () => {
    const { hosts, session, calls, turn, sent, ready } = await stoppedBehindTurn('hold', 'now');
    session.interrupt = async () => void calls.push('interrupt');
    await send(hosts, 'urgent', 'now');
    ready();
    await sent;
    turn.end();
    await vi.waitFor(() => expect(calls.at(-1)).toBe('send:urgent'));
  });

  it.each(['your message', 'Try again'] as const)('stays closed when you close it while it closes to start again for %s', async (by) => {
    let outdated = false;
    const { hosts, session, calls, turn } = setup([], { systemOutdated: () => outdated });
    await send(hosts, 'first');
    turn.end();
    if (by === 'Try again') {
      const { send: takes } = session;
      session.send = async () => Promise.reject(new Error('offline'));
      await expect(send(hosts, 'mine')).rejects.toThrow('offline');
      session.send = takes;
    } else outdated = true;
    const { close } = session;
    let closed = () => {};
    session.close = () => new Promise((resolve) => (closed = resolve));
    const sent = (by === 'Try again' ? hosts.retry(ID) : send(hosts, 'mine')).then(() => 'sent', (error: Error) => error.message);
    await tick();
    const closing = hosts.close(ID);
    session.close = close;
    closed();
    await closing;
    expect(await sent).toBe('This session was closed');
    expect(hosts.has(ID)).toBe(false);
    expect(calls).toEqual([`start:${ID}:default`, 'send:first']);
    // The message is still there to try again.
    outdated = false;
    await hosts.retry(ID);
    expect(calls.slice(2)).toEqual([`start:${ID}:default`, 'send:mine']);
  });

  it('forgets a Send now that stopped a turn which never started, so an agent’s message still goes', async () => {
    const { hosts, session, last, turn } = setup();
    let fail = () => {};
    const { send: takes } = session;
    session.send = () => new Promise((_resolve, reject) => (fail = () => reject(new Error('offline'))));
    session.interrupt = async () => {};
    const first = send(hosts, 'first').catch(() => {});
    await vi.waitFor(() => expect(last()?.state).toBe('running'));
    await send(hosts, 'urgent', 'now');
    fail();
    await first;
    session.send = takes;
    // It would wait while a turn is being stopped.
    const steered = await hosts.send({ sessionId: ID, text: 'report', attachments: [], mode: 'steer', agent: true });
    expect(steered.queued).toBe(false);
    turn.end();
    expect(last()).toMatchObject({ state: 'idle', queueHold: 'error', queue: [{ text: 'urgent' }] });
  });

  it('hears nothing more from a session it closed', async () => {
    const seen: string[] = [];
    const { hosts, events, last, turn, turns } = setup([], { onPermission: () => seen.push('card') });
    await send(hosts, 'hello');
    turn.end();
    const old = events();
    await hosts.close(ID);
    const closed = last();
    old.state('running');
    old.usage({ contextTokens: 5, contextMax: 10 });
    old.tasks?.([]);
    old.permission({ requestId: 'r', toolName: 'Bash', input: {} } as never);
    old.state('idle');
    await tick();
    expect(last()).toBe(closed);
    expect(seen).toEqual([]);
    expect(turns).toHaveLength(1);
  });

  it('stops nothing for a Send now of a session you closed right after', async () => {
    const { hosts, calls, turn, last, saved } = setup();
    await send(hosts, 'first');
    turn.start();
    await send(hosts, 'a');
    await send(hosts, 'b');
    const sent = hosts.sendQueuedNow(ID, last().queue[1]!.id);
    await Promise.all([hosts.close(ID), sent]);
    expect(calls).toEqual([`start:${ID}:default`, 'send:first', 'close']);
    expect(saved.get(ID)!.map((m) => m.text)).toEqual(['a', 'b']);
  });

  it('opens it again only once the one closed during its start let go', async () => {
    const { hosts, session, waiting } = slowStart();
    void send(hosts, 'mine').catch(() => {});
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    let closed = () => {};
    session.close = () => new Promise((resolve) => (closed = resolve));
    void hosts.close(ID);
    const again = send(hosts, 'again');
    waiting[0]!.open();
    await tick();
    expect(waiting).toHaveLength(1);
    closed();
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    waiting[1]!.open();
    await again;
  });

  it('says there is nothing to stop when nothing runs or is on its way', async () => {
    const { hosts } = setup();
    await expect(hosts.interrupt(ID)).rejects.toMatchObject({ code: 'NOT_RUNNING' });
  });

  it('opens a session again only after a normal close is done, also for a message sent meanwhile', async () => {
    const { hosts, session, calls, turn } = setup();
    await send(hosts, 'hello');
    turn.end();
    let closed = () => {};
    session.close = () => new Promise((resolve) => (closed = () => (calls.push('closed'), resolve())));
    const closing = hosts.close(ID);
    // A second close waits for the first.
    void hosts.close(ID).then(() => calls.push('closed twice'));
    const sent = send(hosts, 'again');
    await tick();
    expect(calls).toEqual([`start:${ID}:default`, 'send:hello']);
    closed();
    await closing;
    await sent;
    expect(calls.slice(2)).toEqual(['closed', 'closed twice', `start:${ID}:default`, 'send:again']);
  });

  it.each(['your next message', 'Try again'] as const)('does not wait for ever for a close that hangs, with %s', async (by) => {
    const logs: string[] = [];
    const { hosts, session, calls, last, turns, events } = setup([], { log: (_level, message) => logs.push(message) });
    hosts.closeMs = 10;
    const { send: takes } = session;
    session.send = async () => Promise.reject(new Error('offline'));
    await expect(send(hosts, 'mine')).rejects.toThrow('offline');
    const old = events();
    session.close = () => new Promise(() => {});
    session.send = takes;
    if (by === 'Try again') await hosts.retry(ID);
    else {
      void hosts.close(ID);
      await send(hosts, 'mine');
    }
    expect(calls.at(-1)).toBe('send:mine');
    expect(logs.filter((l) => l.includes('not done in'))).toHaveLength(1);
    // What the one left behind still says is not about the session that runs now.
    old.state('error', 'gone');
    expect(last()).toMatchObject({ state: 'running', error: null });
    expect(turns).toEqual([]);
  });

  it('does not wait for ever for a start that hangs after you closed the session', async () => {
    const { hosts, calls, waiting } = slowStart();
    hosts.openMs = 10;
    void send(hosts, 'mine').catch(() => {});
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    void hosts.close(ID);
    const again = send(hosts, 'again');
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    waiting[1]!.open();
    await again;
    expect(calls.at(-1)).toBe('send:again');
  });

  it('starts nothing any more when the app quits before a start is reported', async () => {
    let free = (_: boolean) => {};
    const { hosts, calls } = setup([], { openElsewhere: () => new Promise((resolve) => (free = resolve)) });
    const sent = send(hosts, 'mine').catch((error: Error) => error.message);
    await tick();
    const all = hosts.closeAll();
    free(false);
    await all;
    expect(await sent).toBe('This session was closed');
    expect(calls).toEqual([]);
  });

  it.each([['from Up next', false], ['of yours', false], ['of yours', true]] as const)('has a message %s in Up next when the app quits while it is handed over (just closed: %s)', async (from, justClosed) => {
    const { hosts, session, calls, saved, turn } = setup();
    await send(hosts, 'first');
    turn.start();
    if (from === 'from Up next') await send(hosts, 'mine');
    await send(hosts, 'waits');
    if (from === 'of yours') await hosts.interrupt(ID);
    const texts = () => saved.get(ID)!.map((m) => m.text);
    let refuse = () => {};
    session.send = (text) => (calls.push(`send:${text}`), new Promise((_resolve, reject) => (refuse = () => reject(new Error('closed')))));
    const sent = from === 'from Up next' ? turn.end() : send(hosts, 'mine').catch(() => {});
    await vi.waitFor(() => expect(calls.at(-1)).toBe('send:mine'));
    expect(texts()).toEqual(['waits']);
    if (justClosed) void hosts.close(ID);
    void hosts.closeAll();
    // At once: nothing is saved any more after this.
    expect(texts()).toEqual(['mine', 'waits']);
    refuse();
    await sent;
    await tick();
    expect(texts()).toEqual(['mine', 'waits']);
  });

  it.each(['its links are read', 'the session opens'] as const)('has a message in Up next when the app quits while %s', async (what) => {
    const { hosts, calls, saved, waiting } = slowStart([], { links: { warm: () => (what === 'its links are read' ? new Promise(() => {}) : Promise.resolve()), expand: (_id, text) => text } });
    void send(hosts, 'mine', 'steer').catch(() => {});
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    if (what === 'its links are read') waiting[0]!.open();
    await tick();
    void hosts.closeAll();
    expect(saved.get(ID)!.map((m) => m.text)).toEqual(['mine']);
    waiting[0]!.open();
    await tick();
    expect(saved.get(ID)!.map((m) => m.text)).toEqual(['mine']);
    expect(calls).not.toContain('send:mine');
  });

  it('keeps the order of several messages that are handed over when the app quits, and has one that waits once', async () => {
    const { hosts, session, saved, turn } = setup();
    await send(hosts, 'first');
    turn.start();
    session.send = () => new Promise(() => {});
    session.interrupt = () => new Promise(() => {});
    void send(hosts, 'a', 'steer');
    void send(hosts, 'b', 'steer');
    void send(hosts, 'urgent', 'now');
    await tick();
    void hosts.closeAll();
    expect(saved.get(ID)!.map((m) => m.text)).toEqual(['a', 'b', 'urgent']);
  });

  it('has nothing in Up next of a message the provider took before the app quits', async () => {
    const { hosts, saved } = setup();
    await send(hosts, 'first');
    await hosts.closeAll();
    expect(saved.get(ID)).toEqual([]);
  });

  it('leaves Up next alone when the first message of a new session is refused as unread after you closed it', async () => {
    const { hosts, session, saved } = setup();
    let refuse = () => {};
    session.send = () => new Promise((_resolve, reject) => (refuse = () => reject(new UnreadError('stopped'))));
    const created = hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null }).catch((error: Error) => error.message);
    await tick();
    await hosts.close(ID);
    saved.set(ID, [kept]);
    refuse();
    expect(await created).toBe('stopped');
    expect(saved.get(ID)).toEqual([kept]);
  });

  it('lets go of a session closed while it opens, and opens it again for the next message', async () => {
    const { hosts, calls, last, waiting } = slowStart();
    const sent = send(hosts, 'mine').catch((error: Error) => error.message);
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    const closed = hosts.close(ID);
    expect(last().state).toBe('closed');
    expect(hosts.has(ID)).toBe(false);
    const again = send(hosts, 'again');
    await tick();
    // Not beside the first start: the provider would have the session open twice.
    expect(waiting).toHaveLength(1);
    waiting[0]!.open();
    await closed;
    expect(await sent).toBe('This session was closed');
    expect(calls).toEqual([`start:${ID}:default`, 'close']);
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    waiting[1]!.open();
    expect((await again).queued).toBe(false);
    expect(calls).toEqual([`start:${ID}:default`, 'close', `start:${ID}:default`, 'send:again']);
    expect(last().state).toBe('running');
  });

  it('opens it again too when the start that was closed fails, and not when that was closed as well', async () => {
    const { hosts, calls, last, waiting } = slowStart();
    const failure = (error: Error) => error.message;
    const first = send(hosts, 'first').catch(failure);
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    void hosts.close(ID);
    const second = send(hosts, 'second').catch(failure);
    await tick();
    void hosts.close(ID);
    const third = send(hosts, 'third');
    waiting[0]!.fail();
    expect(await first).toBe('This session was closed');
    expect(await second).toBe('This session was closed');
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    waiting[1]!.open();
    await third;
    expect(calls).toEqual([`start:${ID}:default`, 'send:third']);
    expect(last().state).toBe('running');
  });

  it('is not closed for a changed system text while it still opens', async () => {
    let outdated = false;
    const { hosts, calls, waiting } = slowStart([], { systemOutdated: () => outdated });
    const first = send(hosts, 'first');
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    outdated = true;
    const second = send(hosts, 'second');
    waiting[0]!.open();
    expect((await first).queued).toBe(false);
    expect((await second).queued).toBe(true);
    expect(calls).toEqual([`start:${ID}:default`, 'send:first']);
  });

  it('starts nothing when it is closed while the provider is asked who has it open', async () => {
    let free = (_: boolean) => {};
    const { hosts, calls } = setup([], { openElsewhere: () => new Promise((resolve) => (free = resolve)) });
    const sent = send(hosts, 'mine').catch((error: Error) => error.message);
    await tick();
    const closed = hosts.close(ID);
    free(false);
    await closed;
    expect(await sent).toBe('This session was closed');
    expect(calls).toEqual([]);
  });
});

describe("ProviderHosts cards of Seshboard's own", () => {
  const ask = { tool: 'mcp__seshboard__save_schedule', input: {}, title: 'wants to save a schedule', description: '', card: { kind: 'schedule', allowLabel: 'Save', lines: [], blocks: [], options: [], editor: null, draft: null } } as never;
  const asking = async () => {
    const done: string[] = [];
    const asked: PermissionRequest[] = [];
    const all = setup([], { onPermission: (request) => void asked.push(request), onPermissionResolved: (requestId) => void done.push(requestId) });
    await send(all.hosts, 'hello');
    all.turn.start();
    const answer = all.hosts.askApproval(ID, ask);
    expect(all.last().state).toBe('needs-you');
    return { ...all, answer, done, asked };
  };

  it('are denied when the session closes, so the tool that asked hears it', async () => {
    const { hosts, answer, done, asked, last } = await asking();
    await hosts.close(ID);
    expect(await answer).toEqual({ allowed: false, message: 'Session closed.', reply: {} });
    expect(done).toEqual([asked[0]!.requestId]);
    expect(last().state).toBe('closed');
  });

  it('are denied by Stop when no turn runs, and when they come while the turn is being stopped', async () => {
    const { hosts, session, turn, turns, answer, done, last } = await asking();
    turn.end();
    expect(turns).toHaveLength(1);
    await hosts.interrupt(ID);
    expect(await answer).toEqual({ allowed: false, message: 'Interrupted by the user.', reply: {} });
    expect(last().state).toBe('idle');
    // There was no turn, so none ended.
    expect(turns).toHaveLength(1);

    await send(hosts, 'more');
    turn.start();
    let stopped = () => {};
    session.interrupt = () => new Promise((resolve) => (stopped = resolve));
    const stop = hosts.interrupt(ID);
    expect(await hosts.askApproval(ID, ask)).toMatchObject({ allowed: false, message: 'Interrupted by the user.' });
    expect(done).toHaveLength(1);
    stopped();
    await stop;
  });

  it('say nothing about the session after it closed', async () => {
    const infos: string[] = [];
    const { hosts, turn } = setup([], { onInfo: (info) => infos.push(info.state) });
    await send(hosts, 'hello');
    turn.start();
    void hosts.askApproval(ID, ask);
    infos.length = 0;
    await hosts.close(ID);
    expect(infos).toEqual(['closed']);
  });

  it('are denied when the turn is stopped, and can no longer be allowed', async () => {
    const { hosts, answer, done, asked, last } = await asking();
    await hosts.interrupt(ID);
    expect(await answer).toEqual({ allowed: false, message: 'Interrupted by the user.', reply: {} });
    expect(done).toEqual([asked[0]!.requestId]);
    expect(hosts.list().permissions).toEqual([]);
    expect(last().state).toBe('idle');
  });

  it('stop the turn when you deny one and stop', async () => {
    const { hosts, calls, answer, asked, last } = await asking();
    await send(hosts, 'waits');
    hosts.respond(asked[0]!.requestId, { behavior: 'deny', message: 'No', interrupt: true });
    expect(await answer).toMatchObject({ allowed: false, message: 'No' });
    expect(calls).toContain('interrupt');
    expect(last()).toMatchObject({ state: 'idle', queueHold: 'stopped' });
  });
});

describe('ProviderHosts move, context and retry', () => {
  /** The folders the driver was started in. */
  const folders = (driver: ProviderDriver) => {
    const started: Array<string | undefined> = [];
    const start = driver.start.bind(driver);
    driver.start = (config, events) => (started.push(config.cwd), start(config, events));
    return started;
  };

  it('moves an idle session now: it closes and resumes in the new folder', async () => {
    const { hosts, driver, calls, last, turn } = setup();
    const started = folders(driver);
    await send(hosts, 'go');
    turn.end();
    expect(await hosts.move(ID, '/elsewhere')).toBe('now');
    expect(calls.filter((c) => c === 'close' || c.startsWith('start'))).toEqual([`start:${ID}:default`, 'close', `start:${ID}:default`]);
    expect(started).toEqual(['/w', '/elsewhere']);
    expect(last()).toMatchObject({ state: 'idle', cwd: '/elsewhere' });
  });

  it('moves a session in a turn once the turn is over, and the header has the new folder at once', async () => {
    const { hosts, driver, calls, last, turn } = setup();
    const started = folders(driver);
    await send(hosts, 'go');
    turn.start();
    expect(await hosts.move(ID, '/elsewhere')).toBe('after-turn');
    expect(last().cwd).toBe('/elsewhere');
    expect(calls).not.toContain('close');
    turn.end();
    await vi.waitFor(() => expect(started).toEqual(['/w', '/elsewhere']));
    expect(calls).toContain('close');
  });

  it('does not move a session that is not running here', async () => {
    const { hosts, calls } = setup();
    expect(await hosts.move(ID, '/elsewhere')).toBe('not-running');
    expect(calls).toEqual([]);
  });

  it('answers the context from what the driver reported, with its categories', async () => {
    const { hosts, events } = setup();
    await expect(hosts.context(ID)).rejects.toMatchObject({ code: 'NOT_RUNNING' });
    await send(hosts, 'go');
    await expect(hosts.context(ID)).rejects.toMatchObject({ code: 'CONTEXT_FAILED' });
    events().model('gpt-5');
    events().usage({ contextTokens: 13_000, contextMax: 128_000, categories: [{ name: 'System prompt', tokens: 3000 }, { name: 'Messages', tokens: 10_000 }, { name: 'Tool definitions', tokens: 0 }] });
    expect(await hosts.context(ID)).toEqual({
      totalTokens: 13_000,
      maxTokens: 128_000,
      percentage: 10,
      model: 'gpt-5',
      categories: [
        { name: 'System prompt', tokens: 3000, color: '', kind: 'used' },
        { name: 'Messages', tokens: 10_000, color: '', kind: 'used' },
      ],
    });
    // A provider that gives only a total has no categories.
    events().usage({ contextTokens: 20_000, contextMax: 128_000 });
    expect((await hosts.context(ID)).categories).toEqual([]);
  });

  it('shows a compaction while it runs, and drops it when the turn ends', async () => {
    const { hosts, events, last, turn } = setup();
    await send(hosts, 'go');
    turn.start();
    events().compacting!(true);
    expect(last().compacting).toBe(true);
    events().compacting!(false);
    expect(last().compacting).toBe(false);
    // A turn that ends in the middle of one (stopped, failed) leaves nothing behind.
    events().compacting!(true);
    turn.end();
    expect(last().compacting).toBe(false);
  });

  it('shows a retry while the provider retries, and drops it when the turn ends', async () => {
    const { hosts, events, last, turn } = setup();
    await send(hosts, 'go');
    turn.start();
    const retry = { attempt: 1, maxRetries: 0, delayMs: 0, status: 429, at: 1 };
    events().apiRetry!(retry);
    expect(last().apiRetry).toEqual(retry);
    events().apiRetry!(null);
    expect(last().apiRetry).toBeUndefined();
    events().apiRetry!(retry);
    events().state('error', 'boom');
    expect(last().apiRetry).toBeUndefined();
  });

  it('shows what the provider waits on, and drops it when the turn ends', async () => {
    const { hosts, events, last, turn } = setup();
    await send(hosts, 'go');
    turn.start();
    events().waiting!('Starting MCP servers');
    expect(last().waitLine).toBe('Starting MCP servers');
    events().waiting!(null);
    expect(last().waitLine).toBeUndefined();
    events().waiting!('Codex is checking its reply');
    turn.end();
    expect(last().waitLine).toBeUndefined();
  });

  it("passes a running tool's live output on, by the session", async () => {
    const outputs: unknown[] = [];
    const { hosts, events } = setup([], { onToolOutput: (sessionId, toolUseId, update) => outputs.push([sessionId, toolUseId, update]) });
    await send(hosts, 'go');
    events().toolOutput!('t1', { append: 'ok\n' });
    events().toolOutput!('t1', null);
    expect(outputs).toEqual([
      [ID, 't1', { append: 'ok\n' }],
      [ID, 't1', null],
    ]);
  });

  it('shows the call the provider is in, and drops it when the turn ends', async () => {
    const { hosts, events, last, turn } = setup();
    await send(hosts, 'go');
    turn.start();
    events().step!({ tool: 'Bash', command: 'npm test' });
    expect(last().step).toEqual({ tool: 'Bash', command: 'npm test' });
    events().step!(null);
    expect(last().step).toBeUndefined();
    events().step!({ tool: 'Read', file: '/w/a.ts' });
    turn.end();
    expect(last().step).toBeUndefined();
  });

  it('offers the provider\'s suggested reply between turns, and takes it back when a turn starts', async () => {
    const { hosts, events, last, turn } = setup();
    await send(hosts, 'go');
    // While the turn runs, a guess answers nothing yet.
    events().suggestion!('yes');
    expect(last().suggestion).toBeUndefined();
    turn.end();
    events().suggestion!(' yes, run the tests ');
    expect(last().suggestion).toBe('yes, run the tests');
    events().suggestion!(null);
    expect(last().suggestion).toBeUndefined();
    events().suggestion!('go');
    await send(hosts, 'next');
    expect(last().suggestion).toBeUndefined();
  });

  it('does not send a message again that the provider got, even when its turn failed', async () => {
    const { hosts, calls, turn, events } = setup();
    await send(hosts, 'fix it');
    turn.start();
    events().state('error', 'boom');
    calls.length = 0;
    await expect(hosts.retry(ID)).rejects.toMatchObject({ code: 'NOT_RUNNING' });
    expect(calls).toEqual([]);
  });

  it('shows Try again for a message that never reached the provider', async () => {
    const { hosts, last, calls, turn } = setup();
    await send(hosts, 'hello');
    turn.end();
    const start = calls.length;
    const failing = hosts as unknown as { hosts: Map<string, { session: { send: (...args: unknown[]) => Promise<string> } }> };
    const session = failing.hosts.get(ID)!.session;
    const working = session.send;
    // It fails once: the retry's start and send work again.
    session.send = async () => {
      session.send = working;
      throw new Error('socket closed');
    };
    await expect(send(hosts, 'again')).rejects.toMatchObject({ code: 'PROVIDER_FAILED' });
    expect(last()).toMatchObject({ state: 'error', unsent: 1 });
    expect(calls.length).toBe(start);
    // Try again: a new start and the message, once; then it has reached the provider and there is nothing left.
    await hosts.retry(ID);
    expect(calls.slice(start)).toEqual(['close', `start:${ID}:default`, 'send:again']);
    await expect(hosts.retry(ID)).rejects.toMatchObject({ code: 'NOT_RUNNING' });
  });

  it('names the profile to sign in to when a start or a message fails because its CLI is signed out', async () => {
    const blocked = { code: 'sign-in', about: { profile: 'work-copilot', name: 'Work Copilot', agent: 'GitHub Copilot' } };
    const signedOut = async () => ({ binary: '/c', version: null, signedIn: false, account: null, login: null, problem: 'Not signed in.', needsSignIn: true });
    const { hosts, driver, turn } = setup([], { profileName: () => 'Work Copilot' });
    const start = driver.start;
    driver.start = async () => {
      throw new Error('401');
    };
    // Signed in, so something else is wrong: no reason, whatever the words.
    await expect(send(hosts, 'hello')).rejects.toMatchObject({ code: 'PROVIDER_FAILED', message: '401', details: undefined });
    const signedIn = driver.status;
    driver.status = signedOut;
    await expect(send(hosts, 'hello')).rejects.toMatchObject({ code: 'PROVIDER_FAILED', message: '401', details: { blocked } });
    await expect(hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'hi', attachments: [], model: null })).rejects.toMatchObject({ details: { blocked } });
    driver.start = start;
    driver.status = signedIn;
    await send(hosts, 'hello');
    turn.end();
    driver.status = signedOut;
    (hosts as unknown as { hosts: Map<string, { session: { send: () => Promise<string> } }> }).hosts.get(ID)!.session.send = async () => {
      throw new Error('401');
    };
    await expect(send(hosts, 'again')).rejects.toMatchObject({ details: { blocked } });
  });

  it('moves a failed session now, not after a turn, and keeps its Try again', async () => {
    const { hosts, driver, last, turn } = setup();
    const started = folders(driver);
    await send(hosts, 'hello');
    turn.end();
    const failing = hosts as unknown as { hosts: Map<string, { session: { send: () => Promise<string> } }> };
    failing.hosts.get(ID)!.session.send = async () => {
      throw new Error('socket closed');
    };
    await expect(send(hosts, 'again')).rejects.toMatchObject({ code: 'PROVIDER_FAILED' });
    expect(await hosts.move(ID, '/elsewhere')).toBe('now');
    expect(started).toEqual(['/w', '/elsewhere']);
    expect(last()).toMatchObject({ state: 'error', unsent: 1, cwd: '/elsewhere' });
  });

  it('starts a session once when a message comes during its move, and sends it to the new session', async () => {
    const { hosts, driver, calls, turn } = setup();
    const started = folders(driver);
    await send(hosts, 'hello');
    turn.end();
    // The second start waits, so the message arrives while the move is between close and resume.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const start = driver.start.bind(driver);
    driver.start = async (config, events) => (await gate, start(config, events));
    const moved = hosts.move(ID, '/elsewhere');
    const sent = send(hosts, 'hi');
    release();
    await moved;
    await sent;
    expect(started).toEqual(['/w', '/elsewhere']);
    expect(calls.filter((c) => c.startsWith('start'))).toEqual([`start:${ID}:default`, `start:${ID}:default`]);
    expect(calls.filter((c) => c === 'close')).toHaveLength(1);
    expect(calls.at(-1)).toBe('send:hi');
  });

  it('moves an idle session once its last background task ends, as nothing else wakes the move', async () => {
    const { hosts, driver, events, turn } = setup();
    const started = folders(driver);
    await send(hosts, 'go');
    turn.end();
    const task = { taskId: 't1', type: 'local_bash', description: 'npm run dev', startedAt: 1 };
    events().tasks!([task]);
    expect(await hosts.move(ID, '/elsewhere')).toBe('after-turn');
    expect(started).toEqual(['/w']);
    events().tasks!([]);
    await vi.waitFor(() => expect(started).toEqual(['/w', '/elsewhere']));
  });

  it('moves a session that is still starting once it runs, and says after-turn', async () => {
    const { hosts, driver, turn } = setup();
    const started = folders(driver);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const start = driver.start.bind(driver);
    driver.start = async (config, events) => (await gate, start(config, events));
    const sent = send(hosts, 'go');
    await vi.waitFor(() => expect(started).toEqual([]));
    expect(await hosts.move(ID, '/elsewhere')).toBe('after-turn');
    release();
    await sent;
    turn.end();
    await vi.waitFor(() => expect(started).toEqual(['/w', '/elsewhere']));
  });

  it('ends in the last folder when it is moved twice during its start', async () => {
    const { hosts, driver, turn } = setup();
    const started = folders(driver);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const start = driver.start.bind(driver);
    driver.start = async (config, events) => (await gate, start(config, events));
    const sent = send(hosts, 'go');
    await vi.waitFor(() => expect(started).toEqual([]));
    expect(await hosts.move(ID, '/first')).toBe('after-turn');
    expect(await hosts.move(ID, '/second')).toBe('after-turn');
    release();
    await sent;
    turn.end();
    await vi.waitFor(() => expect(started.at(-1)).toBe('/second'));
    expect(started).not.toContain('/first');
  });
});

describe('ProviderHosts cheapModel', () => {
  it('rejects when the driver\'s lookup fails, so a failure is not taken for "none"', async () => {
    const { hosts, driver } = setup();
    driver.cheapModel = async () => { throw new Error('runtime not ready'); };
    await expect(hosts.cheapModel('work-copilot')).rejects.toThrow('runtime not ready');
    driver.cheapModel = async () => 'gpt-6-luna';
    expect(await hosts.cheapModel('work-copilot')).toBe('gpt-6-luna');
    driver.cheapModel = undefined;
    expect(await hosts.cheapModel('work-copilot')).toBeNull();
  });
});

describe('ProviderHosts usage limits', () => {
  const dirs: string[] = [];
  const caches: CacheDatabase[] = [];
  afterEach(() => {
    for (const cache of caches.splice(0)) cache.close();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** A provider session on real `UsageLimits` (a real SQLite file), as the engine wires them: a limit change reaches `limitChanged`. */
  function limited(mode: 'ask' | 'always' = 'ask') {
    const dir = mkdtempSync(join(tmpdir(), 'sb-provider-limits-'));
    dirs.push(dir);
    const cache = openCacheDatabase(join(dir, 'cache.sqlite'));
    caches.push(cache);
    const resumed: string[] = [];
    let hosts!: ProviderHosts;
    const limits = new UsageLimits({
      store: new LimitStore(cache.db),
      resume: async (sessionId) => void resumed.push(sessionId),
      profileOf: () => 'work-copilot',
      mode: () => mode,
      onChange: () => {},
      onLimitChanged: (profileId) => hosts.limitChanged(profileId),
      onResumed: () => {},
      log: () => {},
    });
    const t = setup([], { limits });
    hosts = t.hosts;
    return { ...t, limits, resumed };
  }
  const stop = (over: Partial<{ resetsAt: number | null; resumes: boolean; message: string }> = {}) => ({ kind: 'five_hour', resetsAt: Date.now() + 3_600_000, message: 'Limit reached', ...over });

  it('sets the profile\'s limit when a turn ends on one, shows it on the session, and holds Up next for it instead of for an error', async () => {
    const { hosts, calls, last, turn, events, limits } = limited();
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null });
    turn.start();
    await send(hosts, 'second');
    events().limit!(stop());
    events().state('error', 'Limit reached');
    expect(limits.of('work-copilot')).toMatchObject({ profileId: 'work-copilot', kind: 'five_hour', sessionIds: [ID] });
    expect(last()).toMatchObject({ state: 'error', queueHold: null, usageLimit: { profileId: 'work-copilot' } });
    await Promise.resolve();
    // Up next waits for the limit, not for you.
    expect(calls).not.toContain('send:second');
    expect(last().queue.map((q) => q.text)).toEqual(['second']);
  });

  it('sets the limit from a stop said after the failure (a status only a later read showed to be a limit), and frees the queue the failure held', async () => {
    const { hosts, calls, last, turn, events, limits } = limited();
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null });
    turn.start();
    await send(hosts, 'second');
    events().state('error', 'RESOURCE_EXHAUSTED');
    expect(limits.of('work-copilot')).toBeNull();
    expect(last()).toMatchObject({ state: 'error', queueHold: 'error' });
    events().limit!(stop({ message: 'RESOURCE_EXHAUSTED' }));
    expect(limits.of('work-copilot')).toMatchObject({ kind: 'five_hour' });
    expect(last()).toMatchObject({ queueHold: null, usageLimit: { profileId: 'work-copilot' } });
    await Promise.resolve();
    expect(calls).not.toContain('send:second');
  });

  it('ignores a late stop once another failure or a new turn came since', async () => {
    const { hosts, last, turn, events, limits } = limited();
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null });
    turn.start();
    events().state('error', 'Something else');
    events().limit!(stop({ message: 'Late one' }));
    expect(limits.of('work-copilot')).toBeNull();
    expect(last().usageLimit).toBeNull();
  });

  it('goes on with Up next once a turn gets through, and clears the limit', async () => {
    const { hosts, calls, last, turn, events, limits } = limited();
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null });
    turn.start();
    await send(hosts, 'second');
    events().limit!(stop());
    events().state('error', 'Limit reached');
    // Another turn (you sent something yourself) gets through.
    turn.start();
    turn.end();
    expect(limits.of('work-copilot')).toBeNull();
    expect(last().usageLimit).toBeNull();
    await vi.waitFor(() => expect(calls).toContain('send:second'));
  });

  it('lets Up next go as soon as the limit is cleared from elsewhere (Resume now)', async () => {
    const { hosts, calls, turn, events, limits } = limited();
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null });
    turn.start();
    await send(hosts, 'second');
    events().limit!(stop());
    events().state('error', 'Limit reached');
    limits.ok('work-copilot', ID);
    await vi.waitFor(() => expect(calls).toContain('send:second'));
  });

  it('arms a session to resume by itself after the reset, through the same limits as Claude Code', async () => {
    const { hosts, turn, events, limits } = limited('always');
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null });
    turn.start();
    events().limit!(stop());
    events().state('error', 'Limit reached');
    expect(limits.state().resumes.map((r) => r.sessionId)).toEqual([ID]);
  });

  it('never arms a limit that resets too slowly to wait for (Copilot\'s monthly quota), and says so when you try', async () => {
    const { hosts, turn, events, limits } = limited('always');
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null });
    turn.start();
    events().limit!({ kind: 'premium_requests', resetsAt: null, message: 'Quota used up', resumes: false });
    events().state('error', 'Quota used up');
    expect(limits.of('work-copilot')).toMatchObject({ kind: 'premium_requests', resumes: false });
    expect(limits.state().resumes).toEqual([]);
    expect(() => limits.arm(ID, true)).toThrow(/too slowly/);
  });

  it('treats a turn that fails for another reason, or that you stopped, as no limit and no all-clear', async () => {
    const { hosts, last, turn, events, limits } = limited();
    await hosts.create({ profileId: 'work-copilot', cwd: '/w', prompt: 'first', attachments: [], model: null });
    turn.start();
    await send(hosts, 'second');
    events().state('error', 'Something else');
    expect(limits.of('work-copilot')).toBeNull();
    expect(last().queueHold).toBe('error');
    // A limit is set; a stopped turn doesn't clear it.
    turn.start();
    events().limit!(stop());
    events().state('error', 'Limit reached');
    turn.start();
    await hosts.interrupt(ID);
    expect(limits.of('work-copilot')).not.toBeNull();
  });
});

describe('RoutedHostManager with a provider session that does not run yet', () => {
  const q = (id: string): StoredUpNext => ({ id, text: id, attachments: [], createdAt: 1 });
  const routed = (stored: StoredUpNext[], extra: Partial<ProviderHostsDeps> = {}) => {
    const all = setup(stored, extra);
    const upNext = { list: (id: string) => [...(all.saved.get(id) ?? [])], all: () => [], save: (id: string, m: readonly StoredUpNext[]) => void all.saved.set(id, [...m]) };
    // What Claude Code's side does with a provider's session.
    const assertClaudeSession = () => {
      throw new Error('READ_ONLY_SESSION');
    };
    const manager = new RoutedHostManager({ assertClaudeSession, upNext, sessionSettings: { get: (id: string) => all.settings.get(id) ?? null, set: (id: string, c: object) => void all.settings.set(id, { ...all.settings.get(id), ...c }) } } as never);
    manager.providers = all.hosts;
    const texts = () => all.saved.get(ID)!.map((m) => m.text);
    return { ...all, manager, texts };
  };

  it('sends one of Up next now, and the rest after it', async () => {
    const { manager, calls, turn } = routed([q('a'), q('b')]);
    await manager.sendQueuedNow(ID, 'b');
    expect(calls).toEqual([`start:${ID}:default`, 'send:b']);
    turn.end();
    await vi.waitFor(() => expect(calls.at(-1)).toBe('send:a'));
  });

  it('leaves Up next when Send now is stopped while the session opens', async () => {
    let free = (_: boolean) => {};
    const { manager, calls, last, texts } = routed([q('a'), q('b')], { openElsewhere: () => new Promise((resolve) => (free = resolve)) });
    const sent = manager.sendQueuedNow(ID, 'b');
    await new Promise((resolve) => setTimeout(resolve, 0));
    await manager.interrupt(ID);
    free(false);
    await sent;
    expect(calls).toEqual([`start:${ID}:default`]);
    expect(last().queueHold).toBe('saved');
    expect(texts()).toEqual(['a', 'b']);
  });

  it.each(['before', 'after'] as const)('edits Up next, saves a model and closes %s the start is reported', async (when) => {
    let free = (_: boolean) => {};
    let open = () => {};
    const { manager, driver, settings, texts } = routed([q('a'), q('b'), q('c')], { openElsewhere: () => new Promise((resolve) => (free = resolve)) });
    driver.start = () => new Promise((_, reject) => (open = () => reject(new Error('no start'))));
    const sent = manager.send({ sessionId: ID, text: 'mine', attachments: [], fork: false }).catch((error: Error) => error.message);
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (when === 'after') {
      free(false);
      await vi.waitFor(() => expect(manager.list().hosts).toHaveLength(1));
    }
    expect(manager.dequeue(ID, 'a')?.text).toBe('a');
    manager.moveQueued(ID, 'c', 0);
    expect(texts()).toEqual(['c', 'b']);
    if (when === 'before') {
      await manager.setModel(ID, 'm1');
      expect(settings.get(ID)?.model).toBe('m1');
    }
    manager.close(ID);
    free(false);
    open();
    expect(await sent).toBe('This session was closed');
    expect(texts()).toEqual(['c', 'b']);
  });
});
