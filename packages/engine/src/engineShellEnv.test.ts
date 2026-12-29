import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MessageChannel, type MessagePort } from 'node:worker_threads';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createRpcClient, messagePortTransport, type Contract, type DomLikePort } from '@seshboard/protocol';
import { createEngine, type EngineOptions } from './engine.ts';
import type { SdkRuntime } from './host/hostManager.ts';
import type { ShellEnv } from './system/shellEnv.ts';

const asDomPort = (port: MessagePort) => port as unknown as DomLikePort;
const failed: ShellEnv = { shell: '/bin/zsh', env: { PATH: '' }, resolved: false, durationMs: 5000 };

function start(shellEnv: () => Promise<ShellEnv>, dataDir: string, more: Partial<EngineOptions> = {}) {
  const engine = createEngine({
    dataDir,
    claudeConfigDir: join(dataDir, 'claude'),
    shellEnv,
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

// A `claude` that is a script: Windows has no such thing, and always reads its environment at once.
it.skipIf(process.platform === 'win32')('finds claude on the PATH of a shell that only answered a retry, also with update checks off', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'seshboard-engine-shell-'));
  const bin = join(dataDir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "9.9.9 (Claude Code)"\n', { mode: 0o755 });
  const answers = [failed];
  const { client } = start(async () => answers.shift() ?? { ...failed, env: { PATH: bin }, resolved: true }, dataDir);
  expect((await client.call('system.info', {})).shell.resolved).toBe(false);
  await vi.waitFor(async () => expect(await client.call('system.info', {})).toMatchObject({ shell: { resolved: true }, claude: { path: join(bin, 'claude'), version: '9.9.9' } }), { timeout: 20_000, interval: 100 });
}, 30_000);

it('drops what started before the shell answered a retry: the pre-warmed process and a CLI that was not found', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'seshboard-engine-shell-'));
  let answer: ShellEnv = failed;
  const warmClosed = vi.fn();
  const startup = vi.fn(async () => ({ query: () => { throw new Error('no session starts here'); }, close: warmClosed }));
  const copilot = { binary: async () => (answer.resolved ? { path: '/fresh/bin/copilot', version: '1.0.90' } : null) };
  const { client } = start(async () => answer, dataDir, { copilot, sdk: async () => ({ startup }) as unknown as SdkRuntime });
  await client.call('profiles.add', { name: 'Copilot', color: 'purple', configDir: join(dataDir, 'copilot'), provider: 'copilot' });
  await client.call('session.prewarm', { cwd: dataDir });
  await vi.waitFor(() => expect(startup).toHaveBeenCalledTimes(1), { timeout: 20_000 });
  expect(warmClosed).not.toHaveBeenCalled();
  answer = { ...failed, env: { PATH: '' }, resolved: true };
  // A later retry than the first when this machine is slow.
  await vi.waitFor(() => expect(warmClosed).toHaveBeenCalledTimes(1), { timeout: 40_000 });
  await vi.waitFor(async () => expect((await client.call('providerUpdate.list', {})).updates).toMatchObject([{ provider: 'copilot', installedVersion: '1.0.90' }]), { timeout: 20_000 });
}, 90_000);

it('asks the shell nothing more once the engine closed', async () => {
  const shellEnv = vi.fn(async () => failed);
  const { client, close } = start(shellEnv, mkdtempSync(join(tmpdir(), 'seshboard-engine-shell-')));
  await client.call('system.info', {});
  close();
  // The first retry comes after a second.
  await new Promise((resolve) => setTimeout(resolve, 1_300));
  expect(shellEnv).toHaveBeenCalledTimes(1);
});
