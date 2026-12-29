import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveShellEnv, type ShellEnv } from './shellEnv.ts';
import { ShellEnvironment } from './shellEnvironment.ts';
import { appStateFake } from './testing.ts';

const failed: ShellEnv = { shell: '/bin/zsh', env: { PATH: '/usr/bin', HOME: '/home/me' }, resolved: false, durationMs: 5000 };
const read: ShellEnv = { shell: '/bin/zsh', env: { PATH: '/fresh/bin', TOKEN: 'x' }, resolved: true, durationMs: 400 };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('ShellEnvironment', () => {
  it('uses the cached PATH for lookups while the shell is still loading, and refreshes the cache', async () => {
    const store = appStateFake({ 'shell.path': '/cached/bin' });
    let finish!: () => void;
    const env = new ShellEnvironment(store, () => new Promise((resolve) => (finish = () => resolve({ shell: '/bin/zsh', env: { PATH: '/fresh/bin', SECRET: 'x' }, resolved: true, durationMs: 400 }))));
    expect((await env.forLookup()).PATH).toBe('/cached/bin');
    expect(await env.describe()).toMatchObject({ cached: true });
    finish();
    await env.ready;
    expect((await env.forLookup()).PATH).toBe('/fresh/bin');
    // Only PATH is persisted, never the rest of the environment.
    expect(store.dump()).toEqual({ 'shell.path': '/fresh/bin' });
  });

  it('uses the PATH from last time when the shell does not answer, and the real environment once a retry reads it', async () => {
    vi.useFakeTimers();
    const store = appStateFake({ 'shell.path': '/cached/bin' });
    const answers = [failed, failed, read];
    const resolve = vi.fn(async (_timeoutMs?: number) => answers.shift()!);
    const env = new ShellEnvironment(store, resolve, { retryDelaysMs: [10, 20, 30] });
    expect((await env.ready).env).toEqual({ PATH: '/cached/bin', HOME: '/home/me' });
    expect(await env.describe()).toMatchObject({ resolved: false });
    await vi.advanceTimersByTimeAsync(10);
    expect((await env.ready).env.PATH).toBe('/cached/bin');
    await vi.advanceTimersByTimeAsync(20);
    expect((await env.ready).env).toEqual(read.env);
    expect(await env.forLookup()).toEqual(read.env);
    expect(await env.describe()).toMatchObject({ resolved: true });
    expect(store.dump()).toEqual({ 'shell.path': '/fresh/bin' });
    // Read now, so it stops trying.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(resolve).toHaveBeenCalledTimes(3);
  });

  it('gives a retry the environment from startup, not a profile folder set since', async () => {
    vi.useFakeTimers();
    vi.stubEnv('CLAUDE_CONFIG_DIR', '/home/me/.claude');
    const bases: (Record<string, string> | undefined)[] = [];
    const env = new ShellEnvironment(appStateFake(), async (_timeoutMs, base) => (bases.push(base), failed), { retryDelaysMs: [10] });
    await env.ready;
    vi.stubEnv('CLAUDE_CONFIG_DIR', '/home/me/.claude-work');
    await vi.advanceTimersByTimeAsync(10);
    expect(bases.map((base) => base?.CLAUDE_CONFIG_DIR)).toEqual(['/home/me/.claude', '/home/me/.claude']);
  });

  it('keeps the app\'s own PATH when there is none from last time, and never saves it', async () => {
    const store = appStateFake();
    const env = new ShellEnvironment(store, async () => failed, { retryDelaysMs: [] });
    expect((await env.ready).env.PATH).toBe('/usr/bin');
    expect(store.dump()).toEqual({});
  });

  it('stops trying once closed, also when a retry is still running', async () => {
    vi.useFakeTimers();
    const store = appStateFake();
    let finish!: (env: ShellEnv) => void;
    const resolve = vi.fn((): Promise<ShellEnv> => (resolve.mock.calls.length === 1 ? Promise.resolve(failed) : new Promise((done) => (finish = done))));
    const env = new ShellEnvironment(store, resolve, { retryDelaysMs: [10, 10] });
    await env.ready;
    await vi.advanceTimersByTimeAsync(10);
    env.close();
    finish(read);
    await vi.advanceTimersByTimeAsync(100);
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(store.dump()).toEqual({});
  });
});

describe.skipIf(process.platform === 'win32')('resolveShellEnv', () => {
  it('gives up at the time limit on a shell that ignores SIGTERM, as an interactive zsh does', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seshboard-shell-'));
    try {
      const shell = join(dir, 'slow-shell');
      writeFileSync(shell, "#!/bin/sh\ntrap '' TERM\nn=0\nwhile [ $n -lt 80 ]; do sleep 0.1; n=$((n+1)); done\n", { mode: 0o755 });
      vi.stubEnv('SHELL', shell);
      const env = await resolveShellEnv(300);
      expect(env.resolved).toBe(false);
      expect(env.durationMs).toBeLessThan(4_000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
