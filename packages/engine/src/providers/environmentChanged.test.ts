import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { OptionalProvider } from '@seshboard/protocol';
import { createAcpConnection } from './acp/acpConnection.ts';
import { fakeAcpConnection } from './acp/acpFakes.ts';
import { createAppServer } from './codex/appServer.ts';
import { fakeAppServer } from './codex/codexFakes.ts';
import type { CopilotSdkClient } from './copilot/copilotDriver.ts';
import { keepBinary } from './keptBinary.ts';
import type { DriverEvents } from './provider.ts';
import { createProvider, type ProviderOptions } from './registry.ts';
import { createVibeAppServer } from './vibe/vibeAppServer.ts';
import { fakeVibeServer } from './vibe/vibeFakes.ts';

const fixture = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'seshboard-environment-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  return dir;
};

const ACP_AGENT = `
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id } = JSON.parse(line);
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { protocolVersion: 1 } }) + '\\n');
});
`;

type Env = () => Promise<Record<string, string | undefined>>;
/** Each provider's real process client on a fake agent, with a request to make of it. All keep a process for a minute. */
const clients = {
  codex: (env: Env) => {
    const server = createAppServer({ binary: async () => ({ path: process.execPath, args: [fixture('./codex/fixtures/fakeAppServer.mjs')], version: null }), env });
    return Object.assign(server, { ask: () => server.request('thread/list', {}) });
  },
  vibe: (env: Env) => {
    const server = createVibeAppServer({ binary: async () => ({ path: process.execPath, args: [fixture('./vibe/fixtures/fakeVibeAppServer.mjs')], version: null }), env });
    return Object.assign(server, { ask: () => server.request('setup/status', {}) });
  },
  acp: (env: Env) => {
    const script = join(tempDir(), 'agent.cjs');
    writeFileSync(script, ACP_AGENT);
    const server = createAcpConnection({ agentName: 'Fake CLI', command: async () => ({ path: process.execPath, args: [script] }), env });
    return Object.assign(server, { ask: () => server.request('echo', {}) });
  },
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Longer than a process from before the environment changed stays idle. */
const PAST_STALE_MS = 1_500;

describe.each(Object.entries(clients))('the %s process when the environment changes', (_name, make) => {
  const start = (env: Env = async () => process.env) => {
    const server = make(env);
    onTestFinished(() => server.dispose());
    return server;
  };
  const stopped = (server: { pid(): number | null }) => vi.waitFor(() => expect(server.pid()).toBeNull(), { timeout: 10_000 });

  it('stops at once when nothing uses it, and the next one reads the environment and stays', async () => {
    const env = vi.fn(async () => process.env);
    const server = start(env);
    await server.ask();
    const first = server.pid();
    server.environmentChanged!();
    // Well within the second a used one stays: a session started now isn't in it.
    await sleep(50);
    await server.ask();
    const next = server.pid();
    expect(next).not.toBeNull();
    expect(next).not.toBe(first);
    expect(env).toHaveBeenCalledTimes(2);
    await sleep(PAST_STALE_MS);
    expect(server.pid()).toBe(next);
  }, 120_000);

  it('goes on while a session runs in it and between the requests that end it, and stops soon after', async () => {
    const server = start();
    await server.ask();
    const first = server.pid();
    const release = server.hold();
    const gone = vi.fn();
    void server.environmentChanged!()!.then(gone);
    await sleep(PAST_STALE_MS);
    expect(server.pid()).toBe(first);
    release();
    await sleep(50);
    await server.ask();
    await sleep(50);
    expect(server.pid()).toBe(first);
    // It can still answer.
    expect(gone).not.toHaveBeenCalled();
    await stopped(server);
    await vi.waitFor(() => expect(gone).toHaveBeenCalled(), { timeout: 10_000 });
    // Nothing runs: nothing to wait for.
    expect(server.environmentChanged!()).toBeUndefined();
  }, 120_000);

  it('stops soon when it was still starting', async () => {
    let answer!: () => void;
    const gate = new Promise<void>((resolve) => (answer = resolve));
    const env = vi.fn(async () => (await gate, process.env));
    const server = start(env);
    const asked = server.ask();
    await vi.waitFor(() => expect(env).toHaveBeenCalled());
    server.environmentChanged!();
    answer();
    await asked;
    await stopped(server);
  }, 120_000);
});

describe('a kept CLI', () => {
  it('is looked up until found, and again once forgotten or outdated', async () => {
    const answers = [null, 'old', 'new', 'newer'];
    const lookup = vi.fn(async () => answers.shift()!);
    const cli = keepBinary(lookup, (found) => found === 'old');
    expect(await cli.find()).toBeNull();
    expect(await cli.find()).toBe('old');
    expect(await cli.find()).toBe('new');
    expect(await cli.find()).toBe('new');
    cli.forget();
    expect(cli.kept()).toBeNull();
    expect(await cli.find()).toBe('newer');
    expect(lookup).toHaveBeenCalledTimes(4);
  });

  it('is never the one a lookup from before it was forgotten finds', async () => {
    let answer!: (found: string) => void;
    const lookup = vi.fn<() => Promise<string>>().mockImplementationOnce(() => new Promise((resolve) => (answer = resolve))).mockResolvedValue('new');
    const cli = keepBinary(lookup);
    const asked = cli.find();
    cli.forget();
    answer('old');
    expect(await asked).toBe('new');
    expect(cli.kept()).toBe('new');
  });
});

describe('a provider when the environment changes', () => {
  /** An adapter whose CLI moves from `/old` to `/new`, and what its processes were told. */
  const provider = (id: OptionalProvider, versions: { old: string; new: string }, opened: () => unknown = () => ({}), account: () => unknown = () => ({ account: null, requiresOpenaiAuth: false })) => {
    const home = tempDir();
    let stopped!: () => void;
    const told = vi.fn(() => new Promise<void>((resolve) => (stopped = resolve)));
    let bin: 'old' | 'new' = 'old';
    const binary = async () => ({ path: `/${bin}/cli`, version: versions[bin], appServer: `/${bin}/app-server` });
    const options: ProviderOptions = {
      env: {},
      home,
      shellEnv: async () => ({}),
      codex: { binary, createAppServer: () => Object.assign(fakeAppServer({ 'account/read': account } as never), { environmentChanged: told }) },
      antigravity: { binary, createConnection: () => ({ ...fakeAcpConnection({ 'session/new': opened }).connection, environmentChanged: told }) },
      vibe: { binary, createAppServer: () => Object.assign(fakeVibeServer({ 'setup/status': () => ({ hasApiKey: true }) } as never), { environmentChanged: told }) },
    };
    const adapter = createProvider({ id: 'p', provider: id, home: join(home, 'profile') } as never, options);
    return { adapter, told, move: () => (bin = 'new'), stop: () => stopped() };
  };

  // Antigravity reads through one process and runs sessions in another.
  it.each([['codex', '0.167.0', 1], ['antigravity', '1.5.30', 2], ['vibe', '3.2.0', 1]] as const)('%s looks its CLI up again and tells its processes', async (id, version, processes) => {
    const { adapter, told, move } = provider(id, { old: version, new: version });
    expect((await adapter.driver!.status()).binary).toBe('/old/cli');
    move();
    expect((await adapter.driver!.status()).binary).toBe('/old/cli');
    adapter.environmentChanged!();
    expect(told).toHaveBeenCalledTimes(processes);
    expect((await adapter.driver!.status()).binary).toBe('/new/cli');
  });

  it('copilot stops its runtime', async () => {
    const stop = vi.fn(async () => {});
    const home = tempDir();
    const copilot = { binary: async () => ({ path: '/bin/copilot', version: '1.0.90' }), createClient: async () => ({ start: async () => {}, stop, getAuthStatus: async () => ({ isAuthenticated: true }) }) as unknown as CopilotSdkClient };
    const adapter = createProvider({ id: 'p', provider: 'copilot', home } as never, { env: {}, home, shellEnv: async () => ({}), copilot });
    await adapter.driver!.status();
    adapter.environmentChanged!();
    await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
  });

  it('antigravity keeps no status that was still being asked before the change', async () => {
    let answer!: () => void;
    const opened = vi.fn(() => ({})).mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve({}))) as never);
    const { adapter, move } = provider('antigravity', { old: '1.5.30', new: '1.5.31' }, opened);
    const before = adapter.driver!.status();
    await vi.waitFor(() => expect(opened).toHaveBeenCalled());
    move();
    adapter.environmentChanged!();
    // Not the one still asked.
    expect((await adapter.driver!.status()).binary).toBe('/new/cli');
    answer();
    await before;
    expect((await adapter.driver!.status()).binary).toBe('/new/cli');
  });

  it('antigravity asks for its models again, also past an answer from before', async () => {
    const config = (value: string) => ({ configOptions: [{ id: 'model', type: 'select', currentValue: value, options: [{ value, name: value }] }] });
    let answer!: () => void;
    const opened = vi.fn(() => config('new')).mockImplementationOnce(() => config('old')).mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve(config('old')))) as never);
    const { adapter } = provider('antigravity', { old: '1.5.30', new: '1.5.31' }, opened);
    const models = async () => (await adapter.driver!.models()).map((m) => m.value);
    expect(await models()).toContain('old');
    adapter.environmentChanged!();
    const before = adapter.driver!.status();
    await vi.waitFor(() => expect(opened).toHaveBeenCalledTimes(2));
    adapter.environmentChanged!();
    answer();
    await before;
    expect(await models()).toContain('new');
  });

  it('antigravity gives a list of models asked over the change from the new environment', async () => {
    let answer!: () => void;
    const config = { configOptions: [{ id: 'model', type: 'select', currentValue: 'new', options: [{ value: 'new', name: 'new' }] }] };
    const opened = vi.fn((): unknown => config).mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve({ configOptions: [] }))));
    const { adapter } = provider('antigravity', { old: '1.5.30', new: '1.5.31' }, opened);
    const asked = adapter.driver!.models();
    await vi.waitFor(() => expect(opened).toHaveBeenCalled());
    void adapter.environmentChanged!();
    answer();
    expect((await asked).map((m) => m.value)).toContain('new');
  });

  it('antigravity keeps nothing its old process still answered', async () => {
    const opened = vi.fn(() => ({}));
    const processes: Array<() => void> = [];
    const { adapter, told } = provider('antigravity', { old: '1.5.30', new: '1.5.31' }, opened);
    told.mockImplementation(() => new Promise<void>((resolve) => processes.push(resolve)));
    const gone = adapter.environmentChanged!();
    await adapter.driver!.status();
    await adapter.driver!.status();
    expect(opened).toHaveBeenCalledTimes(1);
    for (const stopped of processes) stopped();
    await gone;
    await adapter.driver!.status();
    expect(opened).toHaveBeenCalledTimes(2);
  });

  it.each([['codex', '0.167.0'], ['vibe', '3.2.0']] as const)('%s says when its old process is gone', async (id, version) => {
    const { adapter, stop } = provider(id, { old: version, new: version });
    await adapter.driver!.status();
    const gone = vi.fn();
    void adapter.environmentChanged!()!.then(gone);
    await sleep(10);
    expect(gone).not.toHaveBeenCalled();
    stop();
    await vi.waitFor(() => expect(gone).toHaveBeenCalled());
  });

  it('refuses a start when the CLI found now is too old, also when a status from before is answered later', async () => {
    let answer!: () => void;
    const signedOut = { account: null, requiresOpenaiAuth: false };
    const account = vi.fn(() => signedOut).mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve(signedOut))) as never);
    const { adapter, move } = provider('codex', { old: '0.167.0', new: '0.150.0' }, undefined, account);
    const before = adapter.driver!.status();
    await vi.waitFor(() => expect(account).toHaveBeenCalled());
    move();
    adapter.environmentChanged!();
    answer();
    expect((await before).version).toBe('0.167.0');
    await expect(adapter.driver!.start({ cwd: '/w', model: null, effort: null, permissionMode: 'default' }, {} as DriverEvents)).rejects.toThrow('You have 0.150.0');
  });

  it('refuses a start when the CLI found now is too old', async () => {
    const { adapter, move } = provider('codex', { old: '0.167.0', new: '0.150.0' });
    await adapter.driver!.status();
    move();
    adapter.environmentChanged!();
    await expect(adapter.driver!.start({ cwd: '/w', model: null, effort: null, permissionMode: 'default' }, {} as DriverEvents)).rejects.toThrow('You have 0.150.0');
  });
});
