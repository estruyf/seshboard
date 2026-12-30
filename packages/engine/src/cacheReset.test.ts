import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MessageChannel, type MessagePort } from 'node:worker_threads';
import { expect, it, onTestFinished } from 'vitest';
import { CACHE_RESET_KEY, createRpcClient, messagePortTransport, type Contract, type DomLikePort } from '@seshboard/protocol';
import { createEngine } from './engine.ts';

function breakTable(path: string, table: string) {
  const db = new DatabaseSync(path);
  const { rootpage } = db.prepare('SELECT rootpage FROM sqlite_master WHERE name = ?').get(table) as { rootpage: number };
  db.close();
  const file = readFileSync(path);
  file.fill(0x5a, (rootpage - 1) * 4096, rootpage * 4096);
  writeFileSync(path, file);
}

const asDomPort = (port: MessagePort) => port as unknown as DomLikePort;

function start(dataDir: string) {
  const logs: string[] = [];
  const engine = createEngine({
    dataDir,
    claudeConfigDir: join(dataDir, 'claude'),
    shellEnv: async () => ({ shell: '/bin/zsh', env: { PATH: '' }, resolved: true, durationMs: 0 }),
    claudeBinary: '/nonexistent/claude',
    claudeUpdates: { automatic: false },
    copilot: { binary: async () => null },
    codex: { binary: async () => null },
    vibe: { binary: async () => null },
    onLog: (entry) => logs.push(entry.message),
  });
  const { port1, port2 } = new MessageChannel();
  const detach = engine.attach(messagePortTransport(asDomPort(port1)));
  const client = createRpcClient<Contract>(messagePortTransport(asDomPort(port2)));
  const close = () => {
    client.dispose();
    detach();
    engine.close();
    port1.close();
    port2.close();
  };
  return { client, close, logs };
}

it('makes a new cache on the second start when the engine can’t start on a damaged one', async () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'seshboard-cache-reset-')));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const first = start(dir);
  await first.client.call('projects.add', { path: dir });
  first.close();
  breakTable(join(dir, 'cache.sqlite'), 'sessions');
  // Main starts the engine again after this.
  expect(() => start(dir)).toThrow(/malformed/);
  const second = start(dir);
  expect((await second.client.call('projects.list', {})).projects.filter((p) => p.added).map((p) => p.root)).toEqual([dir]);
  expect((await second.client.call('appState.get', { key: CACHE_RESET_KEY })).value).toMatchObject({ kept: true, lost: [], off: [] });
  expect(existsSync(join(dir, 'cache.sqlite.damaged'))).toBe(false);
  second.close();
});

it('starts from a cache with a damaged table, with your projects, and keeps the notice until you dismiss it', async () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'seshboard-cache-reset-')));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const first = start(dir);
  await first.client.call('projects.add', { path: dir });
  first.close();
  breakTable(join(dir, 'cache.sqlite'), 'session_flags');

  const second = start(dir);
  expect((await second.client.call('projects.list', {})).projects.filter((p) => p.added).map((p) => p.root)).toEqual([dir]);
  expect(second.logs.some((line) => line.includes('.broken-') && line.includes('pins and session details'))).toBe(true);
  expect((await second.client.call('appState.get', { key: CACHE_RESET_KEY })).value).toMatchObject({ kept: true, lost: ['pins and session details'] });
  await second.client.call('appState.set', { key: CACHE_RESET_KEY, value: null });
  second.close();

  const third = start(dir);
  expect((await third.client.call('appState.get', { key: CACHE_RESET_KEY })).value).toBeNull();
  third.close();
});
