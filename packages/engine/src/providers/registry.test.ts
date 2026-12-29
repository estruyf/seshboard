import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { demoCopilot } from './copilot/copilotDemo.ts';
import { fakeAppServer } from './codex/codexFakes.ts';
import { appStateFake } from '../system/testing.ts';
import { providerStatus } from './provider.ts';
import { createProvider, createProviderUpdater, detectProvider, providerCatalog } from './registry.ts';
import { fakeVibeServer } from './vibe/vibeFakes.ts';

const home = () => realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-detect-')));
const shellEnv = async () => ({});

describe('detecting a provider without a profile', () => {
  it("finds Copilot CLI, its own folder's sessions and who it is signed in as", async () => {
    const userHome = home();
    const copilotHome = join(userHome, '.copilot');
    for (const id of ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']) {
      mkdirSync(join(copilotHome, 'session-state', id), { recursive: true });
      writeFileSync(join(copilotHome, 'session-state', id, 'events.jsonl'), '');
    }
    const options = { env: { COPILOT_HOME: copilotHome }, home: userHome, shellEnv, copilot: demoCopilot() };
    const [info] = providerCatalog(options);
    expect(await detectProvider(info!, options)).toEqual({ id: 'copilot', installed: true, version: '1.0.125', folder: copilotHome, folderExists: true, sessions: 2, signedIn: true, login: 'demo-user' });
  });

  it('says when its CLI is missing, without starting anything', async () => {
    const userHome = home();
    let started = false;
    const options = {
      env: {},
      home: userHome,
      shellEnv,
      copilot: { binary: async () => null, createClient: async () => ((started = true), demoCopilot().createClient({ cliPath: '', env: {} })) as never },
    };
    const [info] = providerCatalog(options);
    expect(await detectProvider(info!, options)).toMatchObject({ installed: false, version: null, folder: join(userHome, '.copilot'), folderExists: false, sessions: 0, signedIn: false, login: null });
    expect(started).toBe(false);
  });

  it("finds Codex CLI without a driver: its rollout files and who it is signed in as, then stops its app-server", async () => {
    const userHome = home();
    const codexHome = join(userHome, '.codex');
    const day = join(codexHome, 'sessions', '2026', '11', '06');
    mkdirSync(day, { recursive: true });
    writeFileSync(join(day, 'rollout-2026-11-06T10-00-00-019a0000-0000-7000-8000-00000000000a.jsonl'), '');
    writeFileSync(join(day, 'rollout-2026-11-06T11-00-00-019a0000-0000-7000-8000-00000000000b.jsonl.zst'), '');
    const server = fakeAppServer({ 'account/read': () => ({ account: { type: 'chatgpt', email: 'me@example.com', planType: 'plus', workspaceName: null }, requiresOpenaiAuth: true }) });
    const options = { env: { CODEX_HOME: codexHome }, home: userHome, shellEnv, codex: { binary: async () => ({ path: '/fake/codex', version: '0.167.0' }), createAppServer: () => server } };
    const info = providerCatalog(options).find((p) => p.id === 'codex');
    expect(await detectProvider(info!, options)).toEqual({ id: 'codex', installed: true, version: '0.167.0', folder: codexHome, folderExists: true, sessions: 2, signedIn: true, login: 'me@example.com' });
    expect(server.disposed).toBe(1);
  });
});

it("reads Vibe's account and plan while its settings are open, and only then", async () => {
  const userHome = home();
  const createAppServer = () =>
    fakeVibeServer({
      'setup/status': () => ({ hasApiKey: true, activeCredentialSource: 'os_keyring' }),
      'session/start': () => ({ state: { session: { id: 'account-1' }, history: [], turns: [] } }),
      'account/read': () => ({ account: { status: 'ready', plan: { kind: 'chat', name: 'FREE', title: 'Free' } } }),
      'identity/read': () => ({ identity: { email: 'ada@example.com', firstName: 'Ada', lastName: 'Lovelace' } }),
      'session/stop': () => ({}),
    } as never);
  const vibe = { binary: async () => ({ path: '/fake/vibe', version: '3.2.0', appServer: '/fake/vibe-app-server' }), createAppServer };
  const adapter = createProvider({ id: 'v', provider: 'vibe', home: join(userHome, '.vibe') } as never, { env: {}, home: userHome, shellEnv, vibe });
  expect(await providerStatus(adapter)).toMatchObject({ signedIn: true, account: 'os_keyring', login: null });
  expect(await providerStatus(adapter, true)).toMatchObject({ signedIn: true, account: 'Ada Lovelace (Free)', login: 'ada@example.com' });
});

describe('update checks of providers', () => {
  const deps = { store: appStateFake(), ready: Promise.resolve(), onChange: () => {}, log: () => {} };

  it("checks Copilot CLI, Codex CLI and Antigravity CLI, each with its own CLI's answer", async () => {
    const userHome = home();
    const copilot = createProviderUpdater('copilot', { env: {}, home: userHome, shellEnv, copilot: demoCopilot() }, deps);
    const codex = createProviderUpdater('codex', { env: {}, home: userHome, shellEnv, codex: { binary: async () => ({ path: join(userHome, '.local', 'bin', 'codex'), version: '0.167.0' }), latestVersion: async () => '0.168.0' } }, deps);
    expect(copilot?.state).toMatchObject({ provider: 'copilot' });
    await codex!.check();
    expect(codex!.state).toMatchObject({ provider: 'codex', name: 'Codex CLI', status: 'available', installedVersion: '0.167.0', latestVersion: '0.168.0', command: 'codex update' });
    const agy = createProviderUpdater('antigravity', { env: {}, home: userHome, shellEnv, antigravity: { binary: async () => ({ path: join(userHome, '.local', 'bin', 'agy'), version: '1.5.12' }), latestVersion: async () => '1.5.16' } }, deps);
    await agy!.check();
    expect(agy!.state).toMatchObject({ provider: 'antigravity', name: 'Antigravity CLI', status: 'available', installedVersion: '1.5.12', latestVersion: '1.5.16', command: 'agy update' });
    const vibe = createProviderUpdater('vibe', { env: {}, home: userHome, shellEnv, vibe: { binary: async () => ({ path: join(userHome, '.local', 'bin', 'vibe'), version: '3.2.0', appServer: null }), latestVersion: async () => '3.2.4' } }, deps);
    await vibe!.check();
    expect(vibe!.state).toMatchObject({ provider: 'vibe', name: 'Mistral Vibe', status: 'available', installedVersion: '3.2.0', latestVersion: '3.2.4', command: 'uv tool upgrade mistral-vibe' });
    copilot?.close();
    codex!.close();
    agy!.close();
    vibe!.close();
  });
});

describe('a CLI older than Seshboard needs', () => {
  const codex = (version: string | null) => {
    const userHome = home();
    const server = fakeAppServer({ 'account/read': () => ({ account: { type: 'chatgpt', email: 'me@example.com', planType: 'plus', workspaceName: null }, requiresOpenaiAuth: true }) });
    const options = { env: {}, home: userHome, shellEnv, codex: { binary: async () => ({ path: '/fake/codex', version }), createAppServer: () => server } };
    return { adapter: createProvider({ id: 'work-codex', provider: 'codex', home: join(userHome, '.codex') } as never, options), server };
  };
  const config = { cwd: '/w', model: null, effort: null, permissionMode: 'default' as const };

  it('shows as the status problem, even when it is signed in, and refuses a start with the same text', async () => {
    const { adapter, server } = codex('0.150.0');
    const problem = 'Seshboard needs OpenAI Codex 0.151.0 or newer. You have 0.150.0. Update it in Settings › About.';
    expect(await adapter.driver!.status()).toMatchObject({ version: '0.150.0', signedIn: true, problem });
    await expect(adapter.driver!.start(config, {} as never)).rejects.toThrow(problem);
    expect(server.calls.some((c) => c.method === 'thread/start')).toBe(false);
  });

  it('looks the CLI up again after an update, without a restart, and starts its server again', async () => {
    const userHome = home();
    const servers: Array<ReturnType<typeof fakeAppServer>> = [];
    const make = () => {
      const server = fakeAppServer({ 'account/read': () => ({ account: { type: 'chatgpt', email: 'me@example.com', planType: 'plus', workspaceName: null }, requiresOpenaiAuth: true }) });
      servers.push(server);
      return server;
    };
    let installed = '0.150.0';
    const options = { env: {}, home: userHome, shellEnv, codex: { binary: async () => ({ path: '/fake/codex', version: installed }), createAppServer: make } };
    const adapter = createProvider({ id: 'work-codex', provider: 'codex', home: join(userHome, '.codex') } as never, options);
    expect((await adapter.driver!.status()).problem).toContain('0.150.0');
    expect(servers).toHaveLength(1);
    installed = '0.151.0';
    expect(await adapter.driver!.status()).toMatchObject({ version: '0.151.0', problem: null });
    // The client stays (the listeners on it, plan usage's among them): only its process of the old version is stopped.
    expect(servers).toHaveLength(1);
    expect(servers[0]!.restarted).toBe(1);
    expect(servers[0]!.disposed).toBe(0);
    expect(servers[0]!.calls.filter((c) => c.method === 'account/read')).toHaveLength(2);
  });

  it('never blocks a version at the minimum or newer, or one that cannot be read', async () => {
    for (const version of ['0.151.0', '0.167.0', null, 'nightly']) {
      const { adapter } = codex(version);
      expect(await adapter.driver!.status()).toMatchObject({ problem: null });
    }
  });
});
