import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MessageChannel, type MessagePort } from 'node:worker_threads';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createRpcClient, messagePortTransport, type Contract, type DomLikePort } from '@seshboard/protocol';
import { createEngine, type EngineOptions } from './engine.ts';
import type { SdkRuntime } from './host/hostManager.ts';
import { fakeAppServer } from './providers/codex/codexFakes.ts';
import type { ShellEnv } from './system/shellEnv.ts';

const asDomPort = (port: MessagePort) => port as unknown as DomLikePort;
const failed: ShellEnv = { shell: '/bin/zsh', env: { PATH: '' }, resolved: false, durationMs: 5000 };

function start(shellEnv: () => Promise<ShellEnv>, dataDir: string, more: Partial<EngineOptions> = {}) {
  const engine = createEngine({
    dataDir,
    claudeConfigDir: join(dataDir, 'claude'),
    shellEnv,
    // Never the machine's own, which could take longer than the first retry.
    claudeBinary: '/nonexistent/claude',
    claudeUpdates: { automatic: false },
    copilot: { binary: async () => null },
    codex: { binary: async () => null },
    vibe: { binary: async () => null },
    ...more,
  });
  const { port1, port2 } = new MessageChannel();
  const detach = engine.attach(messagePortTransport(asDomPort(port1)));
  const client = createRpcClient<Contract>(messagePortTransport(asDomPort(port2)));
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    client.dispose();
    detach();
    engine.close();
    port1.close();
    port2.close();
  };
  onTestFinished(() => {
    close();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  return { client, close };
}

/** A folder with a `claude` that says it is `version`. */
function claudeIn(dir: string, version: string): string {
  mkdirSync(dir);
  writeFileSync(join(dir, 'claude'), `#!/bin/sh\necho "${version} (Claude Code)"\n`, { mode: 0o755 });
  return dir;
}

// A `claude` that is a script: Windows has no such thing, and always reads its environment at once.
describe.skipIf(process.platform === 'win32')('claude after a retry read the shell', () => {
  it('is the one on its PATH, for sessions and in the update check, also with checks off', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'seshboard-engine-shell-'));
    const oldBin = claudeIn(join(dataDir, 'old'), '1.1.1');
    const newBin = claudeIn(join(dataDir, 'new'), '9.9.9');
    const answers = [{ ...failed, env: { PATH: oldBin } }];
    const { client } = start(async () => answers.shift() ?? { ...failed, env: { PATH: newBin }, resolved: true }, dataDir, { claudeBinary: undefined });
    await vi.waitFor(async () => {
      expect(await client.call('system.info', {})).toMatchObject({ shell: { resolved: true }, claude: { path: join(newBin, 'claude'), version: '9.9.9' } });
      expect(await client.call('claudeUpdate.get', {})).toMatchObject({ installedVersion: '9.9.9' });
    }, { timeout: 40_000, interval: 100 });
  }, 60_000);

  it('is the one on its PATH for sessions while an update check still runs', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'seshboard-engine-shell-'));
    const oldBin = claudeIn(join(dataDir, 'old'), '1.1.1');
    const newBin = claudeIn(join(dataDir, 'new'), '9.9.9');
    // A registry that never answers keeps the check running.
    const registry = createServer(() => {});
    await new Promise<void>((resolve) => registry.listen(0, '127.0.0.1', resolve));
    onTestFinished(() => (registry.closeAllConnections(), void registry.close()));
    const asked = once(registry, 'request');
    let reads = 0;
    // The retry answers once the check waits for the registry.
    const shellEnv = async () => (reads++ === 0 ? { ...failed, env: { PATH: oldBin } } : (await asked, { ...failed, env: { PATH: newBin }, resolved: true }));
    const { client } = start(shellEnv, dataDir, { claudeBinary: undefined, claudeUpdates: { automatic: false, registryUrl: `http://127.0.0.1:${(registry.address() as AddressInfo).port}/` } });
    void client.call('claudeUpdate.check', {}).catch(() => {});
    await asked;
    // Before the registry's own time limit (15 s) ends the check.
    await vi.waitFor(async () => expect((await client.call('system.info', {})).claude?.version).toBe('9.9.9'), { timeout: 12_000, interval: 50 });
  }, 60_000);
});

it('drops what started before the shell answered a retry: the pre-warmed process and a CLI that was not found', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'seshboard-engine-shell-'));
  // Detecting looks in the home folder: not in the machine's own.
  vi.stubEnv('HOME', dataDir);
  vi.stubEnv('USERPROFILE', dataDir);
  onTestFinished(() => void vi.unstubAllEnvs());
  let answered = false;
  let answer!: () => void;
  const gate = new Promise<void>((resolve) => (answer = () => ((answered = true), resolve())));
  let reads = 0;
  // The retry waits until everything was made with the stand-in.
  const shellEnv = async () => (reads++ === 0 ? failed : (await gate, { ...failed, resolved: true }));
  const warmClosed = vi.fn();
  const startup = vi.fn(async () => ({ query: () => { throw new Error('no session starts here'); }, close: warmClosed }));
  const copilot = { binary: async () => (answered ? { path: '/fresh/bin/copilot', version: '1.0.90' } : null), createClient: async () => { throw new Error('no runtime here'); } };
  const copilotFound = async () => (await client.call('providers.detect', {})).providers.find((p) => p.id === 'copilot')?.installed;
  const { client } = start(shellEnv, dataDir, { copilot, antigravity: { binary: async () => null }, sdk: async () => ({ startup }) as unknown as SdkRuntime });
  await client.call('profiles.add', { name: 'Copilot', color: 'purple', configDir: join(dataDir, 'copilot'), provider: 'copilot' });
  await client.call('session.prewarm', { cwd: dataDir });
  await vi.waitFor(() => expect(startup).toHaveBeenCalledTimes(1), { timeout: 20_000 });
  expect(warmClosed).not.toHaveBeenCalled();
  expect(await copilotFound()).toBe(false);
  answer();
  await vi.waitFor(() => expect(warmClosed).toHaveBeenCalledTimes(1), { timeout: 40_000 });
  await vi.waitFor(async () => expect((await client.call('providerUpdate.list', {})).updates).toMatchObject([{ provider: 'copilot', installedVersion: '1.0.90' }]), { timeout: 20_000 });
  expect(await copilotFound()).toBe(true);
}, 120_000);

it('goes over to the CLIs of the environment a retry read, and tells windows to ask again', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'seshboard-engine-shell-'));
  vi.stubEnv('HOME', dataDir);
  vi.stubEnv('USERPROFILE', dataDir);
  onTestFinished(() => void vi.unstubAllEnvs());
  let answered = false;
  let answer!: () => void;
  const gate = new Promise<void>((resolve) => (answer = () => ((answered = true), resolve())));
  let reads = 0;
  const shellEnv = async () => (reads++ === 0 ? failed : (await gate, { ...failed, env: { ...failed.env, FROM_SHELL: 'yes' }, resolved: true }));
  /** Until its old process is gone, Codex can answer from the old environment. */
  let oldStops!: () => void;
  const oldGone = new Promise<void>((resolve) => (oldStops = resolve));
  /** What a Codex process started now gets. */
  let codexEnv!: () => Promise<Record<string, string | undefined>>;
  const codex = {
    binary: async () => ({ path: answered ? '/new/codex' : '/old/codex', version: '0.167.0' }),
    createAppServer: (o: { env: typeof codexEnv }) => ((codexEnv = o.env), Object.assign(fakeAppServer({ 'account/read': () => ({ account: null, requiresOpenaiAuth: false }) }), { environmentChanged: () => oldGone })),
  };
  // A look in the old environment that ends only after the change, with nothing found.
  let changed!: () => void;
  const change = new Promise<void>((resolve) => (changed = resolve));
  const looking = vi.fn();
  const copilot = { binary: async () => (answered ? { path: '/new/copilot', version: '1.0.90' } : (looking(), await change, null)), createClient: async () => { throw new Error('no runtime here'); } };
  const { client } = start(shellEnv, dataDir, { codex, copilot, antigravity: { binary: async () => null } });
  const told = vi.fn(() => changed());
  client.on('providers.changed', told);
  const { id: profileId } = await client.call('profiles.add', { name: 'Codex', color: 'purple', configDir: join(dataDir, 'codex'), provider: 'codex' });
  expect((await client.call('providers.status', { profileId })).binary).toBe('/old/codex');
  expect(await codexEnv()).not.toHaveProperty('FROM_SHELL');
  const asked = client.call('providers.detect', {});
  await vi.waitFor(() => expect(looking).toHaveBeenCalled(), { timeout: 20_000 });
  answer();
  await change;
  expect((await client.call('providers.status', { profileId })).binary).toBe('/new/codex');
  expect(await codexEnv()).toHaveProperty('FROM_SHELL', 'yes');
  expect(told).toHaveBeenCalledTimes(1);
  oldStops();
  await vi.waitFor(() => expect(told).toHaveBeenCalledTimes(2));
  expect((await asked).providers.find((p) => p.id === 'copilot')?.installed).toBe(true);
}, 120_000);

it('asks the shell nothing more once the engine closed', async () => {
  const shellEnv = vi.fn(async () => failed);
  const { close } = start(shellEnv, mkdtempSync(join(tmpdir(), 'seshboard-engine-shell-')));
  // The first read failed by now, so a retry waits.
  await new Promise((resolve) => setImmediate(resolve));
  close();
  // The first retry comes after a second.
  await new Promise((resolve) => setTimeout(resolve, 1_300));
  expect(shellEnv).toHaveBeenCalledTimes(1);
});
