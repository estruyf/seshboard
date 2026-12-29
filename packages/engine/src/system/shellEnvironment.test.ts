import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveShellEnv, type ShellEnv } from './shellEnv.ts';
import { ShellEnvironment } from './shellEnvironment.ts';
import { appStateFake } from './testing.ts';

const failed: ShellEnv = { shell: '/bin/zsh', env: { PATH: '/usr/bin', HOME: '/home/me' }, resolved: false, durationMs: 5000 };
const read: ShellEnv = { shell: '/bin/zsh', env: { PATH: '/fresh/bin', TOKEN: 'x' }, resolved: true, durationMs: 400 };

/** The PATH from last time first, then the app's own folders. */
const standIn = ['/cached/bin', '/usr/bin'].join(delimiter);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('ShellEnvironment', () => {
  it('uses the cached PATH for lookups while the shell is still loading, and refreshes the cache', async () => {
    const store = appStateFake({ 'shell.path': '/cached/bin' });
    let finish!: () => void;
    const onReplaced = vi.fn();
    const env = new ShellEnvironment(store, () => new Promise((resolve) => (finish = () => resolve({ shell: '/bin/zsh', env: { PATH: '/fresh/bin', SECRET: 'x' }, resolved: true, durationMs: 400 }))), { onReplaced });
    expect((await env.forLookup()).PATH).toBe('/cached/bin');
    expect(await env.describe()).toMatchObject({ cached: true });
    finish();
    await env.ready;
    expect((await env.forLookup()).PATH).toBe('/fresh/bin');
    // Nothing was made with a stand-in.
    expect(onReplaced).not.toHaveBeenCalled();
    // Only PATH is persisted, never the rest of the environment.
    expect(store.dump()).toEqual({ 'shell.path': '/fresh/bin' });
  });

  it('uses the PATH from last time when the shell does not answer, and the real environment once a retry reads it', async () => {
    vi.useFakeTimers();
    const store = appStateFake({ 'shell.path': '/cached/bin' });
    const answers = [failed, failed, read];
    const resolve = vi.fn(async (_timeoutMs?: number) => answers.shift()!);
    const onReplaced = vi.fn();
    const env = new ShellEnvironment(store, resolve, { retryDelaysMs: [10, 20, 30], onReplaced });
    expect((await env.ready).env).toEqual({ PATH: standIn, HOME: '/home/me' });
    expect(await env.describe()).toMatchObject({ resolved: false, cached: true });
    await vi.advanceTimersByTimeAsync(10);
    expect((await env.ready).env.PATH).toBe(standIn);
    expect(onReplaced).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20);
    expect(onReplaced).toHaveBeenCalledTimes(1);
    expect((await env.ready).env).toEqual(read.env);
    expect(await env.forLookup()).toEqual(read.env);
    expect(await env.describe()).toMatchObject({ resolved: true, cached: false });
    expect(store.dump()).toEqual({ 'shell.path': '/fresh/bin' });
    // Read now, so it stops trying.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(resolve).toHaveBeenCalledTimes(3);
  });

  it('gives up after three retries, each with more time than the first read, and says so', async () => {
    vi.useFakeTimers();
    const limits: (number | undefined)[] = [];
    const lines: string[] = [];
    const env = new ShellEnvironment(appStateFake(), async (timeoutMs) => (limits.push(timeoutMs), failed), { log: (_level, message) => lines.push(message) });
    await env.ready;
    await vi.advanceTimersByTimeAsync(999);
    expect(limits).toEqual([undefined]);
    await vi.advanceTimersByTimeAsync(1);
    expect(limits).toEqual([undefined, 30_000]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(limits).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(limits).toEqual([undefined, 30_000, 30_000, 30_000]);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(limits).toHaveLength(4);
    expect(lines).toEqual([expect.stringContaining('did not answer'), expect.stringContaining('never answered')]);
  });

  it('adds only the folders the PATH from last time lacks', async () => {
    const store = appStateFake({ 'shell.path': ['/cached/bin', '/usr/bin'].join(delimiter) });
    const own = { ...failed, env: { PATH: ['/usr/bin', '', '/new/bin'].join(delimiter) } };
    const env = new ShellEnvironment(store, async () => own, { retryDelaysMs: [] });
    expect((await env.ready).env.PATH).toBe(['/cached/bin', '/usr/bin', '/new/bin'].join(delimiter));
  });

  it('takes the new environment also when its PATH could not be saved', async () => {
    vi.useFakeTimers();
    const store = { ...appStateFake(), set: () => { throw new Error('disk full'); } };
    const answers = [failed, read];
    const lines: string[] = [];
    const env = new ShellEnvironment(store, async () => answers.shift()!, { retryDelaysMs: [10], log: (_level, message) => lines.push(message) });
    await env.ready;
    await vi.advanceTimersByTimeAsync(10);
    expect((await env.ready).env).toEqual(read.env);
    expect(lines).toContainEqual(expect.stringContaining('disk full'));
  });

  it.each([{ first: read }, { first: failed }])('saves and retries nothing when closed before the first answer (resolved: $first.resolved)', async ({ first }) => {
    vi.useFakeTimers();
    const store = appStateFake();
    let finish!: (env: ShellEnv) => void;
    const resolve = vi.fn(() => new Promise<ShellEnv>((done) => (finish = done)));
    const env = new ShellEnvironment(store, resolve, { retryDelaysMs: [10] });
    env.close();
    finish(first);
    await env.ready;
    await vi.advanceTimersByTimeAsync(100);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(store.dump()).toEqual({});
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
    expect(await env.describe()).toMatchObject({ resolved: false, cached: false });
    expect(store.dump()).toEqual({});
  });

  it('reads nothing more when closed while a retry waits', async () => {
    vi.useFakeTimers();
    const resolve = vi.fn(async () => failed);
    const env = new ShellEnvironment(appStateFake(), resolve, { retryDelaysMs: [10] });
    await env.ready;
    env.close();
    await vi.advanceTimersByTimeAsync(100);
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it('stops trying once closed, also when a retry is still running', async () => {
    vi.useFakeTimers();
    const store = appStateFake();
    let finish!: (env: ShellEnv) => void;
    const resolve = vi.fn((): Promise<ShellEnv> => (resolve.mock.calls.length === 1 ? Promise.resolve(failed) : new Promise((done) => (finish = done))));
    const onReplaced = vi.fn();
    const env = new ShellEnvironment(store, resolve, { retryDelaysMs: [10, 10], onReplaced });
    await env.ready;
    await vi.advanceTimersByTimeAsync(10);
    env.close();
    finish(read);
    await vi.advanceTimersByTimeAsync(100);
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(onReplaced).not.toHaveBeenCalled();
    expect(store.dump()).toEqual({});
  });
});

describe.skipIf(process.platform === 'win32')('resolveShellEnv', () => {
  it("runs the given environment's shell with that environment, not with the live one", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seshboard-shell-'));
    try {
      const shell = join(dir, 'shell');
      writeFileSync(shell, '#!/bin/sh\nexec /bin/sh -c "$2"\n', { mode: 0o755 });
      vi.stubEnv('SHELL', '/usr/bin/false');
      vi.stubEnv('CLAUDE_CONFIG_DIR', '/home/me/.claude-work');
      const env = await resolveShellEnv(4_000, { SHELL: shell, PATH: '/usr/bin:/bin', CLAUDE_CONFIG_DIR: '/home/me/.claude' });
      expect(env).toMatchObject({ resolved: true, shell, env: { CLAUDE_CONFIG_DIR: '/home/me/.claude' } });
      vi.stubEnv('SHELL', shell);
      const refused = await resolveShellEnv(4_000, { SHELL: '/usr/bin/false', CLAUDE_CONFIG_DIR: '/home/me/.claude' });
      expect(refused).toMatchObject({ resolved: false, env: { CLAUDE_CONFIG_DIR: '/home/me/.claude' } });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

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
