import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, parse, resolve, sep } from 'node:path';
import { MessageChannel, type MessagePort } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { openCacheDatabase } from './db/database.ts';
import { once } from 'node:events';
import { connect as connectSocket, createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type AgentPageInput, CACHE_RESET_KEY, type RemoteStatus, createRpcClient, generateKeyPair, mergeFacts, messagePortTransport, ProfileDefaults, ProjectDefaults, type BrowserToolResult, type WorktreeFacts, type Contract, type DomLikePort, type ComputerMethod, type LogEntry, type PermissionDecision, type PermissionRequest, type AskEvent, type TranscriptUpdate, type RpcClient, type TerminalInfo } from '@seshboard/protocol';
import type { SessionSource } from './claude/sessionSource.ts';
import { createEngine, type EngineOptions, type TrashScope } from './engine.ts';
import { fakeAppServer, thread } from './providers/codex/codexFakes.ts';
import { fakeVibeServer, session as vibeSession } from './providers/vibe/vibeFakes.ts';
import type { CopilotSdkClient, CopilotSdkSession, CopilotSessionOptions } from './providers/copilot/copilotDriver.ts';
import type { CopilotEvent } from './providers/copilot/copilotEvents.ts';
import type { SdkRuntime } from './host/hostManager.ts';
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { git } from './git/gitChanges.ts';
import { userShell } from './system/shell.ts';
import { scopeOf } from './usage/usageScanner.ts';
import { shellName } from './terminals/outputMessage.ts';
import { remoteCompanions } from './remote/remoteView.ts';

const SESSION_ID = '33333333-3333-4333-8333-333333333333';
/** The shell the engine's terminals run for the environment the tests give it: zsh here, PowerShell on Windows. */
const shell = userShell({ PATH: '', SHELL: '/bin/zsh' });
// Session folders in this platform's form, as the engine only takes absolute local paths.
const PARSER = resolve('/work/parser');
const OTHER = resolve('/work/other');
const BLOG = resolve('/work/blog');
const fakeSource: SessionSource = {
  list: async () => [{ sessionId: SESSION_ID, summary: 'Refactor parser', lastModified: 42, cwd: PARSER }],
  info: async () => undefined,
  messages: async () => [
    { type: 'user', uuid: 'u1', parent_tool_use_id: null, message: { content: 'Refactor the parser' } },
    { type: 'assistant', uuid: 'a1', parent_tool_use_id: null, message: { model: 'm', content: [{ type: 'text', text: 'Done.' }] } },
  ],
};

/** A Claude Code stand-in that only records how sessions were started; they never answer. */
function fakeSdk(created: Array<{ cwd?: string; model?: string; permissionMode?: string; worktree?: string | null; fallbackModel?: string; planModeInstructions?: string }>): SdkRuntime {
  const quiet = () => ({
    async *[Symbol.asyncIterator]() {
      await new Promise(() => {});
    },
    interrupt: async () => {},
    close: () => {},
    setPermissionMode: async () => {},
    setModel: async () => {},
    supportedCommands: async () => [],
    supportedModels: async () => [],
  });
  /** A question about a session: one streamed answer from the fork, with its tokens. */
  const answer = (prompt: AsyncIterable<SDKUserMessage>) => ({
    async *[Symbol.asyncIterator]() {
      for await (const message of prompt) {
        const text = (message.message.content as Array<{ text?: string }>)[0]?.text ?? '';
        const reply = `It was --cleanStart (${text.split('\n').at(-1)})`;
        yield { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: reply } } };
        yield { type: 'assistant', parent_tool_use_id: null, message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 2, output_tokens: 9, cache_read_input_tokens: 800, cache_creation_input_tokens: 0 }, content: [{ type: 'text', text: reply }] } };
        yield { type: 'result', subtype: 'success', is_error: false, result: reply };
      }
    },
    close: () => {},
  });
  /** One question without a session (Fit with AI): a fit that renames the project in the prompt. */
  const once = (system: unknown) => ({
    async *[Symbol.asyncIterator]() {
      const reply = typeof system === 'string' && system.includes('You adapt a trigger') ? JSON.stringify({ prompt: 'Fix {{event.title}} in api.' }) : '';
      yield { type: 'assistant', parent_tool_use_id: null, message: { id: 'once-1', model: 'claude-haiku-5', usage: { input_tokens: 700, output_tokens: 30, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, content: [{ type: 'text', text: reply }] } };
      yield { type: 'result', subtype: 'success', is_error: false, result: reply };
    },
    close: () => {},
  });
  return {
    query: ({ prompt, options }) => {
      created.push({ cwd: options.cwd, model: options.model, permissionMode: options.permissionMode, worktree: options.extraArgs?.worktree, ...(options.fallbackModel ? { fallbackModel: options.fallbackModel } : {}), ...(options.planModeInstructions ? { planModeInstructions: options.planModeInstructions } : {}) });
      if (options.maxTurns === 1 && Array.isArray(options.tools) && !options.tools.length) return once(options.systemPrompt) as never;
      return (options.forkSession && options.persistSession === false ? answer(prompt) : quiet()) as never;
    },
    startup: async ({ options }) => ({ query: () => (created.push({ cwd: options.cwd, model: options.model, permissionMode: options.permissionMode }), quiet()), close: () => {} }) as never,
  };
}

// Node's MessagePort is a DOM-style EventTarget at runtime; its typings just use a generic Event.
const asDomPort = (port: MessagePort) => port as unknown as DomLikePort;

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((fn) => fn()));
/** Removes a folder that two engines used. Windows can hold it a moment longer, also after they closed: not at once, and no reason to fail. */
const removeLater = (dir: string) => void rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});

function connect(extra: { worktreeFactsWaitMs?: number; fitModelsWaitMs?: number; trashed?: string[][]; trashScopes?: TrashScope[]; codex?: EngineOptions['codex']; vibe?: EngineOptions['vibe']; noTrash?: boolean; remote?: EngineOptions['remote']; source?: SessionSource | ((dataDir: string) => SessionSource); sdk?: SdkRuntime; path?: string; onKeepAwake?: (on: boolean) => void; copilot?: EngineOptions['copilot']; spawnPty?: EngineOptions['spawnPty']; browser?: EngineOptions['browser'] } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'seshboard-engine-'));
  // A real transcript file, so the index knows where the session lives.
  const projectDir = join(dataDir, 'claude', 'projects', '-work-parser');
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(join(projectDir, `${SESSION_ID}.jsonl`), '{"entrypoint":"cli"}\n');
  mkdirSync(join(projectDir, SESSION_ID, 'subagents'), { recursive: true });
  const engine = createEngine({
    ...(extra.noTrash ? {} : { trash: async (paths: string[], scope: TrashScope) => void (extra.trashed?.push(paths), extra.trashScopes?.push(scope)) }),
    dataDir,
    claudeConfigDir: join(dataDir, 'claude'),
    // No login shell and an empty PATH, so the test never depends on the machine (a test that runs git with it passes its own).
    shellEnv: Promise.resolve({ shell: '/bin/zsh', env: { PATH: extra.path ?? '' }, resolved: false, durationMs: 0 }),
    claudeBinary: '/nonexistent/claude',
    ...(extra.remote ? { remote: extra.remote } : {}),
    ...(extra.worktreeFactsWaitMs !== undefined ? { worktreeFactsWaitMs: extra.worktreeFactsWaitMs } : {}),
    ...(extra.fitModelsWaitMs !== undefined ? { fitModelsWaitMs: extra.fitModelsWaitMs } : {}),
    sessionSource: (typeof extra.source === 'function' ? extra.source(dataDir) : extra.source) ?? fakeSource,
    ...(extra.sdk ? { sdk: async () => extra.sdk! } : {}),
    ...(extra.onKeepAwake ? { onKeepAwake: extra.onKeepAwake } : {}),
    ...(extra.spawnPty ? { spawnPty: extra.spawnPty } : {}),
    ...(extra.browser ? { browser: extra.browser } : {}),
    // Never the machine's own `copilot`: without a fake, Copilot CLI isn't installed.
    copilot: extra.copilot ?? { binary: async () => null },
    // Never the machine's own `codex`, nor its `~/.codex`.
    codex: extra.codex ?? { binary: async () => null },
    // Never the machine's own `vibe`, nor its `~/.vibe`.
    vibe: extra.vibe ?? { binary: async () => null },
  });
  const { port1, port2 } = new MessageChannel();
  const detach = engine.attach(messagePortTransport(asDomPort(port1)));
  const client = createRpcClient<Contract>(messagePortTransport(asDomPort(port2)));
  cleanups.push(() => {
    client.dispose();
    detach();
    engine.close();
    port1.close();
    port2.close();
    // The engine may still be writing its last files after close; retry instead of failing on ENOTEMPTY.
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  return { engine, client, dataDir, projectDir };
}

/** Waits for a condition the engine reaches on its own (a session that starts after git has made its worktree). */
const until = async (check: () => Promise<boolean>, timeoutMs = 8_000) => {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

// A Windows runner can stall for half a minute (vitest.config).
const WAIT = 40_000;

/** Remote for an engine in a test. */
const testRemote = (): EngineOptions['remote'] => {
  const [identity, device] = [generateKeyPair().secretKey, generateKeyPair().secretKey];
  // A development remote app on this computer: no tunnel, straight to the port.
  return { appVersion: '1.0.0', appUrl: 'http://localhost:5199/remote/', identity: async () => identity, deviceKey: async () => device };
};

/** Turns Remote on in `host` and pairs `mine` with it. */
async function pairEngines(host: ReturnType<typeof connect>, mine: ReturnType<typeof connect>) {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as { port: number };
  await new Promise((done) => probe.close(done));
  await host.client.call('remote.configure', { enabled: true, port });
  await until(async () => (await host.client.call('remote.status', {})).address !== null, WAIT);
  host.client.on('remote.changed', ({ pairing }) => void (pairing?.request && host.client.call('remote.pair.decide', { requestId: pairing.request.id, allow: true }).catch(() => {})));
  await mine.client.call('computers.add', { link: (await host.client.call('remote.pair.start', {})).url });
  const computer = async () => (await mine.client.call('computers.status', {})).computers[0];
  await until(async () => (await computer())?.state === 'connected', WAIT);
  const { id } = (await computer())!;
  return { id, computer };
}

describe('engine over a MessagePort', () => {
  it('answers ping', async () => {
    const { client } = connect();
    const sentAt = Date.now();
    const pong = await client.call('system.ping', { sentAt });
    expect(pong.sentAt).toBe(sentAt);
    expect(pong.engineTime).toBeGreaterThanOrEqual(sentAt);
  });

  it('names the other computer on a session here that it added to its own, and on what sits under it', async () => {
    const FORK = '44444444-4444-4444-8444-444444444444';
    // Recent, so the host lists them for its paired computers.
    const at = Date.now();
    const source = (dataDir: string): SessionSource => {
      writeFileSync(join(dataDir, 'claude', 'projects', '-work-parser', `${FORK}.jsonl`), `${JSON.stringify({ entrypoint: 'cli', forkedFrom: { sessionId: SESSION_ID } })}\n`);
      return { ...fakeSource, list: async () => [SESSION_ID, FORK].map((sessionId) => ({ sessionId, summary: 'Refactor parser', lastModified: at, cwd: PARSER })) };
    };
    const host = connect({ remote: testRemote(), source });
    const mine = connect({ remote: testRemote() });
    // They ran in a terminal: All in the sidebar, so other computers get them too.
    await host.client.call('companion.focus', { sessionId: null, scope: 'all' });
    const nameHere = async () => (await host.client.call('sessions.list', {})).sessions.filter((s) => s.id === SESSION_ID || s.id === FORK).map((s) => s.assignedTo);
    await until(async () => (await nameHere()).length === 2, WAIT);
    const { id, computer } = await pairEngines(host, mine);
    const name = (await host.client.call('remote.status', {})).devices[0]!.name;
    /** What the host's open windows were told last, by session. */
    const told = new Map<string, string | null | undefined>();
    host.client.on('sessions.changed', ({ upserted }) => upserted.forEach((s) => told.set(s.id, s.assignedTo)));

    const rowsSay = (whose: string | null) => until(async () => told.get(SESSION_ID) === whose && told.get(FORK) === whose, WAIT);
    await mine.client.call('computers.setMine', { id, sessionId: SESSION_ID, mine: true });
    await rowsSay(name);
    expect(await nameHere()).toEqual([name, name]);
    // Unpaired it is nobody's, and paired again the rows say so by themselves.
    await host.client.call('remote.revoke', { deviceId: (await host.client.call('remote.status', {})).devices[0]!.id });
    await rowsSay(null);
    await mine.client.call('computers.add', { link: (await host.client.call('remote.pair.start', {})).url });
    await rowsSay(name);
    await until(async () => (await computer())?.state === 'connected', WAIT);
    await mine.client.call('computers.setMine', { id, sessionId: SESSION_ID, mine: false });
    await rowsSay(null);
    expect(await nameHere()).toEqual([null, null]);
  }, 120_000);

  it('shows the icons of the projects on another computer, also of one not added there while its sessions show', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'seshboard-icon-'));
    cleanups.push(() => removeLater(folder));
    writeFileSync(join(folder, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    const source = (archived: boolean) => ({ ...fakeSource, list: async () => [{ sessionId: SESSION_ID, summary: 'Refactor parser', lastModified: Date.now() - (archived ? 1 : 0), cwd: folder }] });
    const host = connect({ remote: testRemote(), source: () => source(false) });
    const mine = connect({ remote: testRemote() });
    await host.client.call('companion.focus', { sessionId: null, scope: 'all' });
    await until(async () => (await host.client.call('sessions.list', {})).sessions.length === 1, WAIT);
    let told = 0;
    mine.client.on('computers.iconsChanged', () => void told++);
    const { id } = await pairEngines(host, mine);
    const list = () => mine.client.call('computers.call', { computerId: id, method: 'sessions.list', params: {} });
    const ask = () => mine.client.call('computers.call', { computerId: id, method: 'projects.list', params: {} });
    const icons = async () => (await mine.client.call('computers.icons', {})).icons;
    const { sessions } = (await list()) as unknown as { sessions: Array<{ projectId: string }> };
    await until(async () => (await icons()).length === 1, WAIT);
    expect(await icons()).toEqual([{ computerId: id, projectId: sessions[0]!.projectId, icon: { kind: 'image', dataUrl: expect.stringMatching(/^data:image\/svg\+xml;base64,/) } }]);
    expect(told).toBe(1);
    // In Done there it still shows, under Done here.
    await host.client.call('sessions.setFlags', { sessionId: SESSION_ID, archived: true });
    await ask();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await icons()).toHaveLength(1);
    // Its folder is gone, or its sessions no longer show there: so is the icon.
    await host.client.call('companion.focus', { sessionId: null, scope: 'switchboard' });
    await ask();
    await until(async () => (await icons()).length === 0, WAIT);
  }, 120_000);

  it('never reverts what another computer did not see, also right after a look at the changes (#551)', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'seshboard-there-'));
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd: repo });
    git('init', '-q');
    writeFileSync(join(repo, 'a.txt'), 'one\n');
    git('add', '.');
    git('commit', '-qm', 'First');
    writeFileSync(join(repo, 'a.txt'), 'one\ntwo\n');
    const trashed: string[][] = [];
    const trashScopes: TrashScope[] = [];
    const host = connect({ trashed, trashScopes, remote: testRemote(), path: process.env.PATH, source: () => ({ ...fakeSource, list: async () => [{ sessionId: SESSION_ID, summary: 'Refactor parser', lastModified: Date.now(), cwd: repo }] }) });
    const mine = connect({ remote: testRemote() });
    // After both engines closed, which use it.
    cleanups.push(() => removeLater(repo));
    await host.client.call('companion.focus', { sessionId: null, scope: 'all' });
    await until(async () => (await host.client.call('sessions.list', {})).sessions.length === 1, WAIT);
    const { id } = await pairEngines(host, mine);
    await host.client.call('remote.setAccess', { deviceId: (await host.client.call('remote.status', {})).devices[0]!.id, access: 'full' });
    const call = (method: 'changes.get' | 'changes.stage' | 'changes.revert' | 'changes.commit', params: Record<string, unknown> = {}) => mine.client.call('computers.call', { computerId: id, method, params: { sessionId: SESSION_ID, ...params } as never });
    const { files } = (await call('changes.get')) as unknown as { files: Array<{ path: string; additions: number; deletions: number }> };
    expect(files).toMatchObject([{ path: 'a.txt', additions: 1, deletions: 0 }]);
    // An editor saves, within the second a list is kept.
    writeFileSync(join(repo, 'a.txt'), 'one\ntwo\nthree\n');
    const seen = files.map(({ path, additions, deletions }) => ({ path, additions, deletions }));
    await expect(call('changes.revert', { files: seen })).rejects.toMatchObject({ code: 'CHANGED' });
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('one\ntwo\nthree\n');
    await call('changes.revert', { files: [{ ...seen[0]!, additions: 2 }] });
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('one\n');

    // Lines taken out since count as much as lines added.
    writeFileSync(join(repo, 'a.txt'), '');
    await expect(call('changes.revert', { files: [{ path: 'a.txt', additions: 0, deletions: 0 }] })).rejects.toMatchObject({ code: 'CHANGED' });
    // A new file goes to the Trash there, never away.
    writeFileSync(join(repo, 'new.txt'), 'new\n');
    await call('changes.revert', { files: [{ path: 'new.txt', additions: 1, deletions: 0 }] });
    expect([trashed, trashScopes]).toEqual([[[join(realpathSync(repo), 'new.txt')]], [{ repoRoot: realpathSync(repo) }]]);
    // Commit takes only what is staged, when the window saw that.
    git('config', 'user.name', 'T');
    git('config', 'user.email', 't@example.com');
    await call('changes.stage', { paths: ['new.txt'], staged: true });
    await call('changes.commit', { message: 'Only new', staged: true });
    expect(String(git('show', '--name-only', '--format=%s')).trim().split(/\n+/)).toEqual(['Only new', 'new.txt']);
  }, 120_000);

  it('lists and searches a session’s folder for another computer, without what git ignores or what holds secrets (#551)', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'seshboard-there-'));
    cleanups.push(() => removeLater(repo));
    execFileSync('git', ['init', '-q'], { cwd: repo });
    writeFileSync(join(repo, '.gitignore'), 'made.txt\n');
    writeFileSync(join(repo, 'made.txt'), 'needle\n');
    writeFileSync(join(repo, '.env'), 'needle=made-up\n'.repeat(2_100));
    writeFileSync(join(repo, 'a.txt'), 'needle\n');
    const host = connect({ remote: testRemote(), source: () => ({ ...fakeSource, list: async () => [{ sessionId: SESSION_ID, summary: 'Refactor parser', lastModified: Date.now(), cwd: repo }] }) });
    const mine = connect({ remote: testRemote() });
    await host.client.call('companion.focus', { sessionId: null, scope: 'all' });
    await until(async () => (await host.client.call('sessions.list', {})).sessions.length === 1, WAIT);
    const { id } = await pairEngines(host, mine);
    await host.client.call('remote.setAccess', { deviceId: (await host.client.call('remote.status', {})).devices[0]!.id, access: 'full' });
    const call = (method: 'files.list' | 'files.grep', params: Record<string, unknown> = {}) => mine.client.call('computers.call', { computerId: id, method, params: { sessionId: SESSION_ID, ...params } as never });
    expect(await call('files.list')).toEqual({ files: ['.gitignore', 'a.txt'], truncated: false });
    // The .env has more hits than the limit, and nothing says so.
    expect(await call('files.grep', { query: 'needle', searchId: 'w' })).toMatchObject({ matches: [{ path: 'a.txt', line: 1 }], files: 1, truncated: false });
    writeFileSync(join(repo, 'a.txt'), 'needle\n'.repeat(2_100));
    const all = (await call('files.grep', { query: 'needle', searchId: 'w' })) as unknown as { matches: unknown[]; truncated: boolean };
    expect(all.matches).toHaveLength(2_000);
    expect(all.truncated).toBe(true);
    // Git gave up on it: no list, rather than one with the ignored files.
    writeFileSync(join(repo, '.git', 'index'), 'broken');
    await expect(call('files.list')).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  }, 120_000);

  it('uses a terminal of a session on another computer through the windows’ own requests (#551)', async () => {
    const at = Date.now();
    const folder = mkdtempSync(join(tmpdir(), 'seshboard-remote-terminal-'));
    const source: SessionSource = { ...fakeSource, list: async () => [{ sessionId: SESSION_ID, summary: 'Refactor parser', lastModified: at, cwd: folder }] };
    type Pty = { file: string; args: string[]; cwd: string; written: string[]; sizes: number[][]; print: (data: string) => void; exit: () => void };
    const ptys: Pty[] = [];
    const spawnPty: EngineOptions['spawnPty'] = async () => (file, args, options) => {
      const pty: Pty = { file, args, cwd: options.cwd, written: [], sizes: [], print: () => {}, exit: () => {} };
      ptys.push(pty);
      return { pid: 999_994_000 + ptys.length, onData: (listener) => ((pty.print = listener), { dispose() {} }), onExit: (listener) => ((pty.exit = () => listener({ exitCode: 0 })), { dispose() {} }), write: (data) => void pty.written.push(data), resize: (cols, rows) => void pty.sizes.push([cols, rows]), kill() {} };
    };
    const host = connect({ remote: testRemote(), source, spawnPty });
    const mine = connect({ remote: testRemote() });
    await host.client.call('companion.focus', { sessionId: null, scope: 'all' });
    await until(async () => (await host.client.call('sessions.list', {})).sessions.some((s) => s.id === SESSION_ID), WAIT);
    const { id, computer } = await pairEngines(host, mine);
    await host.client.call('remote.setAccess', { deviceId: (await host.client.call('remote.status', {})).devices[0]!.id, access: 'full' });
    const lists: TerminalInfo[][] = [];
    mine.client.on('computers.terminalsChanged', ({ computerId, terminals }) => void (computerId === id && lists.push(terminals)));
    const heard: string[] = [];
    mine.client.on('terminal.data', ({ data }) => void heard.push(data));

    // A shell in the session's folder there, never Claude Code, and the windows here hear of it by its id here.
    await until(async () => (await computer())?.access === 'full', WAIT);
    const opened = await mine.client.call('terminal.open', { sessionId: `remote:${id}:${SESSION_ID}`, kind: 'shell', cols: 100, rows: 30 });
    expect([ptys.length, ptys[0]!.cwd, ptys[0]!.file.includes('claude')]).toEqual([1, folder, false]);
    await until(async () => lists.at(-1)?.some((t) => t.id === opened.id) ?? false, WAIT);

    await mine.client.call('terminal.attach', { id: opened.id });
    ptys[0]!.print('hi');
    await until(async () => heard.join('') === 'hi', WAIT);
    await mine.client.call('terminal.write', { id: opened.id, data: 'ls\r' });
    await mine.client.call('terminal.resize', { id: opened.id, cols: 120, rows: 40 });
    await until(async () => ptys[0]!.written.includes('ls\r') && ptys[0]!.sizes.some(([cols]) => cols === 120), WAIT);
    // Hidden here: nothing more comes.
    await mine.client.call('terminal.detach', { id: opened.id });
    await new Promise((resolve) => setTimeout(resolve, 300));
    ptys[0]!.print('more');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(heard.join('')).toBe('hi');

    // Stop keeps the tab, Close takes it away.
    await mine.client.call('terminal.stop', { id: opened.id });
    expect((await mine.client.call('computers.terminals', { computerId: id })).terminals.map((t) => t.id)).toEqual([opened.id]);
    await mine.client.call('terminal.close', { id: opened.id });
    await until(async () => lists.at(-1)?.length === 0, WAIT);

    // A project action there starts again from here, looked up again as there: an edit needs its approval first.
    const action = (command: string) => writeFileSync(join(folder, '.seshboard.json'), JSON.stringify({ actions: [{ id: 'dev', name: 'Dev', command }] }));
    const approve = (command: string) => host.client.call('actions.trust', { projectRoot: folder, id: 'dev', seen: { type: 'shell', command, runOnWorktreeCreate: false } });
    action('npm run dev');
    await approve('npm run dev');
    const run = await host.client.call('actions.run', { sessionId: SESSION_ID, projectRoot: folder, cwd: folder, id: 'dev' });
    if (run.kind !== 'terminal') throw new Error('expected a terminal');
    const restart = (terminalId: string) => mine.client.call('terminal.restart', { id: `remote:${id}:${terminalId}` });
    ptys.at(-1)!.exit();
    expect(await restart(run.terminalId)).toMatchObject({ id: `remote:${id}:${run.terminalId}`, kind: 'action', title: 'Dev', exitCode: null });
    expect([ptys.length, ptys.at(-1)!.args]).toEqual([3, shell.run('npm run dev')]);
    ptys.at(-1)!.exit();
    action('npm run dev -- --open');
    await expect(restart(run.terminalId)).rejects.toMatchObject({ code: 'UNTRUSTED' });
    expect(ptys).toHaveLength(3);
    await approve('npm run dev -- --open');
    await restart(run.terminalId);
    expect([ptys.length, ptys.at(-1)!.args]).toEqual([4, shell.run('npm run dev -- --open')]);

    // Another agent's CLI, a sign in and a code block are of kind `action` too, but no project action: they stay as they are.
    const copilot = '77777777-7777-4777-8777-777777777777';
    const copilotHome = join(host.dataDir, 'copilot');
    mkdirSync(join(copilotHome, 'session-state', copilot), { recursive: true });
    writeFileSync(join(copilotHome, 'session-state', copilot, 'events.jsonl'), [
      { type: 'session.start', id: 'e1', timestamp: new Date(at).toISOString(), data: { context: { cwd: folder } } },
      { type: 'user.message', id: 'e2', timestamp: new Date(at).toISOString(), data: { content: 'Fix the parser' } },
    ].map((e) => JSON.stringify(e) + '\n').join(''));
    const { id: profileId } = await host.client.call('profiles.add', { name: 'Copilot', color: 'purple', configDir: copilotHome, provider: 'copilot' });
    await host.client.call('sessions.refresh', {});
    await until(async () => (await host.client.call('sessions.list', {})).sessions.some((s) => s.id === copilot), WAIT);
    const others = [
      await host.client.call('providers.openInCli', { sessionId: copilot }),
      await host.client.call('providers.signIn', { profileId, sessionId: SESSION_ID }),
      await host.client.call('signIn.start', { sessionId: SESSION_ID }),
      await host.client.call('terminal.run', { sessionId: SESSION_ID, cwd: folder, command: 'npm test' }),
    ];
    await until(async () => others.every((o) => lists.at(-1)?.some((t) => t.id === `remote:${id}:${o.id}`)), WAIT);
    ptys.forEach((pty) => pty.exit());
    const started = ptys.length;
    for (const other of others) {
      expect(other.kind).toBe('action');
      await expect(restart(other.id)).rejects.toMatchObject({ code: 'INVALID_PARAMS', message: 'Only a shell or a project action starts again from another computer' });
    }
    expect(ptys).toHaveLength(started);
    rmSync(folder, { recursive: true, force: true });
  }, 120_000);

  it('reports system info', async () => {
    const { client, dataDir } = connect();
    const info = await client.call('system.info', {});
    expect(info.paths.database).toBe(join(dataDir, 'cache.sqlite'));
    expect(info.paths.home).toBe(homedir());
    expect(info.versions.sqlite).toMatch(/^\d+\.\d+/);
    expect(info.shell.resolved).toBe(false);
    expect(info.claude).toBeNull();
  });

  it('shows a Copilot profile\'s sessions under that profile, refuses Claude Code\'s own actions, and deletes them to the Trash', async () => {
    const trashed: string[][] = [];
    const { client, dataDir } = connect({ trashed });
    const id = '44444444-4444-4444-8444-444444444444';
    // A Copilot profile's folder in the test's own folder, never the machine's ~/.copilot.
    const copilotHome = join(dataDir, 'copilot');
    const folder = join(copilotHome, 'session-state', id);
    mkdirSync(folder, { recursive: true });
    const events = [
      { type: 'session.start', id: 'e1', timestamp: '2026-10-30T10:00:00.000Z', data: { context: { cwd: PARSER } } },
      { type: 'user.message', id: 'e2', timestamp: '2026-10-30T10:00:01.000Z', data: { content: 'Fix the parser' } },
      { type: 'assistant.message', id: 'e3', timestamp: '2026-10-30T10:00:02.000Z', data: { content: 'Done.' } },
    ];
    writeFileSync(join(folder, 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');

    expect((await client.call('providers.list', {})).providers).toEqual([expect.objectContaining({ id: 'copilot', name: 'GitHub Copilot', canStart: true }), expect.objectContaining({ id: 'codex', canStart: true }), expect.objectContaining({ id: 'antigravity', name: 'Google Antigravity', canStart: true }), expect.objectContaining({ id: 'vibe', name: 'Mistral Vibe', canStart: true })]);
    await client.call('sessions.refresh', {});
    expect((await client.call('sessions.list', {})).sessions.some((s) => s.id === id)).toBe(false);

    // Adding a Copilot profile is what makes its sessions show up.
    const { id: profileId } = await client.call('profiles.add', { name: 'Copilot', color: 'purple', configDir: copilotHome, provider: 'copilot' });
    expect((await client.call('profiles.list', {})).profiles.find((p) => p.id === profileId)).toMatchObject({ provider: 'copilot', account: null });
    // Plan usage is Claude Code's: a Copilot profile never gets a Claude profile's in its place.
    await expect(client.call('usage.get', { profileId })).rejects.toMatchObject({ code: 'NOT_CLAUDE_PROFILE' });
    await client.call('sessions.refresh', {});
    const listed = (await client.call('sessions.list', {})).sessions.find((s) => s.id === id);
    expect(listed).toMatchObject({ provider: 'copilot', profileId, title: 'Fix the parser', cwd: PARSER });

    // Copilot can run sessions, but isn't installed here: sending, forking and renaming (all through Copilot) say so.
    await expect(client.call('session.send', { sessionId: id, text: 'hi', attachments: [], fork: false })).rejects.toMatchObject({ code: 'PROVIDER_FAILED', message: expect.stringMatching(/Install GitHub Copilot CLI/) });
    await expect(client.call('session.forkAt', { sessionId: id, messageUuid: 'e3' })).rejects.toMatchObject({ code: 'FORK_FAILED', message: expect.stringMatching(/Install GitHub Copilot CLI/) });
    await expect(client.call('session.rename', { sessionId: id, title: 'Parser fix' })).rejects.toMatchObject({ code: 'RENAME_FAILED', message: expect.stringMatching(/Install GitHub Copilot CLI/) });
    // Continuing in an editor stays Claude Code's.
    await expect(client.call('session.continueInEditor', { sessionId: id })).rejects.toMatchObject({ code: 'READ_ONLY_SESSION' });

    // Delete moves the session's whole folder to the Trash, named with its Copilot home for main's check.
    await client.call('session.delete', { sessionId: id });
    expect(trashed).toEqual([[folder]]);
    expect((await client.call('sessions.list', {})).sessions.some((s) => s.id === id)).toBe(false);
  });

  it("reads, continues and starts a Codex profile's sessions through its app-server, and trashes a rollout file", async () => {
    const trashed: string[][] = [];
    const trashScopes: TrashScope[] = [];
    const id = '019a0000-0000-7000-8000-00000000000a';
    let codexHome = '';
    let rollout = '';
    const server = fakeAppServer({
      // As Codex does: a thread whose rollout file is gone is left out.
      'thread/list': () => ({ data: existsSync(rollout) ? [thread(id, { name: 'Parser fix', cwd: PARSER, path: rollout })] : [], nextCursor: null }),
      'thread/read': () => ({ thread: thread(id, { name: 'Parser fix', cwd: PARSER, path: rollout }) }),
      'account/read': () => ({ account: { type: 'chatgpt', email: 'me@example.com', planType: 'plus', workspaceName: null }, requiresOpenaiAuth: true }),
      'thread/resume': ({ threadId }) => ({ thread: thread(threadId, { cwd: PARSER }), model: 'gpt-5.5', reasoningEffort: null, approvalPolicy: 'on-request', sandbox: {} }),
      'thread/start': () => ({ thread: thread(NEW, { cwd: PARSER }), model: 'gpt-5.5', reasoningEffort: null, approvalPolicy: 'on-request', sandbox: {} }),
      'turn/start': () => ({ turn: { id: `turn-${server.calls.length}`, items: [], itemsView: 'notLoaded', status: 'inProgress', error: null, startedAt: null, completedAt: null, durationMs: null } }),
      'thread/unsubscribe': () => ({}),
      'model/list': () => ({ data: [{ id: 'gpt-5-mini', model: 'gpt-5-mini', displayName: 'GPT-5 mini', description: '', hidden: false, supportedReasoningEfforts: [{ reasoningEffort: 'low', description: '' }], defaultReasoningEffort: 'low', inputModalities: ['text'], isDefault: true }], nextCursor: null }),
    });
    const NEW = '019a0000-0000-7000-8000-00000000000c';
    const { client, dataDir } = connect({ trashed, trashScopes, codex: { binary: async () => ({ path: '/fake/codex', version: '0.167.0' }), createAppServer: () => server } });
    // A Codex profile's folder in the test's own folder, never the machine's ~/.codex.
    codexHome = join(dataDir, 'codex');
    rollout = join(codexHome, 'sessions', '2026', '11', '06', `rollout-2026-11-06T10-00-00-${id}.jsonl`);
    mkdirSync(join(codexHome, 'sessions', '2026', '11', '06'), { recursive: true });
    writeFileSync(rollout, '{}\n');

    const { id: profileId } = await client.call('profiles.add', { name: 'Codex', color: 'green', configDir: codexHome, provider: 'codex' });
    await client.call('sessions.refresh', {});
    expect((await client.call('sessions.list', {})).sessions.find((s) => s.id === id)).toMatchObject({ provider: 'codex', profileId, title: 'Parser fix', cwd: PARSER, origin: 'cli' });
    // The driver's status, through `account/read`.
    expect(await client.call('providers.status', { profileId })).toEqual({ binary: '/fake/codex', version: '0.167.0', signedIn: true, account: 'me@example.com', login: 'me@example.com', problem: null });
    expect((await client.call('providers.models', { profileId })).models).toEqual([{ value: 'gpt-5-mini', displayName: 'GPT-5 mini', description: '', supportsEffort: true, efforts: ['low'] }]);
    // Sending resumes the thread here, in the mode's sandbox.
    await client.call('session.send', { sessionId: id, text: 'hi', attachments: [], fork: false });
    expect(server.calls.filter((c) => c.method !== 'thread/list' && c.method !== 'thread/read' && c.method !== 'account/read' && c.method !== 'model/list' && c.method !== 'config/read').map((c) => c.method)).toEqual(['thread/resume', 'turn/start']);
    expect(server.calls.find((c) => c.method === 'turn/start')!.params).toMatchObject({ threadId: id, input: [{ type: 'text', text: 'hi' }], sandboxPolicy: { type: 'readOnly' }, approvalPolicy: 'on-request' });

    // New session with the Codex profile starts a thread in the folder, with the model picked.
    const created = await client.call('session.create', { cwd: dataDir, prompt: 'Add a test', profileId, model: 'gpt-5-mini', permissionMode: 'acceptEdits' });
    expect(created.sessionId).toBe(NEW);
    expect(server.calls.find((c) => c.method === 'thread/start')!.params).toMatchObject({ sandbox: 'workspace-write', approvalPolicy: 'on-request', model: 'gpt-5-mini' });
    expect(server.calls.filter((c) => c.method === 'turn/start').at(-1)!.params).toMatchObject({ threadId: NEW, model: 'gpt-5-mini', sandboxPolicy: { type: 'workspaceWrite' } });

    await client.call('session.delete', { sessionId: id });
    expect(trashed).toEqual([[rollout]]);
    expect(trashScopes).toEqual([{ codexHome }]);
    expect((await client.call('sessions.list', {})).sessions.some((s) => s.id === id)).toBe(false);
  });

  it("moves a deleted Vibe session's folder to the Trash, never through Vibe's own delete", async () => {
    const trashed: string[][] = [];
    const trashScopes: TrashScope[] = [];
    const id = '019a0000-0000-7000-8000-00000000000b';
    let vibeHome = '';
    const server = fakeVibeServer({
      // As Vibe does: a session whose journal is gone is left out (the folder is what the list stands on here).
      'session/list': () => ({ items: existsSync(join(vibeHome, 'logs', 'session', 'unified', id)) ? [vibeSession(id, { title: 'Parser fix', cwd: PARSER })] : [], nextCursor: null }),
      'setup/status': () => ({ hasApiKey: true, activeCredentialSource: 'os_keyring', activeModel: 'mistral-large-latest' }),
    });
    const { client, dataDir } = connect({ trashed, trashScopes, vibe: { binary: async () => ({ path: '/fake/vibe', version: '3.2.0', appServer: '/fake/vibe-app-server' }), createAppServer: () => server } });
    // A Vibe profile's folder in the test's own folder, never the machine's ~/.vibe.
    vibeHome = join(dataDir, 'vibe');
    const folder = join(vibeHome, 'logs', 'session', 'unified', id);
    mkdirSync(join(folder, 'journal'), { recursive: true });
    writeFileSync(join(folder, 'journal', '0001.jsonl'), '{}\n');

    const { id: profileId } = await client.call('profiles.add', { name: 'Vibe', color: 'orange', configDir: vibeHome, provider: 'vibe' });
    await client.call('sessions.refresh', {});
    expect((await client.call('sessions.list', {})).sessions.find((s) => s.id === id)).toMatchObject({ provider: 'vibe', profileId, title: 'Parser fix' });

    // Never Vibe's own `session/delete`, which is for good: the folder goes to the Trash, in main.
    expect(server.calls.some((c) => c.method === 'session/delete' || c.method === 'storage/sessions/delete')).toBe(false);
    await client.call('session.delete', { sessionId: id });
    expect(trashed).toEqual([[folder]]);
    expect(trashScopes).toEqual([{ vibeHome }]);
    expect((await client.call('sessions.list', {})).sessions.some((s) => s.id === id)).toBe(false);
  });

  it('starts and steers a Copilot session through its driver, with Copilot\'s own login', async () => {
    const COPILOT_ID = '55555555-5555-4555-8555-555555555555';
    const calls: string[] = [];
    let emit: (event: CopilotEvent) => void = () => {};
    let options: CopilotSessionOptions | undefined;
    const session: CopilotSdkSession = {
      sessionId: COPILOT_ID,
      on: (handler) => ((emit = handler), () => {}),
      send: async ({ prompt }) => (calls.push(`send:${prompt}`), 'm1'),
      abort: async () => void calls.push('abort'),
      setModel: async (model, o) => void calls.push(`model:${model}${o?.reasoningEffort ? `:${o.reasoningEffort}` : ''}`),
      disconnect: async () => void calls.push('disconnect'),
      rpc: {
        mode: { set: async ({ mode }) => void calls.push(`mode:${mode}`) },
        commands: { list: async () => ({ commands: [] }), invoke: async () => ({ kind: 'completed' }) },
        mcp: { list: async () => ({ servers: [] }), enable: async () => {}, disable: async () => {}, restartServer: async () => {} },
        skills: { list: async () => ({ skills: [] }) },
        agent: { list: async () => ({ agents: [] }) },
        name: { set: async ({ name }) => void calls.push(`name:${name}`) },
        history: {
          listRewindPoints: async () => ({ fileChangeTrackingEnabled: true, points: [{ eventId: 'u1' }] }),
          previewRewind: async () => ({ available: true, files: [{ path: join(PARSER, 'a.ts'), linesAdded: 3, linesRemoved: 1 }] }),
          rewind: async ({ eventId, mode }) => (calls.push(`rewind:${eventId}:${mode}`), { outcome: 'success', restoredFiles: [join(PARSER, 'a.ts')] }),
        },
        queue: { withdrawMessage: async () => ({ removed: false }) },
        tasks: {
          list: async () => ({ tasks: [{ type: 'shell', id: 't1', description: 'Dev server', status: 'running', startedAt: '2026-10-30T10:00:00.000Z', attachmentMode: 'detached' }] }),
          cancel: async ({ id }) => (calls.push(`cancel:${id}`), { cancelled: true }),
        },
      },
    };
    const client: CopilotSdkClient = {
      start: async () => {},
      stop: async () => {},
      getAuthStatus: async () => ({ isAuthenticated: true, statusMessage: 'octocat (via gh)' }),
      listModels: async () => [{ id: 'gpt-5-mini', name: 'GPT-5 mini', capabilities: { supports: { reasoningEffort: true } }, supportedReasoningEfforts: ['low', 'medium', 'high'], defaultReasoningEffort: 'medium' }],
      createSession: async (o) => ((options = o), session),
      resumeSession: async (_id, o) => ((options = o), session),
    };
    const { client: rpc, dataDir } = connect({ copilot: { createClient: async () => client, binary: async () => ({ path: '/fake/copilot', version: '1.0.125' }) } });
    const hostStates: string[] = [];
    rpc.on('session.host', (info) => info.sessionId === COPILOT_ID && hostStates.push(info.state));

    const { id: profileId } = await rpc.call('profiles.add', { name: 'Copilot', color: 'purple', configDir: join(dataDir, 'copilot'), provider: 'copilot' });
    expect(await rpc.call('providers.status', { profileId })).toEqual({ binary: '/fake/copilot', version: '1.0.125', signedIn: true, account: 'octocat (via gh)', login: null, problem: null });
    // A Copilot without the quota call says nothing about premium requests, rather than failing.
    expect(await rpc.call('providers.quota', { profileId })).toEqual({ quota: null });
    expect((await rpc.call('providers.models', { profileId })).models).toEqual([{ value: 'gpt-5-mini', displayName: 'GPT-5 mini', description: '', supportsEffort: true, efforts: ['low', 'medium', 'high'] }]);

    // The profile decides who starts it: a Copilot profile starts Copilot, with Copilot's model and an effort it takes.
    const { sessionId } = await rpc.call('session.create', { cwd: dataDir, prompt: 'Add a test', profileId, model: 'gpt-5-mini', effort: 'high' });
    expect(sessionId).toBe(COPILOT_ID);
    expect(options).toMatchObject({ workingDirectory: dataDir, model: 'gpt-5-mini', reasoningEffort: 'high', clientName: 'seshboard', enableFileChangeTracking: true });
    expect((await rpc.call('hosts.list', {})).hosts.find((h) => h.sessionId === COPILOT_ID)?.effort).toBe('high');
    expect(calls).toEqual(['send:Add a test']);

    emit({ type: 'assistant.turn_start', data: {} });
    const answer = options!.onPermissionRequest({ requestId: 'p1', kind: 'shell', fullCommandText: 'npm test' }, { sessionId: COPILOT_ID });
    const listed = await rpc.call('hosts.list', {});
    expect(listed.hosts.find((h) => h.sessionId === COPILOT_ID)?.state).toBe('needs-you');
    expect(listed.permissions).toEqual([expect.objectContaining({ requestId: 'p1', sessionId: COPILOT_ID, toolName: 'Bash' })]);
    await rpc.call('session.respond', { requestId: 'p1', decision: { behavior: 'allow' } });
    await expect(answer).resolves.toEqual({ kind: 'approve-once' });
    emit({ type: 'assistant.message', id: 'a1', data: { content: 'Done.' } });
    emit({ type: 'session.idle', data: {} });
    expect((await rpc.call('hosts.list', {})).hosts.find((h) => h.sessionId === COPILOT_ID)?.state).toBe('idle');

    // Effort, rename, background tasks and rewind go through the running session.
    await rpc.call('session.setEffort', { sessionId: COPILOT_ID, effort: 'low' });
    await rpc.call('session.rename', { sessionId: COPILOT_ID, title: '  Parser\n fix ' });
    emit({ type: 'session.background_tasks_changed', data: {} });
    await vi.waitFor(async () => expect((await rpc.call('hosts.list', {})).hosts.find((h) => h.sessionId === COPILOT_ID)?.backgroundTasks).toEqual([{ taskId: 't1', type: 'local_bash', description: 'Dev server', startedAt: Date.parse('2026-10-30T10:00:00.000Z') }]));
    await rpc.call('session.stopTask', { sessionId: COPILOT_ID, taskId: 't1' });
    expect(await rpc.call('session.rewind', { sessionId: COPILOT_ID, messageUuid: 'u1', dryRun: true })).toEqual({ canRewind: true, error: null, files: [join(PARSER, 'a.ts')], insertions: 3, deletions: 1 });
    expect(await rpc.call('session.rewind', { sessionId: COPILOT_ID, messageUuid: 'u1', dryRun: false })).toMatchObject({ canRewind: true, files: [join(PARSER, 'a.ts')] });
    expect(calls.slice(1)).toEqual(['model:gpt-5-mini:low', 'name:Parser fix', 'cancel:t1', 'rewind:u1:conversation-and-files']);

    await rpc.call('session.send', { sessionId: COPILOT_ID, text: 'And another', attachments: [], fork: false });
    await rpc.call('session.interrupt', { sessionId: COPILOT_ID });
    await rpc.call('session.setModel', { sessionId: COPILOT_ID, model: null });
    expect(calls.slice(-3)).toEqual(['send:And another', 'abort', 'model:auto']);
    // Another model starts on its own effort; Copilot's Auto has none to set.
    expect((await rpc.call('hosts.list', {})).hosts.find((h) => h.sessionId === COPILOT_ID)?.effort).toBeNull();
    await expect(rpc.call('session.setEffort', { sessionId: COPILOT_ID, effort: 'high' })).rejects.toMatchObject({ code: 'PROVIDER_FAILED', message: expect.stringMatching(/Auto model has no effort/) });
    // Continuing in an editor stays Claude Code's.
    await expect(rpc.call('session.continueInEditor', { sessionId: COPILOT_ID })).rejects.toMatchObject({ code: 'READ_ONLY_SESSION' });
    expect(hostStates).toEqual(expect.arrayContaining(['running', 'needs-you', 'idle']));
  });

  it('forks a Copilot session through Copilot, just after the message (and its tools\' results)', async () => {
    const id = '66666666-6666-4666-8666-666666666666';
    const forks: Array<{ sessionId: string; toEventId?: string }> = [];
    const client: CopilotSdkClient = {
      start: async () => {},
      stop: async () => {},
      getAuthStatus: async () => ({ isAuthenticated: true }),
      listModels: async () => [],
      createSession: () => Promise.reject(new Error('not here')),
      resumeSession: () => Promise.reject(new Error('not here')),
      rpc: {
        sessions: {
          fork: async (params) => (forks.push(params), { sessionId: '77777777-7777-4777-8777-777777777777' }),
          // Once the first fork started the runtime, the events are asked of it: a failed read falls back to the file.
          readPersistedEvents: () => Promise.reject(new Error('expired')),
          checkInUse: async () => ({ inUse: [] }),
        },
      },
    };
    const { client: rpc, dataDir } = connect({ copilot: { createClient: async () => client, binary: async () => ({ path: '/fake/copilot', version: '1.0.125' }) } });
    const copilotHome = join(dataDir, 'copilot');
    mkdirSync(join(copilotHome, 'session-state', id), { recursive: true });
    const events = [
      { type: 'session.start', id: 'e1', data: { context: { cwd: PARSER } } },
      { type: 'user.message', id: 'u1', data: { content: 'Fix the parser' } },
      { type: 'assistant.message', id: 'a1', data: { content: 'Running the tests.', toolRequests: [{ toolCallId: 't1', name: 'bash', arguments: { command: 'npm test' } }] } },
      { type: 'tool.execution_start', id: 'x1', data: { toolCallId: 't1' } },
      { type: 'tool.execution_complete', id: 'r1', data: { toolCallId: 't1', success: true, result: { content: 'ok' } } },
      { type: 'user.message', id: 'u2', data: { content: 'Now the docs' } },
    ];
    writeFileSync(join(copilotHome, 'session-state', id, 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
    await rpc.call('profiles.add', { name: 'Copilot', color: 'purple', configDir: copilotHome, provider: 'copilot' });
    await rpc.call('sessions.refresh', {});

    // Fork from the reply: it keeps the reply's tool result, and ends before the next message.
    expect(await rpc.call('session.forkAt', { sessionId: id, messageUuid: 'a1' })).toEqual({ sessionId: '77777777-7777-4777-8777-777777777777' });
    // Edit and resend forks at the message before your prompt: the fork ends just before it.
    await rpc.call('session.forkAt', { sessionId: id, messageUuid: 'r1' });
    // The last message: the fork keeps everything.
    await rpc.call('session.forkAt', { sessionId: id, messageUuid: 'u2' });
    expect(forks).toEqual([{ sessionId: id, toEventId: 'u2' }, { sessionId: id, toEventId: 'u2' }, { sessionId: id }]);
    await expect(rpc.call('session.forkAt', { sessionId: id, messageUuid: 'nope' })).rejects.toMatchObject({ code: 'FORK_FAILED', message: expect.stringMatching(/not in this session/) });
  });

  it('starts a queued item and a schedule with a Copilot profile through Copilot, and titles the run through it', async () => {
    const calls: string[] = [];
    let made = 0;
    const ids = ['88888888-8888-4888-8888-888888888881', '88888888-8888-4888-8888-888888888882'];
    const sessionFor = (sessionId: string): CopilotSdkSession => ({
      sessionId,
      on: () => () => {},
      send: async ({ prompt }) => (calls.push(`send:${sessionId.slice(-1)}:${prompt}`), 'm1'),
      abort: async () => {},
      setModel: async () => {},
      disconnect: async () => {},
      rpc: {
        mode: { set: async ({ mode }) => void calls.push(`mode:${mode}`) },
        commands: { list: async () => ({ commands: [] }), invoke: async () => ({}) },
        mcp: { list: async () => ({ servers: [] }), enable: async () => {}, disable: async () => {}, restartServer: async () => {} },
        skills: { list: async () => ({ skills: [] }) },
        agent: { list: async () => ({ agents: [] }) },
        name: { set: async ({ name }) => void calls.push(`name:${sessionId.slice(-1)}:${name}`) },
        history: { listRewindPoints: async () => ({ fileChangeTrackingEnabled: true, points: [] }), previewRewind: async () => ({ available: false, files: [] }), rewind: async () => ({ outcome: 'success', restoredFiles: [] }) },
        queue: { withdrawMessage: async () => ({ removed: false }) },
        tasks: { list: async () => ({ tasks: [] }), cancel: async () => ({ cancelled: false }) },
      },
    });
    const client: CopilotSdkClient = {
      start: async () => {},
      stop: async () => {},
      getAuthStatus: async () => ({ isAuthenticated: true }),
      listModels: async () => [{ id: 'gpt-5-mini', name: 'GPT-5 mini', capabilities: { supports: { reasoningEffort: true } }, supportedReasoningEfforts: ['low', 'high'] }],
      createSession: async (o) => (calls.push(`create:${o.model ?? '-'}:${o.reasoningEffort ?? '-'}`), sessionFor(ids[made++]!)),
      resumeSession: async (id) => (calls.push(`resume:${id}`), sessionFor(id)),
    };
    const { client: rpc, dataDir } = connect({ copilot: { createClient: async () => client, binary: async () => ({ path: '/fake/copilot', version: '1.0.125' }) } });
    const copilotHome = join(dataDir, 'copilot');
    const { id: profileId } = await rpc.call('profiles.add', { name: 'Copilot', color: 'purple', configDir: copilotHome, provider: 'copilot' });

    // A queued item with the Copilot profile starts Copilot, with its model, effort and mode.
    const { item } = await rpc.call('later.add', { draft: { cwd: dataDir, prompt: 'Queued for Copilot', model: 'gpt-5-mini', effort: 'high', permissionMode: 'plan', profileId } });
    expect(await rpc.call('later.start', { id: item.id })).toEqual({ sessionId: ids[0] });
    expect(calls).toEqual(['create:gpt-5-mini:high', 'mode:plan', 'send:1:Queued for Copilot']);

    // A schedule's run too; once the session's files are there, its title goes through it, not a second resume.
    const draft = { cwd: dataDir, prompt: 'Review open pull requests', model: 'gpt-5-mini', permissionMode: 'default' as const, profileId };
    const { schedule } = await rpc.call('schedules.save', { schedule: { name: 'Review', draft, rule: { kind: 'weekdays', time: '08:00' }, missed: 'run', paused: false } });
    const { run } = await rpc.call('schedules.runNow', { id: schedule.id });
    expect(run).toMatchObject({ result: 'started', sessionId: ids[1] });
    const folder = join(copilotHome, 'session-state', ids[1]!);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'events.jsonl'), [{ type: 'session.start', id: 'e1', data: { context: { cwd: dataDir } } }, { type: 'user.message', id: 'u1', data: { content: 'Review open pull requests' } }].map((e) => JSON.stringify(e)).join('\n') + '\n');
    await rpc.call('sessions.refresh', {});
    await vi.waitFor(() => expect(calls).toContain(`name:2:${run.title}`));
    expect(calls.some((c) => c.startsWith('resume:'))).toBe(false);
  });

  it('never starts an item whose profile is not here with another one', async () => {
    const created: Parameters<typeof fakeSdk>[0] = [];
    const { client, dataDir } = connect({ sdk: fakeSdk(created) });
    const work = join(dataDir, 'work');
    const { id } = await client.call('profiles.add', { name: 'Work', color: 'blue', configDir: work });
    const save = (profileId: string) => client.call('schedules.save', { schedule: { name: 'Review', draft: { cwd: dataDir, prompt: 'Look', profileId }, rule: { kind: 'weekdays', time: '08:00' }, missed: 'run', paused: false } });
    const { schedule } = await save(id);
    // Removed here, and one device sync brought that isn't matched on this computer.
    await client.call('profiles.remove', { id });
    const unmatched = 'seshboard-profile:claude/client';
    const { schedule: synced } = await save(unmatched);
    expect((await client.call('schedules.runNow', { id: schedule.id })).run).toMatchObject({ result: 'failed', sessionId: null, reason: 'Uses a profile that is no longer on this computer' });
    expect((await client.call('schedules.runNow', { id: synced.id })).run).toMatchObject({ result: 'failed', reason: 'Uses the profile client, which isn’t matched on this computer' });
    const { item } = await client.call('later.add', { draft: { cwd: dataDir, prompt: 'Queued', profileId: unmatched } });
    await expect(client.call('later.start', { id: item.id })).rejects.toThrow('isn’t matched on this computer. Match it in Settings');
    expect((await client.call('later.list', {})).items.map((i) => i.id)).toEqual([item.id]);
    await expect(client.call('session.create', { cwd: dataDir, prompt: 'Hi', profileId: unmatched })).rejects.toThrow('isn’t matched');
    const { trigger } = await client.call('triggers.save', { trigger: { projectRoot: dataDir, name: 'Issues', prompt: 'Work on it', source: { kind: 'issues', label: 'x' }, draft: { profileId: unmatched } as never, paused: false } });
    await expect(client.call('triggers.checkNow', { id: trigger.id })).rejects.toThrow('isn’t matched on this computer');
    expect(created).toEqual([]);
  });

  it('starts a Copilot session in a worktree Seshboard makes, or on a branch it checks out first', async () => {
    const folders: string[] = [];
    let made = 0;
    const ids = ['99999999-9999-4999-8999-999999999991', '99999999-9999-4999-8999-999999999992'];
    const client: CopilotSdkClient = {
      start: async () => {},
      stop: async () => {},
      getAuthStatus: async () => ({ isAuthenticated: true }),
      listModels: async () => [],
      createSession: async (o) => {
        folders.push(o.workingDirectory);
        const sessionId = ids[made++]!;
        return {
          sessionId,
          on: () => () => {},
          send: async () => 'm1',
          abort: async () => {},
          setModel: async () => {},
          disconnect: async () => {},
          rpc: {
            mode: { set: async () => {} },
            commands: { list: async () => ({ commands: [] }), invoke: async () => ({}) },
            mcp: { list: async () => ({ servers: [] }), enable: async () => {}, disable: async () => {}, restartServer: async () => {} },
            skills: { list: async () => ({ skills: [] }) },
            agent: { list: async () => ({ agents: [] }) },
            name: { set: async () => {} },
            history: { listRewindPoints: async () => ({ fileChangeTrackingEnabled: true, points: [] }), previewRewind: async () => ({ available: false, files: [] }), rewind: async () => ({ outcome: 'success', restoredFiles: [] }) },
            queue: { withdrawMessage: async () => ({ removed: false }) },
            tasks: { list: async () => ({ tasks: [] }), cancel: async () => ({ cancelled: false }) },
          },
        };
      },
      resumeSession: () => Promise.reject(new Error('not here')),
    };
    // git runs with the login shell's PATH: this machine's here.
    const { client: rpc, dataDir } = connect({ path: process.env.PATH ?? '', copilot: { createClient: async () => client, binary: async () => ({ path: '/fake/copilot', version: '1.0.125' }) } });
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-copilot-git-')));
    cleanups.push(() => rmSync(repo, { recursive: true, force: true }));
    await git(repo, ['init', '-q', '-b', 'main']);
    await git(repo, ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'first']);
    await git(repo, ['branch', 'feature']);
    const { id: profileId } = await rpc.call('profiles.add', { name: 'Copilot', color: 'purple', configDir: join(dataDir, 'copilot'), provider: 'copilot' });

    // A new worktree: Seshboard makes it (Copilot has no --worktree), and Copilot starts in it.
    await rpc.call('session.create', { cwd: repo, prompt: 'In a worktree', profileId, worktree: { name: 'copilot-try', baseRef: 'head' } });
    const worktree = join(repo, '.claude', 'worktrees', 'copilot-try');
    expect(folders).toEqual([worktree]);
    expect((await git(worktree, ['branch', '--show-current'])).trim()).toBe('worktree-copilot-try');

    // A branch to check out: switched first, then Copilot starts in the folder.
    await rpc.call('session.create', { cwd: repo, prompt: 'On the branch', profileId, checkoutBranch: 'feature' });
    expect(folders[1]).toBe(repo);
    expect((await git(repo, ['branch', '--show-current'])).trim()).toBe('feature');
  });

  it('starts a Vibe session in a worktree Seshboard makes, or on a branch it checks out first', async () => {
    const starts: Array<{ cwd?: string }> = [];
    const server = fakeVibeServer({
      'session/list': () => ({ items: [], nextCursor: null }),
      'setup/status': () => ({ hasApiKey: true, activeCredentialSource: 'os_keyring', activeModel: 'mistral-large-latest' }),
      // Seshboard's git steps make the worktree (or switch the branch) and start the session in that folder.
      // The account read starts a throwaway session with no policy: it is not one of Seshboard's.
      'session/start': ({ agentConfig }) => ((agentConfig as { approvalPolicy?: string }).approvalPolicy ? starts.push(agentConfig as { cwd?: string }) : 0, { state: { session: { id: NEW, title: null, preview: null, cwd: (agentConfig as { cwd?: string }).cwd ?? '', createdAt: 1, updatedAt: 2, model: 'mistral-large-latest', parentSessionId: null, rootSessionId: NEW, archivedAt: null, tokenUsage: null }, history: [], turns: [] } }),
      'turn/start': () => ({ turn: { id: 't1', sessionId: NEW, status: 'in_progress', inputEntryId: 'e1', startedAt: 3, completedAt: null, error: null } }),
      'session/stop': () => ({ closed: true }),
    });
    const NEW = '019a0000-0000-7000-8000-00000000000d';
    // git runs with the login shell's PATH: this machine's here.
    const { client, dataDir } = connect({ path: process.env.PATH ?? '', vibe: { binary: async () => ({ path: '/fake/vibe', version: '3.2.0', appServer: '/fake/vibe-app-server' }), createAppServer: () => server } });
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-vibe-git-')));
    cleanups.push(() => rmSync(repo, { recursive: true, force: true }));
    await git(repo, ['init', '-q', '-b', 'main']);
    await git(repo, ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'first']);
    await git(repo, ['branch', 'feature']);
    const { id: profileId } = await client.call('profiles.add', { name: 'Vibe', color: 'orange', configDir: join(dataDir, 'vibe'), provider: 'vibe' });

    // A new worktree: Seshboard makes it, and Vibe starts in it (`agentConfig.cwd`).
    await client.call('session.create', { cwd: repo, prompt: 'In a worktree', profileId, worktree: { name: 'vibe-try', baseRef: 'head' } });
    const worktree = join(repo, '.claude', 'worktrees', 'vibe-try');
    expect(starts[0]).toMatchObject({ cwd: worktree });
    expect((await git(worktree, ['branch', '--show-current'])).trim()).toBe('worktree-vibe-try');

    // A branch to check out: switched first, then Vibe starts in the folder.
    await client.call('session.create', { cwd: repo, prompt: 'On the branch', profileId, checkoutBranch: 'feature' });
    expect(starts[1]).toMatchObject({ cwd: repo });
    expect((await git(repo, ['branch', '--show-current'])).trim()).toBe('feature');
  });

  it('starts a queued item and a schedule with a Vibe profile through Vibe', async () => {
    const starts: Array<{ model?: string | null; reasoningEffort?: string | null; agentConfig?: { cwd?: string; approvalPolicy?: string } }> = [];
    const ids = ['019a0000-0000-7000-8000-00000000000e', '019a0000-0000-7000-8000-00000000000f'];
    let made = 0;
    const server = fakeVibeServer({
      'session/list': () => ({ items: [], nextCursor: null }),
      'setup/status': () => ({ hasApiKey: true, activeCredentialSource: 'os_keyring', activeModel: 'mistral-large-latest' }),
      'config/read': () => ({ config: { models: [{ name: 'Large', alias: 'mistral-large-latest', displayName: 'Large', thinkingLevels: ['off', 'low', 'medium', 'high'] }], activeModel: null } }),
      'session/start': ({ agentConfig, model, reasoningEffort }) => {
        // The account read starts a throwaway session with no policy: it is not one of Seshboard's.
        const id = (agentConfig as { approvalPolicy?: string }).approvalPolicy ? ids[made++]! : '019a0000-0000-7000-8000-0000000000aa';
        if ((agentConfig as { approvalPolicy?: string }).approvalPolicy) starts.push({ model, reasoningEffort, agentConfig: agentConfig as { cwd?: string; approvalPolicy?: string } });
        return { state: { session: { id, title: null, preview: null, cwd: (agentConfig as { cwd?: string }).cwd ?? '', createdAt: 1, updatedAt: 2, model: 'mistral-large-latest', parentSessionId: null, rootSessionId: id, archivedAt: null, tokenUsage: null }, history: [], turns: [] } };
      },
      'turn/start': ({ sessionId }) => ({ turn: { id: `t-${sessionId}`, sessionId, status: 'in_progress', inputEntryId: 'e1', startedAt: 3, completedAt: null, error: null } }),
    });
    const { client, dataDir } = connect({ vibe: { binary: async () => ({ path: '/fake/vibe', version: '3.2.0', appServer: '/fake/vibe-app-server' }), createAppServer: () => server } });
    const { id: profileId } = await client.call('profiles.add', { name: 'Vibe', color: 'orange', configDir: join(dataDir, 'vibe'), provider: 'vibe' });

    // A queued item with the Vibe profile starts Vibe, with its model, effort and mode.
    const { item } = await client.call('later.add', { draft: { cwd: dataDir, prompt: 'Queued for Vibe', model: 'mistral-large-latest', effort: 'high', permissionMode: 'default', profileId } });
    expect(await client.call('later.start', { id: item.id })).toEqual({ sessionId: ids[0] });
    expect(starts[0]).toMatchObject({ model: 'mistral-large-latest', reasoningEffort: 'high', agentConfig: { cwd: dataDir, approvalPolicy: 'ask' } });

    // A schedule's run too: the same start as New session, through the profile.
    const draft = { cwd: dataDir, prompt: 'Review open pull requests', model: 'mistral-large-latest', permissionMode: 'default' as const, profileId };
    const { schedule } = await client.call('schedules.save', { schedule: { name: 'Review', draft, rule: { kind: 'weekdays', time: '08:00' }, missed: 'run', paused: false } });
    const { run } = await client.call('schedules.runNow', { id: schedule.id });
    expect(run).toMatchObject({ result: 'started', sessionId: ids[1] });
    expect(starts[1]).toMatchObject({ agentConfig: { cwd: dataDir } });
  });

  it('runs a pipeline step with Copilot when the step says so, read-only, with the first Copilot profile', async () => {
    const created: CopilotSessionOptions[] = [];
    const prompts: string[] = [];
    const client: CopilotSdkClient = {
      start: async () => {},
      stop: async () => {},
      getAuthStatus: async () => ({ isAuthenticated: true }),
      listModels: async () => [],
      createSession: async (o) => {
        created.push(o);
        return {
          sessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
          on: () => () => {},
          send: async ({ prompt }) => (prompts.push(prompt), 'm1'),
          abort: async () => {},
          setModel: async () => {},
          disconnect: async () => {},
          rpc: {
            mode: { set: async () => {} },
            commands: { list: async () => ({ commands: [] }), invoke: async () => ({}) },
            mcp: { list: async () => ({ servers: [] }), enable: async () => {}, disable: async () => {}, restartServer: async () => {} },
            skills: { list: async () => ({ skills: [] }) },
            agent: { list: async () => ({ agents: [] }) },
            name: { set: async () => {} },
            history: { listRewindPoints: async () => ({ fileChangeTrackingEnabled: true, points: [] }), previewRewind: async () => ({ available: false, files: [] }), rewind: async () => ({ outcome: 'success', restoredFiles: [] }) },
            queue: { withdrawMessage: async () => ({ removed: false }) },
            tasks: { list: async () => ({ tasks: [] }), cancel: async () => ({ cancelled: false }) },
          },
        };
      },
      resumeSession: () => Promise.reject(new Error('not here')),
    };
    const { client: rpc, dataDir } = connect({ copilot: { createClient: async () => client, binary: async () => ({ path: '/fake/copilot', version: '1.0.125' }) } });
    const step = { kind: 'claude' as const, name: 'Review', provider: 'copilot' as const, readOnly: true, prompt: 'Review this: {{task}}' };
    const { pipeline } = await rpc.call('pipelines.save', { pipeline: { name: 'Copilot review', scope: { kind: 'all' }, steps: [step] } });

    // No Copilot profile yet: the step says how to get one.
    const first = await rpc.call('pipelines.run', { pipelineId: pipeline.id, task: 'the parser', project: dataDir });
    await vi.waitFor(async () => expect((await rpc.call('runs.get', { runId: first.state.run.id })).state?.run.reason).toMatch(/Add a GitHub Copilot profile/));

    const { id: copilotId } = await rpc.call('profiles.add', { name: 'Copilot', color: 'purple', configDir: join(dataDir, 'copilot'), provider: 'copilot' });
    await rpc.call('pipelines.run', { pipelineId: pipeline.id, task: 'the parser', project: dataDir });
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    expect(created[0]).toMatchObject({ workingDirectory: dataDir });
    expect(prompts[0]).toContain('Review this: the parser');

    // A step that names no tool runs on Copilot when the user put the run there (New session on the Copilot profile), with the profile's model default.
    const plain = { kind: 'claude' as const, name: 'Look', model: 'opus', readOnly: true, prompt: 'Look at this: {{task}}' };
    const { pipeline: plainPipeline } = await rpc.call('pipelines.save', { pipeline: { name: 'Plain', scope: { kind: 'all' }, steps: [plain] } });
    await rpc.call('pipelines.run', { pipelineId: plainPipeline.id, task: 'the lexer', project: dataDir, profileId: copilotId, runOn: 'copilot' });
    await vi.waitFor(() => expect(prompts).toHaveLength(2));
    expect(prompts[1]).toContain('Look at this: the lexer');
    expect(created[1]?.model).toBeUndefined();
  });

  it("keeps a run an agent starts under a Copilot session on Claude Code, with a Claude Code profile", async () => {
    const prompts: string[] = [];
    const client: CopilotSdkClient = {
      start: async () => {},
      stop: async () => {},
      getAuthStatus: async () => ({ isAuthenticated: true }),
      listModels: async () => [],
      createSession: async () => ({
        sessionId: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
        on: () => () => {},
        send: async ({ prompt }) => (prompts.push(prompt), 'm1'),
        abort: async () => {},
        setModel: async () => {},
        disconnect: async () => {},
        rpc: {
          mode: { set: async () => {} },
          commands: { list: async () => ({ commands: [] }), invoke: async () => ({}) },
          mcp: { list: async () => ({ servers: [] }), enable: async () => {}, disable: async () => {}, restartServer: async () => {} },
          skills: { list: async () => ({ skills: [] }) },
          agent: { list: async () => ({ agents: [] }) },
          name: { set: async () => {} },
          history: { listRewindPoints: async () => ({ fileChangeTrackingEnabled: true, points: [] }), previewRewind: async () => ({ available: false, files: [] }), rewind: async () => ({ outcome: 'success', result: null }) } as never,
          queue: { withdrawMessage: async () => ({ removed: false }) },
          tasks: { list: async () => ({ tasks: [] }), cancel: async () => ({ cancelled: false }) },
        },
      }),
      resumeSession: () => Promise.reject(new Error('not here')),
    };
    const created: Array<{ cwd?: string }> = [];
    const { client: rpc, dataDir } = connect({ sdk: fakeSdk(created), copilot: { createClient: async () => client, binary: async () => ({ path: '/fake/copilot', version: '1.0.125' }) } });
    const { id: copilotId } = await rpc.call('profiles.add', { name: 'Copilot', color: 'purple', configDir: join(dataDir, 'copilot'), provider: 'copilot' });
    const parent = await rpc.call('session.create', { cwd: dataDir, prompt: 'Hi', profileId: copilotId });
    // Copilot's file for the parent session, so the engine knows it as a session.
    const folder = join(dataDir, 'copilot', 'session-state', parent.sessionId);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'events.jsonl'), [{ type: 'session.start', id: 'e1', timestamp: '2026-10-30T10:00:00.000Z', data: { context: { cwd: dataDir } } }, { type: 'user.message', id: 'u1', timestamp: '2026-10-30T10:00:01.000Z', data: { content: 'Hi' } }].map((e) => JSON.stringify(e)).join('\n'));
    await rpc.call('sessions.refresh', {});
    const { pipeline } = await rpc.call('pipelines.save', { pipeline: { name: 'Look', scope: { kind: 'all' }, steps: [{ kind: 'claude', name: 'Look', readOnly: true, prompt: 'Look at {{task}}' }] } });
    // The agent's run_pipeline, the phone and another computer send no runOn.
    await rpc.call('pipelines.run', { pipelineId: pipeline.id, parentSessionId: parent.sessionId, task: 'the parser' });
    // The step is Claude Code's, on a Claude Code profile, never the parent's Copilot one.
    await vi.waitFor(() => expect(created.some((c) => c.cwd === dataDir)).toBe(true));
    const steps = (await rpc.call('hosts.list', {})).hosts.filter((h) => h.sessionId !== parent.sessionId);
    expect(steps).toHaveLength(1);
    expect(steps[0]!.profileId).not.toBe(copilotId);
    expect(prompts).toEqual(['Hi']);
  });

  it('keeps a Copilot slash command and its answer, which Copilot doesn\'t write, for the next read', async () => {
    const ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
    let emit: (event: CopilotEvent) => void = () => {};
    const client: CopilotSdkClient = {
      start: async () => {},
      stop: async () => {},
      getAuthStatus: async () => ({ isAuthenticated: true }),
      listModels: async () => [],
      createSession: async () => ({
        sessionId: ID,
        on: (handler) => ((emit = handler), () => {}),
        send: async () => 'm1',
        abort: async () => {},
        setModel: async () => {},
        disconnect: async () => {},
        rpc: {
          mode: { set: async () => {} },
          commands: { list: async () => ({ commands: [{ name: 'usage', description: 'Show usage' }] }), invoke: async () => ({ kind: 'completed', message: 'You used 12 premium requests.' }) },
          mcp: { list: async () => ({ servers: [] }), enable: async () => {}, disable: async () => {}, restartServer: async () => {} },
          skills: { list: async () => ({ skills: [] }) },
          agent: { list: async () => ({ agents: [] }) },
          name: { set: async () => {} },
          history: { listRewindPoints: async () => ({ fileChangeTrackingEnabled: true, points: [] }), previewRewind: async () => ({ available: false, files: [] }), rewind: async () => ({ outcome: 'success', restoredFiles: [] }) },
          queue: { withdrawMessage: async () => ({ removed: false }) },
          tasks: { list: async () => ({ tasks: [] }), cancel: async () => ({ cancelled: false }) },
        },
      }),
      resumeSession: () => Promise.reject(new Error('not here')),
    };
    const { client: rpc, dataDir } = connect({ copilot: { createClient: async () => client, binary: async () => ({ path: '/fake/copilot', version: '1.0.125' }) } });
    const copilotHome = join(dataDir, 'copilot');
    const { id: profileId } = await rpc.call('profiles.add', { name: 'Copilot', color: 'purple', configDir: copilotHome, provider: 'copilot' });
    await rpc.call('session.create', { cwd: dataDir, prompt: 'Hi', profileId });
    emit({ type: 'session.idle', data: {} });
    // Copilot's file has the prompt, never the command.
    const folder = join(copilotHome, 'session-state', ID);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'events.jsonl'), [{ type: 'session.start', id: 'e1', timestamp: '2026-10-30T10:00:00.000Z', data: { context: { cwd: dataDir } } }, { type: 'user.message', id: 'u1', timestamp: '2026-10-30T10:00:01.000Z', data: { content: 'Hi' } }].map((e) => JSON.stringify(e)).join('\n') + '\n');
    await rpc.call('session.send', { sessionId: ID, text: '/usage', attachments: [], fork: false });
    await rpc.call('sessions.refresh', {});
    const texts = JSON.stringify((await rpc.call('transcript.get', { sessionId: ID })).messages);
    expect(texts).toContain('/usage');
    expect(texts).toContain('You used 12 premium requests.');
    expect(texts.indexOf('Hi')).toBeLessThan(texts.indexOf('/usage'));
  });

  it('persists app state', async () => {
    const { client } = connect();
    await client.call('appState.set', { key: 'ui.sidebarWidth', value: 280 });
    await expect(client.call('appState.get', { key: 'ui.sidebarWidth' })).resolves.toEqual({ value: 280 });
  });

  it('keeps the queue in order and tells every window when it changes', async () => {
    const { client } = connect();
    const changes: number[] = [];
    client.on('later.changed', ({ items }) => void changes.push(items.length));
    const { item } = await client.call('later.add', { draft: { cwd: PARSER, prompt: 'Speed up the tokenizer', model: 'opus' } });
    const { item: other } = await client.call('later.add', { draft: { cwd: OTHER, prompt: 'Something else' } });
    expect(item).toMatchObject({ position: 0, waitFor: { kind: 'project' } });
    expect(other.position).toBe(1);
    expect((await client.call('later.list', { cwd: PARSER })).items).toEqual([item]);
    expect((await client.call('later.list', {})).items).toHaveLength(2);
    await client.call('later.remove', { id: item.id });
    expect((await client.call('later.list', { cwd: PARSER })).items).toEqual([]);
    // Undo: back in its place, as it was.
    const { id, createdAt, position, waitFor, ...draft } = item;
    await client.call('later.add', { draft, id, createdAt, index: position, waitFor });
    expect((await client.call('later.list', {})).items.map((i) => i.id)).toEqual([item.id, other.id]);
    await client.call('later.reorder', { id: item.id, toIndex: 5 });
    expect((await client.call('later.list', {})).items.map((i) => i.id)).toEqual([other.id, item.id]);
    const { item: updated } = await client.call('later.update', { id: other.id, waitFor: { kind: 'none' } });
    expect(updated.waitFor).toEqual({ kind: 'none' });
    await expect(client.call('later.update', { id: 'gone', waitFor: { kind: 'none' } })).rejects.toThrow(/no longer in the queue/);
    await expect(client.call('later.reorder', { id: 'gone', toIndex: 0 })).rejects.toThrow(/no longer in the queue/);
    await expect(client.call('later.add', { draft: { cwd: PARSER, prompt: '' } })).rejects.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(changes).toEqual([1, 2, 1, 2, 2, 2]);
  });

  it('routes a queued prompt on Auto when it starts, keeps the pick, and counts the routing call in Usage', async () => {
    const created: Array<{ cwd?: string; model?: string; permissionMode?: string }> = [];
    const routed: unknown[] = [];
    const sessions = fakeSdk(created);
    // The routing call answers; the session itself never does.
    const sdk: SdkRuntime = {
      ...sessions,
      query: (args) => {
        if (args.options.model !== 'haiku' || !Array.isArray(args.options.tools)) return sessions.query(args);
        return {
          async *[Symbol.asyncIterator]() {
            for await (const message of args.prompt) routed.push(message.message.content);
            yield {
              type: 'result',
              subtype: 'success',
              is_error: false,
              result: '{"model":"sonnet","reason":"A small, local change."}',
              modelUsage: { 'claude-haiku-4-5': { inputTokens: 1_000, outputTokens: 40, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } },
            };
          },
          close: () => {},
        } as never;
      },
    };
    const { client, dataDir } = connect({ sdk });
    const { item } = await client.call('later.add', { draft: { cwd: dataDir, prompt: 'Make the update check a setting', model: 'auto' } });
    const { sessionId } = await client.call('later.start', { id: item.id });
    // The session opens before Auto has picked, then switches to what it picked.
    expect(created).toEqual([expect.objectContaining({ cwd: dataDir })]);
    expect(created[0]!.model).toBeUndefined();
    for (let tries = 0; !(await client.call('hosts.list', {})).hosts.some((h) => h.sessionId === sessionId && h.model === 'sonnet'); tries++) {
      if (tries > 100) throw new Error('Auto never switched the session to its pick');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    // Only the text went to Haiku.
    expect(routed).toEqual(['<request>\nMake the update check a setting\n</request>']);
    const { autoPick } = await client.call('session.autoPick', { sessionId });
    // Haiku named no effort and the queued prompt set none: Auto starts it at medium.
    expect(autoPick).toMatchObject({ model: 'sonnet', effort: 'medium', reason: 'A small, local change.', tokens: 1_040, allowed: ['haiku', 'sonnet', 'opus'] });
    const usage = await client.call('usage.breakdown', { period: 'day', groupBy: 'model' });
    expect(usage.rows).toContainEqual(expect.objectContaining({ key: 'auto-routing', label: 'Auto routing', model: 'claude-haiku-4-5', autoRouting: { picks: 1 } }));
    expect(usage.totals.tokens.input).toBe(1_000);
  });

  it('stops the background tasks of a session that is archived, so none keeps running where no session shows it', async () => {
    const stopped: string[] = [];
    const base = fakeSdk([]);
    const sdk: SdkRuntime = {
      ...base,
      query: (args) => {
        if (args.options.persistSession === false) return base.query(args);
        return {
          async *[Symbol.asyncIterator]() {
            yield { type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'b1', task_type: 'local_bash', description: 'sleep 30' }], session_id: 's' };
            await new Promise(() => {});
          },
          interrupt: async () => {},
          stopTask: async (taskId: string) => void stopped.push(taskId),
          close: () => {},
          setPermissionMode: async () => {},
          setModel: async () => {},
          supportedCommands: async () => [],
          supportedModels: async () => [],
        } as never;
      },
    };
    const { client, dataDir } = connect({ sdk });
    const { item } = await client.call('later.add', { draft: { cwd: dataDir, prompt: 'Start the dev server' } });
    const { sessionId } = await client.call('later.start', { id: item.id });
    await vi.waitFor(async () => expect((await client.call('hosts.list', {})).hosts.find((h) => h.sessionId === sessionId)?.backgroundTasks).toHaveLength(1));
    await client.call('sessions.setFlags', { sessionId, pinned: true });
    expect(stopped).toEqual([]);
    await client.call('sessions.setFlags', { sessionId, archived: true });
    await vi.waitFor(() => expect(stopped).toEqual(['b1']));
  });

  it('goes on under the new id after /clear: the windows are told, Keep awake moves, and the old id has no host', async () => {
    let clear: () => void = () => {};
    const cleared = new Promise<void>((resolve) => (clear = resolve));
    const base = fakeSdk([]);
    const sdk: SdkRuntime = {
      ...base,
      query: (args) => {
        if (args.options.persistSession === false) return base.query(args);
        return {
          async *[Symbol.asyncIterator]() {
            await cleared;
            yield { type: 'conversation_reset', new_conversation_id: 'not-the-session', trigger: 'clear', session_id: 'x' };
            yield { type: 'system', subtype: 'init', session_id: 'after-clear', cwd: '/w', model: 'opus', permissionMode: 'default' };
            await new Promise(() => {});
          },
          interrupt: async () => {},
          close: () => {},
          setPermissionMode: async () => {},
          setModel: async () => {},
          supportedCommands: async () => [],
          supportedModels: async () => [],
        } as never;
      },
    };
    const { client, dataDir } = connect({ sdk, onKeepAwake: () => {} });
    const moved: Array<{ from: string; to: string }> = [];
    client.on('session.idChanged', (event) => void moved.push(event));
    const { item } = await client.call('later.add', { draft: { cwd: dataDir, prompt: 'Work' } });
    const { sessionId } = await client.call('later.start', { id: item.id });
    await client.call('session.keepAwake', { sessionId, on: true });
    clear();
    await vi.waitFor(() => expect(moved).toEqual([{ from: sessionId, to: 'after-clear' }]));
    const hosts = (await client.call('hosts.list', {})).hosts;
    expect(hosts.map((h) => h.sessionId)).toEqual(['after-clear']);
    expect(hosts[0]?.keepAwake).toBe(true);
    // The old id has no process, so the flag can't be set there any more.
    await expect(client.call('session.keepAwake', { sessionId, on: true })).rejects.toThrow("isn't running here");
  });

  it('still goes on under the new id and tells the windows when moving what the database keeps fails', async () => {
    let clear: () => void = () => {};
    const cleared = new Promise<void>((resolve) => (clear = resolve));
    const base = fakeSdk([]);
    const sdk: SdkRuntime = {
      ...base,
      query: (args) => {
        if (args.options.persistSession === false) return base.query(args);
        return {
          async *[Symbol.asyncIterator]() {
            await cleared;
            yield { type: 'conversation_reset', new_conversation_id: 'not-the-session', trigger: 'clear', session_id: 'x' };
            yield { type: 'system', subtype: 'init', session_id: 'after-clear', cwd: '/w', model: 'opus', permissionMode: 'default' };
            await new Promise(() => {});
          },
          interrupt: async () => {},
          close: () => {},
          setPermissionMode: async () => {},
          setModel: async () => {},
          supportedCommands: async () => [],
          supportedModels: async () => [],
        } as never;
      },
    };
    const { client, dataDir } = connect({ sdk, onKeepAwake: () => {}, spawnPty: async () => () => ({ pid: 999_996_001, onData: () => ({ dispose() {} }), onExit: () => ({ dispose() {} }), write() {}, resize() {}, kill() {} }) });
    const moved: Array<{ from: string; to: string }> = [];
    client.on('session.idChanged', (event) => void moved.push(event));
    const { item } = await client.call('later.add', { draft: { cwd: dataDir, prompt: 'Work' } });
    const { sessionId } = await client.call('later.start', { id: item.id });
    await client.call('terminal.run', { sessionId, cwd: dataDir, command: 'npm run dev' });
    // Something the move touches refuses: the database says no.
    const other = new DatabaseSync(join(dataDir, 'cache.sqlite'));
    other.exec(`INSERT INTO trigger_sessions (session_id, trigger_id, event_id, trigger_name, kind, ref, url, at) VALUES ('${sessionId}', 't', 'e', 'T', 'issue', '#1', 'u', 1); CREATE TRIGGER refuse BEFORE UPDATE ON trigger_sessions BEGIN SELECT RAISE(ABORT, 'refused'); END;`);
    other.close();
    clear();
    await vi.waitFor(() => expect(moved).toEqual([{ from: sessionId, to: 'after-clear' }]));
    const hosts = (await client.call('hosts.list', {})).hosts;
    expect(hosts.map((h) => h.sessionId)).toEqual(['after-clear']);
    // What lives in memory moved all the same.
    expect((await client.call('terminal.list', {})).terminals[0]).toMatchObject({ sessionId: 'after-clear' });
    // The old id has no process, so the flag can't be set there any more.
    await expect(client.call('session.keepAwake', { sessionId, on: true })).rejects.toThrow("isn't running here");
  });

  it('keeps the computer awake while a flagged session works, and lets go when it stops', async () => {
    const awake: boolean[] = [];
    const { client, dataDir } = connect({ sdk: fakeSdk([]), onKeepAwake: (on) => awake.push(on) });
    await expect(client.call('session.keepAwake', { sessionId: SESSION_ID, on: true })).rejects.toThrow("isn't running here");
    const { item } = await client.call('later.add', { draft: { cwd: dataDir, prompt: 'Run the full test suite' } });
    const { sessionId } = await client.call('later.start', { id: item.id });
    await client.call('session.keepAwake', { sessionId, on: true });
    expect(awake).toEqual([true]);
    expect((await client.call('hosts.list', {})).hosts.find((h) => h.sessionId === sessionId)?.keepAwake).toBe(true);
    // Stopping the session ends its process: the flag goes with it.
    await client.call('session.close', { sessionId });
    for (let tries = 0; awake.length < 2; tries++) {
      if (tries > 100) throw new Error('Keep awake never let go');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(awake).toEqual([true, false]);
    expect((await client.call('hosts.list', {})).hosts.find((h) => h.sessionId === sessionId)?.keepAwake).toBeUndefined();
  });

  it('fails a scheduled start whose worktree can\'t be made, instead of recording a session that never runs (#390)', async () => {
    const created: Array<{ cwd?: string }> = [];
    // git runs with the login shell's PATH: this machine's here.
    const { client } = connect({ sdk: fakeSdk(created), path: process.env.PATH ?? '' });
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-schedule-git-')));
    cleanups.push(() => rmSync(repo, { recursive: true, force: true }));
    await git(repo, ['init', '-q', '-b', 'main']);
    await git(repo, ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'first']);
    const save = async (baseRef: `refs/heads/${string}`) =>
      (await client.call('schedules.save', { schedule: { name: `From ${baseRef}`, draft: { cwd: repo, prompt: 'Check the build', workspace: 'worktree', baseRef }, rule: { kind: 'weekdays', time: '08:00' }, missed: 'run', paused: false } })).schedule;

    // A branch that isn't there: Seshboard makes this worktree, git refuses, and the run says so. No session stays behind.
    const { run } = await client.call('schedules.runNow', { id: (await save('refs/heads/no-such-branch')).id });
    expect(run).toMatchObject({ result: 'failed', reason: expect.stringMatching(/^Could not make the worktree/) });
    expect(created).toEqual([]);
    expect((await client.call('hosts.list', {})).hosts.filter((h) => h.state !== 'closed')).toEqual([]);

    // A branch that is there: started, in its new worktree.
    const ok = await client.call('schedules.runNow', { id: (await save('refs/heads/main')).id });
    expect(ok.run).toMatchObject({ result: 'started' });
    await until(async () => created.length === 1);
    expect(created[0]!.cwd).toContain(join('.claude', 'worktrees'));
  });

  it('saves, lists, runs now, pauses, deletes and restores schedules, and tells every window', async () => {
    const created: Array<{ cwd?: string; model?: string; permissionMode?: string }> = [];
    const { client, dataDir } = connect({ sdk: fakeSdk(created) });
    const changes: number[] = [];
    const ran: string[] = [];
    client.on('schedules.changed', ({ schedules }) => changes.push(schedules.length));
    client.on('schedules.ran', ({ runs }) => ran.push(...runs.map((r) => `${r.result}:${r.title}`)));
    const draft = { cwd: dataDir, prompt: 'Review the open pull requests', model: 'opus', permissionMode: 'acceptEdits' as const };
    const { schedule } = await client.call('schedules.save', { schedule: { name: 'Review open pull requests', draft, rule: { kind: 'weekdays', time: '08:00' }, missed: 'run', paused: false } });
    expect(schedule).toMatchObject({ name: 'Review open pull requests', rule: { kind: 'weekdays', time: '08:00' }, paused: false, lastRun: null });
    await expect(client.call('schedules.save', { schedule: { name: 'No days', draft, rule: { kind: 'weekly', days: [], time: '08:00' }, missed: 'run', paused: false } })).rejects.toThrow();

    // Run now: one new session from the draft, as New session starts one.
    const { run } = await client.call('schedules.runNow', { id: schedule.id });
    expect(run).toMatchObject({ result: 'started', missed: false });
    expect(run.title).toMatch(/^Review open pull requests · \w{3} \d{1,2} \w{3}$/);
    expect(created).toEqual([expect.objectContaining({ cwd: dataDir, model: 'opus', permissionMode: 'acceptEdits' })]);
    const listed = await client.call('schedules.list', {});
    expect(listed.schedules[0]!.lastRun).toMatchObject({ result: 'started', sessionId: run.sessionId });
    expect(listed.sessions).toEqual([{ sessionId: run.sessionId, scheduleId: schedule.id }]);

    // While that session works, another run is skipped.
    const again = await client.call('schedules.runNow', { id: schedule.id });
    expect(again.run).toMatchObject({ result: 'skipped', reason: 'the last run was still working' });
    expect(created).toHaveLength(1);

    const { schedule: paused } = await client.call('schedules.setPaused', { id: schedule.id, paused: true });
    expect(paused.paused).toBe(true);
    const before = (await client.call('schedules.list', {})).schedules[0]!;
    await client.call('schedules.delete', { id: schedule.id });
    expect((await client.call('schedules.list', {})).schedules).toEqual([]);
    await client.call('schedules.restore', { schedule: before });
    expect((await client.call('schedules.list', {})).schedules).toEqual([before]);
    await expect(client.call('schedules.setPaused', { id: 'gone', paused: true })).rejects.toThrow(/deleted/);
    for (let tries = 0; ran.length < 2 || changes.length < 6; tries++) {
      if (tries > 100) throw new Error(`windows heard ${changes.length} changes and ${ran.length} runs`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(ran).toEqual([`started:${run.title}`, 'skipped:null']);
  });

  it("starts a session with the plan mode instructions of the project its folder is in, the deepest one, and none outside", async () => {
    const created: Array<{ cwd?: string; planModeInstructions?: string }> = [];
    const { client, dataDir } = connect({ sdk: fakeSdk(created) });
    const inner = join(dataDir, 'pkg');
    mkdirSync(join(inner, 'app'), { recursive: true });
    mkdirSync(join(dataDir, 'docs'), { recursive: true });
    const defaults = { model: null, effort: null, permissionMode: null, workspace: null, baseRef: null, branch: null };
    await client.call('projects.add', { path: dataDir });
    await client.call('projects.add', { path: inner });
    await client.call('projects.setDefaults', { root: dataDir, defaults: { ...defaults, planModeInstructions: 'List the files.' } });
    await client.call('projects.setDefaults', { root: inner, defaults: { ...defaults, planModeInstructions: 'Package rules.' } });
    // A subfolder of a project that isn't a repository takes the project's text.
    await client.call('session.create', { cwd: join(dataDir, 'docs'), prompt: 'Plan it', permissionMode: 'plan' });
    expect(created.at(-1)).toMatchObject({ cwd: join(dataDir, 'docs'), planModeInstructions: 'List the files.' });
    // A project that is itself a subfolder wins over the one above it.
    await client.call('session.create', { cwd: join(inner, 'app'), prompt: 'Plan it', permissionMode: 'plan' });
    expect(created.at(-1)).toMatchObject({ cwd: join(inner, 'app'), planModeInstructions: 'Package rules.' });
    await client.call('projects.setDefaults', { root: inner, defaults: { ...defaults, planModeInstructions: '' } });
    await client.call('projects.setDefaults', { root: dataDir, defaults: { ...defaults, planModeInstructions: '' } });
    await client.call('session.create', { cwd: inner, prompt: 'Plan it', permissionMode: 'plan' });
    expect(created.at(-1)).not.toHaveProperty('planModeInstructions');
  });

  it('pauses the schedules of a project removed from Seshboard, and a run whose folder is gone', async () => {
    const { client, dataDir } = connect({ sdk: fakeSdk([]) });
    const folder = join(dataDir, 'web');
    mkdirSync(folder);
    await client.call('projects.add', { path: folder });
    const save = (cwd: string) => client.call('schedules.save', { schedule: { name: 'Standup summary', draft: { cwd, prompt: 'Write the standup summary' }, rule: { kind: 'daily', time: '09:00' }, missed: 'run', paused: false } });
    const { schedule } = await save(folder);
    // Always allow for agents' starts on another computer in it goes too, so the folder added again asks again.
    const db = new DatabaseSync(join(dataDir, 'cache.sqlite'));
    db.exec(`INSERT INTO remote_start_allows (computer_id, project_root, remote_project_id, project_name, allowed_at) VALUES ('c1', '${folder}', 'p1', 'web', 1), ('c1', '${join(dataDir, 'other')}', 'p2', 'other', 1)`);
    db.exec(`INSERT INTO remote_relay_allows (computer_id, project_root, remote_project_id, project_name, allowed_at) VALUES ('c1', '${folder}', 'p1', 'web', 1), ('c1', '${join(dataDir, 'other')}', 'p2', 'other', 1)`);
    await client.call('projects.remove', { root: folder });
    expect((await client.call('schedules.list', {})).schedules[0]).toMatchObject({ id: schedule.id, paused: true, pausedReason: 'Project removed' });
    expect(db.prepare('SELECT project_root FROM remote_start_allows').all()).toEqual([{ project_root: join(dataDir, 'other') }]);
    expect(db.prepare('SELECT project_root FROM remote_relay_allows').all()).toEqual([{ project_root: join(dataDir, 'other') }]);
    db.close();

    const { schedule: gone } = await save(join(dataDir, 'missing'));
    const { run } = await client.call('schedules.runNow', { id: gone.id });
    expect(run).toMatchObject({ result: 'failed', reason: 'Folder not found' });
    expect((await client.call('schedules.list', {})).schedules.find((s) => s.id === gone.id)).toMatchObject({ paused: true, pausedReason: 'Folder not found' });
  });

  it('starts a queued item the way New session does, and takes it off the queue', async () => {
    const created: Array<{ cwd?: string; model?: string; permissionMode?: string }> = [];
    const { client, dataDir } = connect({ sdk: fakeSdk(created) });
    const { item } = await client.call('later.add', { draft: { cwd: dataDir, prompt: 'Add a yearly overview', model: 'opus', permissionMode: 'acceptEdits' } });
    const { item: next } = await client.call('later.add', { draft: { cwd: dataDir, prompt: 'Then the totals' }, waitFor: { kind: 'item', itemId: item.id } });
    const { sessionId } = await client.call('later.start', { id: item.id });
    expect(sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(created).toEqual([expect.objectContaining({ cwd: dataDir, model: 'opus', permissionMode: 'acceptEdits' })]);
    const after = await client.call('later.list', {});
    expect(after.items.map((i) => i.id)).toEqual([next.id]);
    expect(after.items[0]!.position).toBe(0);
    // The item that waited on it now follows its session.
    expect(after.started).toEqual([{ itemId: item.id, sessionId }]);
    await expect(client.call('later.start', { id: item.id })).rejects.toThrow(/no longer in the queue/);
    // Started from New session after an edit: the item that waited on it follows that session too.
    const { item: edited } = await client.call('later.add', { draft: { cwd: dataDir, prompt: 'Edited first' } });
    const { item: follower } = await client.call('later.add', { draft: { cwd: dataDir, prompt: 'After the edit' }, waitFor: { kind: 'item', itemId: edited.id } });
    await client.call('later.remove', { id: edited.id, startedAs: 'session-from-new-session' });
    expect((await client.call('later.list', {})).started).toContainEqual({ itemId: edited.id, sessionId: 'session-from-new-session' });
    await client.call('later.remove', { id: follower.id });
    // A folder that is gone fails like New session, and the item stays queued.
    const { item: missing } = await client.call('later.add', { draft: { cwd: join(dataDir, 'gone'), prompt: 'Nowhere' } });
    await expect(client.call('later.start', { id: missing.id })).rejects.toThrow(/Folder not found/);
    expect((await client.call('later.list', {})).items.map((i) => i.id)).toEqual([next.id, missing.id]);
  });

  it('lists what a session may reach, takes a site back from its project, and tells the windows', async () => {
    const source = (dataDir: string): SessionSource => ({ ...fakeSource, list: async () => [{ sessionId: SESSION_ID, summary: 'Refactor parser', lastModified: 42, cwd: join(dataDir, 'shop') }] });
    const { client, dataDir } = connect({ source });
    const folder = join(dataDir, 'shop');
    mkdirSync(folder);
    writeFileSync(join(dataDir, 'claude', 'settings.json'), JSON.stringify({ permissions: { additionalDirectories: [join(dataDir, 'docs')] } }));
    await client.call('projects.add', { path: folder });
    await until(async () => (await client.call('sessions.list', {})).sessions.length === 1);
    const changed: Array<string | null> = [];
    client.on('session.accessChanged', ({ sessionId }) => changed.push(sessionId));
    const [site, other] = ['https://app.example.com', 'https://docs.example.com'];
    await client.call('projects.setDefaults', { root: folder, defaults: { ...ProjectDefaults.parse({}), browserSites: [site, other], browserScriptSites: [site] } });
    await until(async () => changed.length === 1);
    const read = () => client.call('session.access', { sessionId: SESSION_ID, cwd: folder });
    expect(await read()).toEqual({
      folders: [{ path: join(dataDir, 'docs'), can: 'folder', from: 'user' }],
      rules: [],
      live: false,
      inProject: true,
      sites: [{ site, kind: 'site', from: 'project' }, { site: other, kind: 'site', from: 'project' }, { site, kind: 'scripts', from: 'project' }],
      browser: false,
      sandbox: false,
    });
    // Only the kind you take back goes, and only from where it was allowed.
    await client.call('session.access.removeSite', { sessionId: SESSION_ID, site: { site, kind: 'scripts', from: 'session' } });
    await client.call('session.access.removeSite', { sessionId: SESSION_ID, site: { site, kind: 'site', from: 'project' } });
    expect((await read()).sites).toEqual([{ site: other, kind: 'site', from: 'project' }, { site, kind: 'scripts', from: 'project' }]);
    await until(async () => changed.length === 2);
    expect(changed).toEqual([null, null]);
  });

  it('adds a folder to a session or its project, moves it between them, and removes it', async () => {
    const source = (dataDir: string): SessionSource => ({ ...fakeSource, list: async () => [{ sessionId: SESSION_ID, summary: 'Refactor parser', lastModified: 42, cwd: join(dataDir, 'shop') }] });
    const { client, dataDir } = connect({ source });
    const [cwd, docs] = [join(dataDir, 'shop'), join(dataDir, 'docs')];
    for (const dir of [cwd, docs, join(cwd, 'src')]) mkdirSync(dir);
    await until(async () => (await client.call('sessions.list', {})).sessions.length === 1);
    const at = { sessionId: SESSION_ID, cwd };
    const read = async (sessionId = SESSION_ID) => (await client.call('session.access', { sessionId, cwd })).folders;
    const row = (added: 'session' | 'project') => [{ path: docs, can: 'folder', from: 'added', added }];
    // Outside an added project there is only the session to add it to.
    expect((await client.call('session.access', at)).inProject).toBe(false);
    await expect(client.call('session.access.addFolder', { ...at, path: docs, scope: 'project' })).rejects.toThrow('not in a project');
    await client.call('projects.add', { path: cwd });
    const changed: Array<string | null> = [];
    client.on('session.accessChanged', ({ sessionId }) => changed.push(sessionId));
    await client.call('session.access.addFolder', { ...at, path: `${docs}${sep}`, scope: 'session' });
    expect([await read(), await read('another-session')]).toEqual([row('session'), []]);
    await client.call('session.access.addFolder', { ...at, path: docs, scope: 'project' });
    // Adding it to the session again changes nothing: its project has it.
    await client.call('session.access.addFolder', { ...at, path: docs, scope: 'session' });
    expect([await read(), await read('another-session')]).toEqual([row('project'), row('project')]);
    await client.call('session.access.removeFolder', { ...at, path: docs, scope: 'project' });
    expect(await read()).toEqual([]);
    await until(async () => changed.length === 3);
    expect(changed).toEqual([SESSION_ID, null, null]);
    for (const [path, why] of [[join(dataDir, 'gone'), 'does not exist'], [join(cwd, 'src'), 'already works in'], [parse(cwd).root, 'whole disk']] as const) {
      await expect(client.call('session.access.addFolder', { ...at, path, scope: 'session' })).rejects.toThrow(why);
    }
    // The project's folders go with it.
    await client.call('session.access.addFolder', { ...at, path: docs, scope: 'project' });
    await client.call('projects.remove', { root: cwd });
    await client.call('projects.add', { path: cwd });
    expect(await read()).toEqual([]);
    // In a terminal it never got them, so the panel doesn't say it has them.
    await client.call('session.access.addFolder', { ...at, path: docs, scope: 'session' });
    const registry = join(dataDir, 'claude', 'sessions');
    mkdirSync(registry, { recursive: true });
    writeFileSync(join(registry, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: SESSION_ID, cwd, status: 'idle' }));
    await client.call('sessions.refresh', {});
    expect(await read()).toEqual([]);
  });

  it('gives a running session the folders of the project it is in, also when that changes', async () => {
    const sent: string[][] = [];
    const base = fakeSdk([]);
    let refuse = false;
    const sdk: SdkRuntime = {
      ...base,
      query: (args) =>
        Object.assign(base.query(args), {
          async *[Symbol.asyncIterator]() {
            yield { type: 'system', subtype: 'init', session_id: args.options.sessionId, cwd: args.options.cwd, model: 'opus', permissionMode: 'default', tools: [], slash_commands: [] };
            await new Promise(() => {});
          },
          listPermissionRules: async () => ({ state: { rules: [{ rule: 'WebFetch', behavior: 'deny', source: 'policySettings' }] } }),
          applyFlagSettings: async (settings: { permissions?: { additionalDirectories: string[] } }) => {
            if (refuse) throw new Error('bad settings');
            if (settings.permissions) sent.push(settings.permissions.additionalDirectories);
          },
        }) as never,
    };
    const { client, dataDir } = connect({ sdk });
    // The real path, as git writes it in a worktree.
    const home = realpathSync.native(dataDir);
    const [repo, cwd, a, b, c, tree] = [join(home, 'repo'), join(home, 'repo', 'app'), join(home, 'a'), join(home, 'b'), join(home, 'c'), join(home, 'tree')];
    for (const dir of [repo, cwd, a, b, c]) mkdirSync(dir);
    execFileSync('git', ['init', '-q'], { cwd: repo });
    for (const path of [repo, cwd]) await client.call('projects.add', { path });
    // The deepest project counts, before the session is in any list as after.
    await client.call('session.access.addFolder', { sessionId: 'none', cwd: repo, path: a, scope: 'project' });
    await client.call('session.access.addFolder', { sessionId: 'none', cwd, path: b, scope: 'project' });
    const { sessionId } = await client.call('session.create', { cwd, prompt: 'Hello' });
    const at = { sessionId, cwd };
    const paths = async () => (await client.call('session.access', at)).folders?.map((f) => f.path);
    await until(async () => sent.length === 1);
    // Claude Code lists the sessions Seshboard runs too: this one still has them. Adding its project again changes nothing.
    const registry = join(dataDir, 'claude', 'sessions');
    mkdirSync(registry, { recursive: true });
    writeFileSync(join(registry, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId, cwd, status: 'idle' }));
    await client.call('sessions.refresh', {});
    await client.call('projects.add', { path: cwd });
    expect([sent, await paths()]).toEqual([[[b]], [b]]);
    // Its rules are the ones it says it has, your organisation's too.
    await until(async () => (await client.call('session.access', at)).live);
    expect((await client.call('session.access', at)).rules).toEqual([{ rule: 'WebFetch', behavior: 'deny', from: 'managed', ignored: false }]);
    // Its project goes: it is in the one above now, with that one's folders, and an open panel reads that.
    const changed: Array<string | null> = [];
    client.on('session.accessChanged', ({ sessionId: about }) => changed.push(about));
    await client.call('projects.remove', { root: cwd });
    await until(async () => sent.length === 2 && changed.length > 0);
    expect(changed).toEqual([null]);
    expect([sent[1], await paths()]).toEqual([[a], [a]]);
    // Refused by the session: an add isn't kept, and what you removed is back.
    await client.call('session.access.addFolder', { ...at, path: b, scope: 'session' });
    expect(sent[2]).toEqual([a, b]);
    refuse = true;
    await expect(client.call('session.access.addFolder', { ...at, path: c, scope: 'project' })).rejects.toThrow('bad settings');
    // What was there before a refused add stays, also when it was the session's own.
    for (const path of [a, b]) await expect(client.call('session.access.addFolder', { ...at, path, scope: 'project' })).rejects.toThrow('bad settings');
    // A worktree outside the repository is in its project all the same.
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd: repo });
    git('commit', '-q', '--allow-empty', '-m', 'one');
    git('worktree', 'add', '-q', tree);
    expect(await client.call('session.access', { sessionId: 'none', cwd: tree })).toMatchObject({ inProject: true, folders: [{ path: a, added: 'project' }] });
    expect((await client.call('session.access', at)).folders).toMatchObject([{ path: a, added: 'project' }, { path: b, added: 'session' }]);
    await expect(client.call('session.access.removeFolder', { ...at, path: a, scope: 'project' })).rejects.toThrow('bad settings');
    expect(await paths()).toEqual([a, b]);
  });

  it('starts every Claude Code session with the fallback model of its project, else its profile, else the global one', async () => {
    const created: Array<{ cwd?: string; model?: string; fallbackModel?: string }> = [];
    const { engine, client, dataDir } = connect({ sdk: fakeSdk(created) });
    const folder = join(dataDir, 'shop');
    const workHome = join(dataDir, 'work-claude');
    mkdirSync(folder);
    mkdirSync(workHome);
    await client.call('projects.add', { path: folder });
    const start = async (extra: { model?: string; profileId?: string } = {}) => {
      created.length = 0;
      await client.call('session.create', { cwd: folder, prompt: 'Hello', ...extra });
      return created.at(-1)?.fallbackModel;
    };
    const none = ProjectDefaults.parse({});
    // Off by default.
    expect(await start()).toBeUndefined();
    // Settings › General, for a folder without defaults of its own.
    engine.setGlobalFallbackModel('haiku');
    expect(await start()).toBe('haiku');
    // A profile's wins over the global one; a session started on that profile (a profile switch) gets it.
    const { id: work } = await client.call('profiles.add', { name: 'Work', color: 'blue', configDir: workHome });
    await client.call('profiles.setDefaults', { id: work, defaults: ProfileDefaults.parse({ fallbackModel: 'sonnet' }) });
    expect(await start()).toBe('haiku');
    expect(await start({ profileId: work })).toBe('sonnet');
    // The project's wins over its profile's, found by the folder's root.
    await client.call('projects.setDefaults', { root: folder, defaults: { ...none, fallbackModel: 'opus' } });
    expect(await start({ profileId: work })).toBe('opus');
    // Or it skips the profile's for the global one.
    await client.call('projects.setDefaults', { root: folder, defaults: { ...none, globalFallbackModel: true } });
    expect(await start({ profileId: work })).toBe('haiku');
    // A fallback that is the session's own model is left out.
    expect(await start({ profileId: work, model: 'haiku' })).toBeUndefined();
    // Off again.
    engine.setGlobalFallbackModel(null);
    expect(await start({ profileId: work })).toBeUndefined();
  });

  it('cleans up finished worktrees, keeps the ones something uses, and makes a removed one again for its session', async () => {
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-cleanup-')));
    cleanups.push(() => rmSync(repo, { recursive: true, force: true }));
    const old = new Date(Date.now() - 30 * 86_400_000);
    const run = (...args: string[]) => git(repo, args, { env: { GIT_AUTHOR_DATE: old.toISOString(), GIT_COMMITTER_DATE: old.toISOString() } });
    const wt = (name: string) => join(repo, '.claude', 'worktrees', name);
    await run('init', '-q', '-b', 'main');
    await run('config', 'user.email', 'test@example.com');
    await run('config', 'user.name', 'Test');
    writeFileSync(join(repo, '.gitignore'), '.claude/\n');
    await run('add', '.');
    await run('commit', '-qm', 'initial');
    for (const name of ['done', 'pinned', 'queued', 'scheduled', 'project']) {
      await run('worktree', 'add', '-q', '-b', `worktree-${name}`, wt(name));
      utimesSync(wt(name), old, old);
    }
    const sessionIn = (id: string, name: string) => ({ sessionId: id, summary: name, lastModified: old.getTime(), cwd: wt(name), gitBranch: `worktree-${name}` });
    const DONE = '11111111-1111-4111-8111-111111111111';
    const PINNED = '22222222-2222-4222-8222-222222222222';
    const source: SessionSource = { ...fakeSource, list: async () => [sessionIn(DONE, 'done'), sessionIn(PINNED, 'pinned')] };
    const { client } = connect({ path: process.env.PATH ?? '', source });
    await until(async () => (await client.call('sessions.list', {})).sessions.length === 2);
    await client.call('projects.add', { path: repo });
    await client.call('sessions.setFlags', { sessionId: PINNED, pinned: true });
    await client.call('later.add', { draft: { cwd: wt('queued'), prompt: 'Later' } });
    await client.call('schedules.save', { schedule: { name: 'S', draft: { cwd: wt('scheduled'), prompt: 'x' }, rule: { kind: 'weekdays', time: '08:00' }, missed: 'skip', paused: true } });

    expect(await client.call('worktreeCleanup.get', {})).toMatchObject({ settings: { enabled: false }, next: null, running: false });
    const codes = (items: Array<{ name: string; result: string; code: string | null }>) => Object.fromEntries(items.map((i) => [i.name, i.code ?? i.result]));
    expect(codes((await client.call('worktreeCleanup.preview', {})).items)).toEqual({ done: 'would', pinned: 'PINNED', queued: 'QUEUED', scheduled: 'SCHEDULE', project: 'would' });
    await client.call('projects.setDefaults', { root: repo, defaults: { ...(await client.call('projects.list', {})).projects[0]!.defaults, keepWorktrees: true } });
    // A save that doesn't name it (the defaults editor) keeps it.
    const { keepWorktrees: _named, ...without } = (await client.call('projects.list', {})).projects[0]!.defaults;
    await client.call('projects.setDefaults', { root: repo, defaults: without });
    expect((await client.call('worktreeCleanup.preview', {})).projects).toEqual([{ root: repo, project: basename(repo), reason: 'Turned off for this project' }]);
    await client.call('projects.setDefaults', { root: repo, defaults: { ...without, keepWorktrees: false } });

    const { run: cleaned } = await client.call('worktreeCleanup.runNow', {});
    expect(cleaned.removed).toBe(2);
    expect([existsSync(wt('done')), existsSync(wt('pinned')), existsSync(wt('queued')), existsSync(wt('scheduled'))]).toEqual([false, true, true, true]);
    expect((await client.call('worktreeCleanup.history', {})).runs).toEqual([cleaned]);

    expect(await client.call('worktrees.gone', { sessionId: PINNED })).toEqual({ gone: null });
    expect(await client.call('worktrees.gone', { sessionId: DONE })).toEqual({ gone: { path: wt('done'), name: 'done', root: repo, again: { branch: 'worktree-done', from: 'branch' } } });
    expect(await client.call('worktrees.makeAgain', { sessionId: DONE })).toEqual({ path: wt('done'), branch: 'worktree-done' });
    expect(existsSync(join(wt('done'), '.gitignore'))).toBe(true);
    expect(await client.call('worktrees.gone', { sessionId: DONE })).toEqual({ gone: null });
    await expect(client.call('worktrees.makeAgain', { sessionId: DONE })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  }, 60_000);

  it('starts a queued worktree from a saved branch, and lets Claude Code make the others', async () => {
    const created: Array<{ cwd?: string; worktree?: string | null }> = [];
    const { client } = connect({ sdk: fakeSdk(created), path: process.env.PATH ?? '' });
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-base-')));
    cleanups.push(() => rmSync(repo, { recursive: true, force: true }));
    const run = (...args: string[]) => git(repo, args);
    await run('init', '-q', '-b', 'main');
    await run('config', 'user.email', 'test@example.com');
    await run('config', 'user.name', 'Test');
    writeFileSync(join(repo, 'a.txt'), 'one\n');
    await run('add', '.');
    await run('commit', '-qm', 'initial');
    await run('switch', '-qc', 'dev');
    await run('commit', '-q', '--allow-empty', '-m', 'on dev');
    await run('switch', '-q', 'main');

    // A queued item keeps the branch as a ref; starting it makes the worktree from that branch.
    const { item } = await client.call('later.add', { draft: { cwd: repo, prompt: 'hi', workspace: 'worktree', baseRef: 'refs/heads/dev' } });
    await client.call('later.start', { id: item.id });
    // The session opens first; Claude Code starts once git has made the worktree.
    await until(async () => created.length === 1);
    const made = created.at(-1)!;
    expect(made.worktree).toBeUndefined();
    expect(made.cwd).toMatch(/[\\/]\.claude[\\/]worktrees[\\/][^\\/]+$/);
    expect((await git(made.cwd!, ['rev-parse', 'HEAD^{commit}'])).trim()).toBe((await run('rev-parse', 'dev')).trim());
    expect((await git(made.cwd!, ['symbolic-ref', '--short', 'HEAD'])).trim()).toMatch(/^worktree-/);

    // Claude Code still makes the worktrees it can.
    const { item: fromHead } = await client.call('later.add', { draft: { cwd: repo, prompt: 'hi', workspace: 'worktree', baseRef: 'head' } });
    await client.call('later.start', { id: fromHead.id });
    expect(created.at(-1)).toMatchObject({ cwd: repo, worktree: expect.any(String) });

    await expect(client.call('later.add', { draft: { cwd: repo, prompt: 'hi', workspace: 'worktree', baseRef: 'dev' as never } })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    expect((await client.call('git.branches', { cwd: repo })).remoteBranches).toEqual([]);
  });

  it('takes a file as neither a project folder nor a session folder', async () => {
    const created: Array<{ cwd?: string }> = [];
    const { client, dataDir } = connect({ sdk: fakeSdk(created) });
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-file-')));
    cleanups.push(() => rmSync(repo, { recursive: true, force: true }));
    await git(repo, ['init', '-q', '-b', 'main']);
    const file = join(repo, 'package.json');
    writeFileSync(file, '{}\n');
    expect(await client.call('projects.inspect', { path: file })).toMatchObject({ path: file, exists: false, isFile: true, isGitRepo: false });
    expect(await client.call('projects.inspect', { path: repo })).toMatchObject({ exists: true, isGitRepo: true });
    expect(await client.call('projects.inspect', { path: repo })).not.toHaveProperty('isFile');
    // A path under a file (ENOTDIR) is just missing.
    expect(await client.call('projects.inspect', { path: join(file, 'src') })).toMatchObject({ exists: false, isGitRepo: false });
    await expect(client.call('session.create', { cwd: file, prompt: 'hi' })).rejects.toMatchObject({ code: 'NOT_A_FOLDER', message: `That is a file, not a folder: ${file}` });
    await expect(client.call('session.create', { cwd: join(file, 'src'), prompt: 'hi' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(client.call('session.create', { cwd: join(dataDir, 'gone'), prompt: 'hi' })).rejects.toThrow(/Folder not found/);
    expect(created).toEqual([]);
  });

  it('pushes log events to attached clients', async () => {
    const { client, engine } = connect();
    const seen: LogEntry[] = [];
    client.on('engine.log', (entry) => seen.push(entry));
    engine.log('info', 'hello');
    await client.call('system.ping', { sentAt: 0 });
    expect(seen.filter((e) => e.level === 'info').map((e) => e.message)).toEqual(['hello']);
  });

  it('lists sessions once the first scan completes', async () => {
    const { client } = connect();
    const changed = new Promise((resolve) => client.on('sessions.changed', resolve));
    await changed;
    const snapshot = await client.call('sessions.list', {});
    expect(snapshot.complete).toBe(true);
    expect(snapshot.sessions).toMatchObject([{ id: SESSION_ID, title: 'Refactor parser', projectRoot: PARSER }]);
    expect(snapshot.live).toEqual([]);
  });

  it('lists your projects and offers folders that only have sessions', async () => {
    const { client, dataDir } = connect();
    await new Promise((resolve) => client.on('sessions.changed', resolve));
    expect((await client.call('projects.list', {})).projects).toMatchObject([{ root: PARSER, added: false, sessionCount: 1, order: null }]);
    await client.call('projects.add', { path: dataDir });
    await client.call('projects.setDefaults', { root: dataDir, defaults: { model: 'haiku', effort: null, permissionMode: 'plan', workspace: null, baseRef: null, branch: null } });
    expect((await client.call('projects.list', {})).projects).toMatchObject([
      { root: dataDir, added: true, order: 0, defaults: { model: 'haiku', permissionMode: 'plan' } },
      { root: PARSER, added: false },
    ]);
    await expect(client.call('projects.setDefaults', { root: PARSER, defaults: {} })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    // The orchestrator's instructions have their own editor: a save of the other defaults keeps them, an empty text removes them.
    const defaultsOf = async () => (await client.call('projects.list', {})).projects.find((p) => p.root === dataDir)!.defaults;
    await client.call('projects.setDefaults', { root: dataDir, defaults: { ...(await defaultsOf()), orchestratorInstructions: '  Branch from dev.  ' } });
    await client.call('projects.setDefaults', { root: dataDir, defaults: { model: 'sonnet', effort: null, permissionMode: null, workspace: null, baseRef: null, branch: null } });
    expect(await defaultsOf()).toMatchObject({ model: 'sonnet', orchestratorInstructions: 'Branch from dev.' });
    await client.call('projects.setDefaults', { root: dataDir, defaults: { ...(await defaultsOf()), orchestratorInstructions: '' } });
    expect(await defaultsOf()).not.toHaveProperty('orchestratorInstructions');
    // Plan mode's instructions work the same way, apart from the orchestrator's.
    await client.call('projects.setDefaults', { root: dataDir, defaults: { ...(await defaultsOf()), planModeInstructions: '  List the files.  ' } });
    await client.call('projects.setDefaults', { root: dataDir, defaults: { model: 'haiku', effort: null, permissionMode: null, workspace: null, baseRef: null, branch: null } });
    expect(await defaultsOf()).toMatchObject({ model: 'haiku', planModeInstructions: 'List the files.' });
    await client.call('projects.setDefaults', { root: dataDir, defaults: { ...(await defaultsOf()), planModeInstructions: '' } });
    expect(await defaultsOf()).not.toHaveProperty('planModeInstructions');
    // The browser's sites too (Save as project default doesn't name them), and an empty list clears one without the other.
    const site = 'https://app.example.com';
    await client.call('projects.setDefaults', { root: dataDir, defaults: { ...(await defaultsOf()), browserSites: [site], browserScriptSites: [site] } });
    await client.call('projects.setDefaults', { root: dataDir, defaults: { model: 'opus', effort: null, permissionMode: null, workspace: null, baseRef: null, branch: null } });
    expect(await defaultsOf()).toMatchObject({ model: 'opus', browserSites: [site], browserScriptSites: [site] });
    await client.call('projects.setDefaults', { root: dataDir, defaults: { model: 'opus', browserSites: [] } });
    expect(await defaultsOf()).toMatchObject({ browserSites: [], browserScriptSites: [site] });
    // No session is an orchestrator yet.
    expect(await client.call('orchestrator.list', {})).toEqual({ orchestrators: [], started: [], links: [] });
    await client.call('projects.remove', { root: dataDir });
    expect((await client.call('projects.list', {})).projects.map((p) => p.root)).toEqual([PARSER]);
  });

  it('streams a watched transcript to the caller', async () => {
    const { client } = connect();
    const update = new Promise<TranscriptUpdate>((resolve) => client.on('transcript.updated', resolve));
    await client.call('transcript.watch', { sessionId: SESSION_ID });
    const first = await update;
    expect(first.mode).toBe('replace');
    expect(first.messages.map((m) => m.blocks[0])).toEqual([
      { type: 'text', text: 'Refactor the parser' },
      { type: 'text', text: 'Done.' },
    ]);
    await client.call('transcript.unwatch', { sessionId: SESSION_ID });
  });

  it('answers a question about the session and keeps it in a thread, with nothing added to the transcript or the session file', async () => {
    const created: Array<{ cwd?: string }> = [];
    // A folder that is there: a session whose folder is gone would move first (and say so in its transcript).
    const folder = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-ask-')));
    cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
    const source: SessionSource = { ...fakeSource, list: async () => [{ sessionId: SESSION_ID, summary: 'Refactor parser', lastModified: 42, cwd: folder }] };
    const { client, projectDir } = connect({ sdk: fakeSdk(created), source });
    await new Promise((resolve) => client.on('sessions.changed', resolve));
    const file = join(projectDir, `${SESSION_ID}.jsonl`);
    const before = readFileSync(file, 'utf8');
    const events: AskEvent[] = [];
    client.on('session.ask', (event) => events.push(event));
    const tokens: string[][] = [];
    client.on('usage.tokens', (event) => tokens.push(event.profileIds));

    const { threadId, id } = await client.call('session.ask', { sessionId: SESSION_ID, question: 'Which flag?' });
    await expect.poll(() => events.some((e) => e.id === id && e.done)).toBe(true);
    expect(events).toEqual([
      { sessionId: SESSION_ID, threadId, id, delta: 'It was --cleanStart (Which flag?)' },
      { sessionId: SESSION_ID, threadId, id, done: true, answer: 'It was --cleanStart (Which flag?)' },
    ]);
    // Answered by a short-lived fork in the session's folder; the session itself wasn't started.
    expect(created).toEqual([{ cwd: folder, model: undefined, permissionMode: 'default' }]);
    expect((await client.call('hosts.list', {})).hosts).toEqual([]);
    const { threads } = await client.call('session.askThreads', { sessionId: SESSION_ID });
    expect(threads).toMatchObject([{ id: threadId, title: 'Which flag?', items: [{ id, question: 'Which flag?', answer: 'It was --cleanStart (Which flag?)' }] }]);
    // Its tokens count in Usage.
    expect(tokens.length).toBeGreaterThan(0);

    const { messages } = await client.call('transcript.get', { sessionId: SESSION_ID });
    expect(messages.map((m) => m.uuid)).toEqual(['u1', 'a1']);
    expect(readFileSync(file, 'utf8')).toBe(before);
    await expect(client.call('session.ask', { sessionId: SESSION_ID, question: '   ' })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });

  it('keeps a trigger\'s history: who saved each version, none for a switch, restore keeps its pause and copy link, and Undo of a delete brings it back', async () => {
    const { client, dataDir } = connect();
    const draft = { projectRoot: dataDir, name: 'Issues', source: { kind: 'issues' as const, label: 'seshboard' }, prompt: 'Fix {{event.title}}', paused: true };
    const { trigger } = await client.call('triggers.save', { trigger: draft });
    await client.call('triggers.save', { trigger: { ...draft, id: trigger.id, name: 'By an agent' }, by: 'agent' });
    await client.call('triggers.save', { trigger: { ...draft, id: trigger.id, name: 'By an agent' } });
    await client.call('triggers.setPriority', { id: trigger.id, priority: 'high' });
    await client.call('triggers.setPaused', { id: trigger.id, paused: true });
    const { versions } = await client.call('triggers.history', { id: trigger.id });
    // The same save again made nothing; the switch and the priority made nothing.
    expect(versions.map((v) => [v.by, v.trigger.name])).toEqual([['agent', 'By an agent'], ['you', 'Issues']]);

    // A restore puts its fields back, as a new version, and leaves the pause and the copy link as they are now.
    const copied = { triggerId: 'original', at: 5 };
    const { trigger: copy } = await client.call('triggers.save', { trigger: { ...draft, id: trigger.id, name: 'A copy', paused: false, copiedFrom: copied } });
    await client.call('triggers.setPaused', { id: copy.id, paused: true });
    await client.call('triggers.save', { trigger: { ...draft, id: trigger.id, name: 'Not a copy', paused: true, copiedFrom: null } });
    const asCopy = (await client.call('triggers.history', { id: trigger.id })).versions.find((v) => v.trigger.name === 'A copy')!;
    expect(asCopy.trigger).toMatchObject({ copiedFrom: copied });
    await client.call('triggers.setPriority', { id: trigger.id, priority: 'low' });
    const { trigger: restored } = await client.call('triggers.restoreVersion', { id: trigger.id, versionId: asCopy.id });
    expect(restored).toMatchObject({ name: 'A copy', paused: true, priority: 'low', copiedFrom: null });
    const after = (await client.call('triggers.history', { id: trigger.id })).versions;
    expect(after[0]).toMatchObject({ by: 'restore', trigger: { name: 'A copy', copiedFrom: null } });
    expect(after).toHaveLength(5);
    // Restoring what is already there makes nothing; a version that is gone, or another trigger's, is refused.
    await client.call('triggers.restoreVersion', { id: trigger.id, versionId: after[0]!.id });
    expect((await client.call('triggers.history', { id: trigger.id })).versions).toHaveLength(5);
    await expect(client.call('triggers.restoreVersion', { id: trigger.id, versionId: 'gone' })).rejects.toThrow(/gone/);
    const { trigger: other } = await client.call('triggers.save', { trigger: { ...draft, name: 'Other' } });
    await expect(client.call('triggers.restoreVersion', { id: other.id, versionId: after[0]!.id })).rejects.toThrow(/another trigger/);
    await expect(client.call('triggers.restoreVersion', { id: 'gone', versionId: after[0]!.id })).rejects.toThrow(/deleted/);

    // Deleted, its history goes; Undo brings it back with it.
    const deleted = await client.call('triggers.delete', { id: trigger.id });
    expect((await client.call('triggers.history', { id: trigger.id })).versions).toEqual([]);
    await client.call('triggers.restore', { trigger: deleted.trigger!, events: deleted.events });
    expect((await client.call('triggers.history', { id: trigger.id })).versions.map((v) => v.id)).toEqual(after.map((v) => v.id));
    expect((await client.call('triggers.history', { id: other.id })).versions).toHaveLength(1);

    // Undo of deleting many at once keeps every one's history, also past the 20 a window may ask for.
    const many = await Promise.all(Array.from({ length: 25 }, (_, i) => client.call('triggers.save', { trigger: { ...draft, name: `Many ${i}` } })));
    const removed = [];
    for (const { trigger: t } of many) removed.push(await client.call('triggers.delete', { id: t.id }));
    for (const r of removed) await client.call('triggers.restore', { trigger: r.trigger!, events: r.events });
    for (const { trigger: t } of many) expect((await client.call('triggers.history', { id: t.id })).versions).toHaveLength(1);
  });

  it('restores a version into the trigger\'s folder and priority as they are now, also one that carries others', async () => {
    const { client, dataDir } = connect();
    const draft = { projectRoot: dataDir, name: 'Issues', source: { kind: 'issues' as const, label: 'seshboard' }, prompt: 'Fix {{event.title}}', paused: true };
    const { trigger } = await client.call('triggers.save', { trigger: draft });
    await client.call('triggers.setPriority', { id: trigger.id, priority: 'low' });
    const [first] = (await client.call('triggers.history', { id: trigger.id })).versions;
    // A version as a backup or an older build may have kept it: another folder, a priority.
    const elsewhere = join(dataDir, 'elsewhere');
    mkdirSync(elsewhere);
    const db = new DatabaseSync(join(dataDir, 'cache.sqlite'));
    db.prepare('INSERT INTO trigger_versions (id, trigger_id, at, made_by, trigger_json) VALUES (?, ?, ?, ?, ?)').run('v-old', trigger.id, 1, 'import', JSON.stringify({ ...first!.trigger, name: 'From elsewhere', projectRoot: elsewhere, priority: 'high' }));
    db.close();
    const { trigger: restored } = await client.call('triggers.restoreVersion', { id: trigger.id, versionId: 'v-old' });
    expect(restored).toMatchObject({ name: 'From elsewhere', projectRoot: dataDir, priority: 'low' });
  });

  it('says what a trigger\'s starts of the last 30 days became: one outcome per item over its retries, deleted sessions left out', async () => {
    const { client, dataDir } = connect();
    const changed = new Promise((resolve) => client.on('sessions.changed', resolve));
    await changed;
    const draft = { projectRoot: dataDir, name: 'Issues', source: { kind: 'issues' as const, label: 'seshboard' }, prompt: 'Fix {{event.title}}', paused: true };
    const { trigger } = await client.call('triggers.save', { trigger: draft });
    const now = Date.now();
    const day = 86_400_000;
    const db = new DatabaseSync(join(dataDir, 'cache.sqlite'));
    const link = db.prepare("INSERT INTO trigger_sessions (session_id, trigger_id, event_id, trigger_name, kind, ref, url, at) VALUES (?, ?, ?, 'Issues', 'issue', '#1', '', ?)");
    // The session on disk merged its pull request; another trigger's line and one from 40 days ago don't count.
    link.run(SESSION_ID, trigger.id, 'e-merged', now - day);
    link.run('s-other', 'another-trigger', 'e-other', now);
    link.run('s-old', trigger.id, 'e-old', now - 40 * day);
    db.prepare("INSERT INTO session_prs (session_id, repo, number, url, state, base, head, source, seen_at, checked_at) VALUES (?, 'o/r', 7, '', 'merged', NULL, NULL, 'opened', 1, 1)").run(SESSION_ID);
    // A session that was deleted is left out.
    link.run('s-deleted', trigger.id, 'e-deleted', now);
    // Three tries whose sessions are gone, then the event failed: one failed item. Found 40 days ago, it failed today.
    for (const n of [1, 2, 3]) link.run(`s-try${n}`, trigger.id, 'e-failed', now - n * 1000);
    const event = db.prepare("INSERT INTO trigger_events (id, trigger_id, key, kind, title, url, fields_json, status, created_at, failed_at) VALUES (?, ?, ?, 'issue', 'Two', '', '{}', 'failed', ?, ?)");
    event.run('e-failed', trigger.id, '#2', now - 40 * day, now);
    // It failed 40 days ago: outside the window.
    event.run('e-failed-old', trigger.id, '#3', now - 41 * day, now - 40 * day);
    db.close();
    const { outcome } = await client.call('triggers.outcome', { id: trigger.id });
    expect(outcome).toMatchObject({ days: 30, merged: 1, done: 0, open: 0, failed: 1 });
    await expect(client.call('triggers.outcome', { id: 'gone' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('restores a version from before a trigger had its own hours as any time', async () => {
    const { client, dataDir } = connect();
    const draft = { projectRoot: dataDir, name: 'Issues', source: { kind: 'issues' as const, label: 'seshboard' }, prompt: 'Fix {{event.title}}', paused: true };
    const { trigger } = await client.call('triggers.save', { trigger: draft });
    const [first] = (await client.call('triggers.history', { id: trigger.id })).versions;
    await client.call('triggers.save', { trigger: { ...draft, id: trigger.id, activeHours: { days: [1, 2, 3, 4, 5], from: '09:00', to: '18:00' } } });
    const { trigger: restored } = await client.call('triggers.restoreVersion', { id: trigger.id, versionId: first!.id });
    expect(restored.activeHours).toBeNull();
  });

  it('keeps a deleted trigger\'s history for Undo when a restore fails, so the next try brings it back', async () => {
    const { client, dataDir } = connect();
    const draft = { projectRoot: dataDir, name: 'Issues', source: { kind: 'issues' as const, label: 'seshboard' }, prompt: 'Fix {{event.title}}', paused: true };
    const { trigger } = await client.call('triggers.save', { trigger: draft });
    await client.call('triggers.save', { trigger: { ...draft, id: trigger.id, prompt: 'Fix it: {{event.title}}' } });
    const history = (await client.call('triggers.history', { id: trigger.id })).versions;
    const deleted = await client.call('triggers.delete', { id: trigger.id });
    // Two events with one id: the second can't go in, so the restore throws.
    const event = { id: 'e-1', triggerId: trigger.id, key: '#1', kind: 'issue' as const, title: 'One', url: '', fields: {}, status: 'waiting' as const, reason: null, sessionId: null, runId: null, itemId: null, label: null, reassignedTo: null, createdAt: 1, startedAt: null, doneAt: null };
    await expect(client.call('triggers.restore', { trigger: deleted.trigger!, events: [event, { ...event, key: '#2' }] })).rejects.toThrow();
    // Nothing of it is left: no trigger, no event, no history.
    expect((await client.call('triggers.list', {})).triggers.map((t) => t.id)).not.toContain(trigger.id);
    const db = new DatabaseSync(join(dataDir, 'cache.sqlite'));
    expect(db.prepare('SELECT COUNT(*) AS n FROM trigger_events WHERE trigger_id = ?').get(trigger.id)).toEqual({ n: 0 });
    db.close();
    expect((await client.call('triggers.history', { id: trigger.id })).versions).toEqual([]);
    await client.call('triggers.restore', { trigger: deleted.trigger!, events: deleted.events });
    expect((await client.call('triggers.list', {})).triggers.find((t) => t.id === trigger.id)).toMatchObject({ prompt: 'Fix it: {{event.title}}' });
    expect((await client.call('triggers.history', { id: trigger.id })).versions.map((v) => v.id)).toEqual(history.map((v) => v.id));
  });

  it('refuses a save whose expectedUpdatedAt is not the stored one, and changes nothing', async () => {
    const { client, dataDir } = connect();
    const draft = { projectRoot: dataDir, name: 'Issues', source: { kind: 'issues' as const, label: 'seshboard' }, prompt: 'Fix {{event.title}}', paused: true };
    const { trigger } = await client.call('triggers.save', { trigger: draft });
    // A save the engine handled in between (an agent's, another window's).
    const { trigger: between } = await client.call('triggers.save', { trigger: { ...draft, id: trigger.id, prompt: 'Changed in between' }, by: 'agent' });
    const history = (await client.call('triggers.history', { id: trigger.id })).versions;
    await expect(client.call('triggers.save', { trigger: { ...draft, id: trigger.id, prompt: 'Undo' }, expectedUpdatedAt: between.updatedAt - 1 })).rejects.toMatchObject({ code: 'CONFLICT' });
    const listed = (await client.call('triggers.list', {})).triggers.find((t) => t.id === trigger.id)!;
    expect(listed).toMatchObject({ prompt: 'Changed in between', updatedAt: between.updatedAt });
    expect((await client.call('triggers.history', { id: trigger.id })).versions).toEqual(history);
    // The one it last saw: saved.
    const { trigger: undone } = await client.call('triggers.save', { trigger: { ...draft, id: trigger.id, prompt: 'Undo' }, expectedUpdatedAt: between.updatedAt });
    expect(undone.prompt).toBe('Undo');
  });

  it('clears a trigger\'s history and tells the windows, leaving the trigger and other triggers\' history', async () => {
    const { client, dataDir } = connect();
    const draft = { projectRoot: dataDir, name: 'Issues', source: { kind: 'issues' as const, label: 'seshboard' }, prompt: 'Fix {{event.title}}', paused: true };
    const { trigger } = await client.call('triggers.save', { trigger: draft });
    await client.call('triggers.save', { trigger: { ...draft, id: trigger.id, prompt: 'Fix it: {{event.title}}' } });
    const { trigger: other } = await client.call('triggers.save', { trigger: { ...draft, name: 'Other' } });
    // Replies and events come in order: what the saves sent is in by the time this one answers.
    await client.call('triggers.list', {});
    let changed = 0;
    client.on('triggers.changed', () => changed++);
    expect(await client.call('triggers.clearHistory', { id: trigger.id })).toEqual({});
    expect((await client.call('triggers.history', { id: trigger.id })).versions).toEqual([]);
    expect((await client.call('triggers.history', { id: other.id })).versions).toHaveLength(1);
    expect((await client.call('triggers.list', {})).triggers.find((t) => t.id === trigger.id)).toMatchObject({ prompt: 'Fix it: {{event.title}}' });
    expect(changed).toBe(1);
    await expect(client.call('triggers.clearHistory', { id: 'gone' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('Undo of a delete brings back its history, its events\' item times and the prompts its queued events were queued with', async () => {
    const { client, dataDir } = connect();
    const draft = { projectRoot: dataDir, name: 'Issues', source: { kind: 'issues' as const, label: 'seshboard' }, prompt: 'Fix {{event.title}}', paused: true };
    const { trigger } = await client.call('triggers.save', { trigger: draft });
    await client.call('triggers.save', { trigger: { ...draft, id: trigger.id, prompt: 'Fix it: {{event.title}}' } });
    const history = (await client.call('triggers.history', { id: trigger.id })).versions;
    expect(history).toHaveLength(2);
    // Its events, as its checks would have left them: one waiting, one held in the queue (no gh here to find them).
    const db = new DatabaseSync(join(dataDir, 'cache.sqlite'));
    const insert = db.prepare(`INSERT INTO trigger_events (id, trigger_id, key, kind, title, url, fields_json, status, reason, item_id, created_at, item_at, queued_prompt)
      VALUES (?, ?, ?, 'issue', ?, '', '{}', ?, NULL, ?, ?, ?, ?)`);
    insert.run('e-waiting', trigger.id, '#1', 'One', 'waiting', null, 1_000, 41_000, null);
    insert.run('e-queued', trigger.id, '#2', 'Two', 'queued', 'item-2', 2_000, 42_000, 'Fix it: Two, as queued');
    const read = () => db.prepare('SELECT id, item_at, queued_prompt FROM trigger_events WHERE trigger_id = ? ORDER BY id').all(trigger.id);
    const before = read();

    const deleted = await client.call('triggers.delete', { id: trigger.id });
    expect(read()).toEqual([]);
    // As the window's Undo sends it: the trigger, its events and the queued prompts the delete gave.
    await client.call('triggers.restore', { trigger: deleted.trigger!, events: deleted.events, ...(deleted.queuedPrompts ? { queuedPrompts: deleted.queuedPrompts } : {}) });
    expect(read()).toEqual(before);
    expect(before).toEqual([
      { id: 'e-queued', item_at: 42_000, queued_prompt: 'Fix it: Two, as queued' },
      { id: 'e-waiting', item_at: 41_000, queued_prompt: null },
    ]);
    expect((await client.call('triggers.history', { id: trigger.id })).versions.map((v) => v.id)).toEqual(history.map((v) => v.id));
    db.close();
  });

  it('leaves a trigger\'s history out of a file you export to share', async () => {
    const { client, dataDir } = connect();
    const draft = { projectRoot: dataDir, name: 'Old prompt', source: { kind: 'issues' as const, label: 'seshboard' }, prompt: 'A prompt that changed', paused: true };
    const { trigger } = await client.call('triggers.save', { trigger: draft });
    await client.call('triggers.save', { trigger: { ...draft, id: trigger.id, prompt: 'The prompt now' } });
    const path = join(dataDir, 'seshboard-settings.json');
    await client.call('settings.export', { path, sections: ['triggers'], preferences: {}, themes: [], appVersion: '1' });
    const text = readFileSync(path, 'utf8');
    expect(text).toContain('The prompt now');
    expect(text).not.toContain('A prompt that changed');
    expect(text).not.toContain('triggerVersions');
  });

  it('fits a trigger to another project with a helper on a Claude Code profile, and keeps its tokens', async () => {
    const created: Array<{ cwd?: string; model?: string }> = [];
    const { client, dataDir } = connect({ sdk: fakeSdk(created) });
    const target = join(dataDir, 'api');
    mkdirSync(target);
    writeFileSync(join(target, 'README.md'), 'The api.');
    const tokens: string[][] = [];
    client.on('usage.tokens', (event) => tokens.push(event.profileIds));

    const { profiles } = await client.call('triggers.fitProfiles', {});
    expect(profiles).toEqual([{ profileId: 'default', name: 'Personal', provider: 'claude', defaultModel: 'haiku', models: expect.arrayContaining(['haiku']) }]);

    const trigger = { projectRoot: join(dataDir, 'web'), name: 'Issues', source: { kind: 'issues' as const, label: 'seshboard' }, prompt: 'Fix {{event.title}} in web.', paused: false };
    const fit = await client.call('triggers.fit', { trigger, targetRoot: target });
    expect(fit).toEqual({ proposal: { prompt: 'Fix {{event.title}} in api.' }, notes: [expect.stringMatching(/^Couldn’t check that the label “seshboard” is in api/)], inputTokens: 700, outputTokens: 30 });
    // In the home folder, on the small model; no session started or kept.
    expect(created).toEqual([{ cwd: homedir(), model: 'haiku', permissionMode: 'default' }]);
    expect((await client.call('hosts.list', {})).hosts).toEqual([]);
    expect(tokens).toContainEqual(['default']);
    // Its tokens landed in the built-in profile's usage scope.
    const db = new DatabaseSync(join(dataDir, 'cache.sqlite'));
    const fitRows = () => db.prepare("SELECT scope, input, output FROM side_question_usage WHERE id LIKE 'fit-%' ORDER BY rowid").all() as Array<{ scope: string; input: number; output: number }>;
    expect(fitRows()).toEqual([{ scope: scopeOf(join(dataDir, 'claude')), input: expect.any(Number), output: 30 }]);
    // Triggers settings pick the model; the dialog's pick wins.
    await client.call('triggers.saveSettings', { settings: { fitWithAi: { profileId: null, model: 'sonnet' } } });
    await client.call('triggers.fit', { trigger, targetRoot: target });
    await client.call('triggers.fit', { trigger, targetRoot: target, model: 'opus' });
    expect(created.map((c) => c.model)).toEqual(['haiku', 'sonnet', 'opus']);
    // The settings' model goes with the settings' profile: another profile runs Haiku unless the dialog picks a model.
    const workDir = join(dataDir, 'work-claude');
    mkdirSync(workDir);
    const { id: work } = await client.call('profiles.add', { name: 'Work', color: 'blue', configDir: workDir, provider: 'claude' });
    await client.call('triggers.fit', { trigger, targetRoot: target, profileId: work });
    expect(created.at(-1)!.model).toBe('haiku');
    // Its tokens land in that profile's own scope.
    expect(fitRows().at(-1)!.scope).toBe(scopeOf(workDir));
    db.close();
    const listed = (await client.call('triggers.fitProfiles', {})).profiles;
    expect(listed.map((p) => [p.profileId, p.defaultModel])).toEqual([
      ['default', 'sonnet'],
      [work, 'haiku'],
    ]);
    expect(listed[0]!.models).toContain('sonnet');
    expect(listed[0]!.models).not.toBe(listed[1]!.models);
    await expect(client.call('triggers.fit', { trigger, targetRoot: target, profileId: 'nope' })).rejects.toMatchObject({ code: 'INVALID' });
    // Copilot's profile is offered, on its own default model; Codex's can't turn its tools off, so it shows as
    // unavailable and Fit refuses it, never running on Claude Code instead.
    const copilotDir = join(dataDir, 'copilot-home');
    mkdirSync(copilotDir);
    const { id: copilot } = await client.call('profiles.add', { name: 'Copilot', color: 'purple', configDir: copilotDir, provider: 'copilot' });
    const codexDir = join(dataDir, 'codex-home');
    mkdirSync(codexDir);
    const { id: codex } = await client.call('profiles.add', { name: 'Codex', color: 'green', configDir: codexDir, provider: 'codex' });
    const withProviders = (await client.call('triggers.fitProfiles', {})).profiles;
    expect(withProviders.find((p) => p.profileId === copilot)).toEqual({ profileId: copilot, name: 'Copilot', provider: 'copilot', defaultModel: null, models: [] });
    expect(withProviders.find((p) => p.profileId === codex)).toEqual({ profileId: codex, name: 'Codex', provider: 'codex', defaultModel: null, models: [], unavailable: expect.stringContaining('Codex') });
    await expect(client.call('triggers.fit', { trigger, targetRoot: target, profileId: codex })).rejects.toMatchObject({ code: 'INVALID' });
    const claudeRuns = created.length;
    // Copilot isn't installed here: Fit fails with Copilot's own message, and Claude Code isn't asked.
    await expect(client.call('triggers.fit', { trigger, targetRoot: target, profileId: copilot })).rejects.toMatchObject({ code: 'FIT_FAILED' });
    expect(created).toHaveLength(claudeRuns);
    await expect(client.call('triggers.fit', { trigger, targetRoot: join(dataDir, 'gone') })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('fits a trigger on a Copilot profile through Copilot, with no tools, leaving no session, and keeps its tokens under Copilot', async () => {
    let options: CopilotSessionOptions | undefined;
    let emit: (event: CopilotEvent) => void = () => {};
    const calls: string[] = [];
    const answer = JSON.stringify({ prompt: 'Fix {{event.title}} in api.' });
    const session = {
      sessionId: 'fit',
      on: (handler: (event: CopilotEvent) => void) => ((emit = handler), () => {}),
      send: async () => {
        queueMicrotask(() => {
          emit({ type: 'assistant.message', data: { content: answer } });
          emit({ type: 'assistant.usage', data: { model: 'gpt-5-mini', inputTokens: 900, cacheReadTokens: 200, outputTokens: 40 } });
          emit({ type: 'session.idle', data: {} });
        });
        return 'm1';
      },
      abort: async () => {},
      disconnect: async () => void calls.push('disconnect'),
    } as unknown as CopilotSdkSession;
    const copilotClient = {
      start: async () => {},
      stop: async () => {},
      getAuthStatus: async () => ({ isAuthenticated: true }),
      listModels: async () => [{ id: 'gpt-5-mini', name: 'GPT-5 mini' }],
      createSession: async (o: CopilotSessionOptions) => ((options = o), calls.push('create'), session),
      resumeSession: async () => session,
      deleteSession: async (id: string) => void calls.push(`delete:${id}`),
    } as unknown as CopilotSdkClient;
    const created: Array<{ cwd?: string; model?: string }> = [];
    const { client, dataDir } = connect({ sdk: fakeSdk(created), copilot: { createClient: async () => copilotClient, binary: async () => ({ path: '/fake/copilot', version: '1.0.125' }) } });
    const target = join(dataDir, 'api');
    mkdirSync(target);
    const copilotHome = join(dataDir, 'copilot');
    mkdirSync(copilotHome);
    const { id: profileId } = await client.call('profiles.add', { name: 'Copilot', color: 'purple', configDir: copilotHome, provider: 'copilot' });
    expect((await client.call('triggers.fitProfiles', {})).profiles.find((p) => p.profileId === profileId)).toEqual({ profileId, name: 'Copilot', provider: 'copilot', defaultModel: null, models: ['gpt-5-mini'] });

    const trigger = { projectRoot: join(dataDir, 'web'), name: 'Issues', source: { kind: 'issues' as const, label: 'seshboard' }, prompt: 'Fix {{event.title}} in web.', paused: false };
    const fit = await client.call('triggers.fit', { trigger, targetRoot: target, profileId });
    expect(fit).toMatchObject({ proposal: { prompt: 'Fix {{event.title}} in api.' }, inputTokens: 900, outputTokens: 40 });
    // Copilot answered, not Claude Code: no tools, no custom instructions, Copilot's default model.
    expect(created).toEqual([]);
    expect(options).toMatchObject({ availableTools: [], excludedTools: ['builtin:*', 'mcp:*', 'custom:*'], skipCustomInstructions: true });
    expect(options!.model).toBeUndefined();
    // Its throwaway session is gone and never listed.
    expect(calls).toEqual(['create', 'disconnect', `delete:${options!.sessionId}`]);
    expect((await client.call('sessions.list', {})).sessions.some((s) => s.id === options!.sessionId)).toBe(false);
    // Its tokens under the Copilot profile's folder, as a Fit with AI row.
    const db = new DatabaseSync(join(dataDir, 'cache.sqlite'));
    expect(db.prepare("SELECT scope, model, input, output, cache_read FROM side_question_usage WHERE id LIKE 'fit-%'").all()).toEqual([{ scope: scopeOf(copilotHome), model: 'gpt-5-mini', input: 700, output: 40, cache_read: 200 }]);
    db.close();
    // Triggers settings on Copilot with Copilot's model: once that profile is gone, Fit runs the built-in profile on
    // Haiku, never on Copilot's model.
    await client.call('triggers.saveSettings', { settings: { fitWithAi: { profileId, model: 'gpt-5-mini' } } });
    await client.call('profiles.remove', { id: profileId });
    await client.call('triggers.fit', { trigger, targetRoot: target });
    expect(created.map((c) => c.model)).toEqual(['haiku']);
    expect((await client.call('triggers.fitProfiles', {})).profiles).toEqual([expect.objectContaining({ profileId: 'default', defaultModel: 'haiku' })]);
  });

  it("lists a Copilot profile that doesn't say its models in time without them, so the picker isn't held up", async () => {
    const copilotClient = {
      start: async () => {},
      stop: async () => {},
      getAuthStatus: async () => ({ isAuthenticated: true }),
      listModels: () => new Promise(() => {}),
    } as unknown as CopilotSdkClient;
    const { client, dataDir } = connect({ fitModelsWaitMs: 20, copilot: { createClient: async () => copilotClient, binary: async () => ({ path: '/fake/copilot', version: '1.0.125' }) } });
    const copilotHome = join(dataDir, 'copilot');
    mkdirSync(copilotHome);
    const { id: profileId } = await client.call('profiles.add', { name: 'Copilot', color: 'purple', configDir: copilotHome, provider: 'copilot' });
    const { profiles } = await client.call('triggers.fitProfiles', {});
    expect(profiles.map((p) => p.profileId)).toEqual(['default', profileId]);
    expect(profiles[1]).toEqual({ profileId, name: 'Copilot', provider: 'copilot', defaultModel: null, models: [] });
  });

  it('renames a session through Claude Code and sends the new title at once', async () => {
    let customTitle: string | undefined;
    const renamed: string[] = [];
    const current = () => ({ sessionId: SESSION_ID, summary: 'Refactor parser', lastModified: 42, cwd: PARSER, ...(customTitle ? { customTitle } : {}) });
    const source: SessionSource = {
      ...fakeSource,
      list: async () => [current()],
      info: async (id) => (id === SESSION_ID ? current() : undefined),
      rename: async (_id, title) => {
        renamed.push(title);
        customTitle = title;
      },
    };
    const { client } = connect({ source });
    await new Promise((resolve) => client.on('sessions.changed', resolve));
    const titles: string[] = [];
    client.on('sessions.changed', ({ upserted }) => upserted.forEach((s) => titles.push(s.title)));
    await client.call('session.rename', { sessionId: SESSION_ID, title: '  Parser\n  cleanup ' });
    // Kept on one line, like the titles Claude Code makes.
    expect(renamed).toEqual(['Parser cleanup']);
    await client.call('system.ping', { sentAt: 0 });
    expect(titles).toContain('Parser cleanup');
    expect((await client.call('sessions.list', {})).sessions[0]).toMatchObject({ title: 'Parser cleanup', customTitle: 'Parser cleanup' });
    await expect(client.call('session.rename', { sessionId: SESSION_ID, title: '   ' })).rejects.toThrow();
    await expect(client.call('session.rename', { sessionId: '44444444-4444-4444-8444-444444444444', title: 'Nope' })).rejects.toThrow(/No transcript/);
    expect(renamed).toHaveLength(1);
  });

  it('moves a deleted session and its subagent folder to the Trash and forgets it', async () => {
    const trashed: string[][] = [];
    const { client, projectDir } = connect({ trashed });
    await new Promise((resolve) => client.on('sessions.changed', resolve));
    await client.call('sessions.setFlags', { sessionId: SESSION_ID, pinned: true });
    // A file of the same session in another project folder (it moved to another worktree) goes too.
    const other = join(projectDir, '..', '-work-parser-moved');
    mkdirSync(other);
    writeFileSync(join(other, `${SESSION_ID}.jsonl`), `${JSON.stringify({ type: 'last-prompt', sessionId: SESSION_ID })}\n`);
    await client.call('session.delete', { sessionId: SESSION_ID });
    expect(trashed).toEqual([[join(projectDir, `${SESSION_ID}.jsonl`), join(projectDir, SESSION_ID), join(other, `${SESSION_ID}.jsonl`)]]);
    expect((await client.call('sessions.list', {})).sessions).toEqual([]);
    await expect(client.call('session.delete', { sessionId: SESSION_ID })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('refuses to delete a session another Claude Code window has open', async () => {
    const trashed: string[][] = [];
    const { client, dataDir } = connect({ trashed });
    await new Promise((resolve) => client.on('sessions.changed', resolve));
    const registry = join(dataDir, 'claude', 'sessions');
    mkdirSync(registry, { recursive: true });
    writeFileSync(join(registry, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: SESSION_ID, status: 'idle' }));
    await client.call('sessions.refresh', {});
    await expect(client.call('session.delete', { sessionId: SESSION_ID })).rejects.toMatchObject({ code: 'SESSION_BUSY_ELSEWHERE' });
    expect(trashed).toEqual([]);
  });

  it('closes a companion’s questions about a session once that session goes to Done', async () => {
    const { client, dataDir } = connect({ sdk: fakeSdk([]) });
    await new Promise((resolve) => client.on('sessions.changed', resolve));
    const { id } = await client.call('companions.create', { draft: { name: 'Nova', projects: null, profileId: null, model: null, effort: null, instructions: '' } });
    const db = new DatabaseSync(join(dataDir, 'cache.sqlite'));
    db.prepare("INSERT INTO companion_sessions (companion_id, session_id, project_root, title, kind, started_at) VALUES (?, ?, ?, 'Fix it', 'started', 1)").run(id, SESSION_ID, PARSER);
    const ask = db.prepare("INSERT INTO companion_questions (id, companion_id, job, question, choices_json, state, asked_at) VALUES (?, ?, ?, ?, '[\"Yes\"]', ?, ?)");
    ask.run('q1', id, SESSION_ID, 'Merge it?', 'later', Date.now() - 1_000);
    ask.run('q2', id, null, 'What next?', 'later', Date.now() - 1_000);
    db.close();
    const left = async () => (await client.call('companions.list', {})).companions[0]!.questions.map((q) => q.id);
    await client.call('sessions.setFlags', { sessionId: SESSION_ID, pinned: true });
    expect(await left()).toEqual(['q1', 'q2']);
    await client.call('sessions.setFlags', { sessionId: SESSION_ID, archived: true });
    expect(await left()).toEqual(['q2']);
  });

  it('marks a companion’s chat unread for a card it put there on its own, for the windows and the phone, until you look or put it away', async () => {
    const chats: string[] = [];
    // Its chat, quiet since long ago: only the cards can make it unread.
    const source: SessionSource = { ...fakeSource, list: async () => [...(await fakeSource.list()), ...chats.map((sessionId) => ({ sessionId, summary: 'Nova', lastModified: 1_000, cwd: PARSER }) as never)] };
    const { client, dataDir } = connect({ sdk: fakeSdk([]), source });
    await new Promise((resolve) => client.on('sessions.changed', resolve));
    const { id, sessionId } = await client.call('companions.create', { draft: { name: 'Nova', projects: null, profileId: null, model: null, effort: null, instructions: '' } });
    chats.push(sessionId!);
    await client.call('sessions.refresh', {});
    const chat = async () => (await client.call('sessions.list', {})).sessions.find((s) => s.id === sessionId)!;
    expect((await chat()).unread).toBe(false);
    const post = (card: string, kind: string) => {
      const db = new DatabaseSync(join(dataDir, 'cache.sqlite'));
      const json = { icon: 'info', title: 'Brief', line: 'Two things', items: [], footer: null, actions: [{ kind: 'later', label: 'Later' }], tokens: null };
      db.prepare("INSERT INTO companion_cards (id, companion_id, at, kind, card_json, state, ref) VALUES (?, ?, ?, ?, ?, 'open', NULL)").run(card, id, Date.now(), kind, JSON.stringify(json));
      db.close();
    };
    post('c1', 'brief');
    expect(await chat()).toMatchObject({ unread: true, companionNews: 'new', unreadCardOnly: true });
    const [nova] = (await client.call('companions.list', {})).companions;
    expect(nova!.newsAt).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await client.call('sessions.markViewed', { sessionId: sessionId! });
    expect((await chat()).unread).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 5));
    post('c2', 'event');
    expect((await chat()).unread).toBe(true);
    // Put away: the windows hear that the chat has nothing new.
    const told = new Promise<boolean>((resolve) => client.on('sessions.changed', ({ upserted }) => upserted.filter((s) => s.id === sessionId).forEach((s) => resolve(s.unread))));
    await client.call('companions.cardAction', { id, cardId: 'c2', action: 'later' });
    expect(await told).toBe(false);
  });

  it('refuses to delete sessions when nothing can move them to the Trash', async () => {
    const { client, projectDir } = connect({ noTrash: true });
    await new Promise((resolve) => client.on('sessions.changed', resolve));
    await expect(client.call('session.delete', { sessionId: SESSION_ID })).rejects.toMatchObject({ code: 'NO_TRASH' });
    await expect(client.call('sessions.deleteMany', { sessionIds: [SESSION_ID] })).rejects.toMatchObject({ code: 'NO_TRASH' });
    expect(existsSync(join(projectDir, `${SESSION_ID}.jsonl`))).toBe(true);
    expect((await client.call('sessions.list', {})).sessions.map((s) => s.id)).toEqual([SESSION_ID]);
  });

  describe('deleting many sessions', () => {
    const OTHER_ID = '44444444-4444-4444-8444-444444444444';
    const PINNED_ID = '55555555-5555-4555-8555-555555555555';
    const DRAFT_ID = '66666666-6666-4666-8666-666666666666';
    const QUEUED_ID = '77777777-7777-4777-8777-777777777777';
    const ids = [SESSION_ID, OTHER_ID, PINNED_ID, DRAFT_ID, QUEUED_ID];
    // Five old sessions, each with a transcript on disk.
    const source = (dataDir: string): SessionSource => {
      const dir = join(dataDir, 'claude', 'projects', '-work-parser');
      mkdirSync(dir, { recursive: true });
      for (const id of ids) writeFileSync(join(dir, `${id}.jsonl`), '{"entrypoint":"cli"}\n');
      return { ...fakeSource, list: async () => ids.map((sessionId) => ({ sessionId, summary: sessionId.slice(0, 4), lastModified: 42, cwd: PARSER })) };
    };
    const ready = async (client: ReturnType<typeof connect>['client']) => {
      await new Promise((resolve) => client.on('sessions.changed', resolve));
      await client.call('sessions.setFlags', { sessionId: PINNED_ID, pinned: true });
      await client.call('appState.set', { key: 'ui.drafts', value: { version: 1, drafts: { [DRAFT_ID]: { text: 'not sent yet', updatedAt: 1, images: 0 }, 'new:/work/parser': { text: 'a new one', updatedAt: 1, images: 0 } } } });
      await client.call('later.add', { draft: { cwd: PARSER, prompt: 'After that one' }, waitFor: { kind: 'session', sessionId: QUEUED_ID } });
    };

    it('moves the free ones to the Trash and says why the others stay', async () => {
      const trashed: string[][] = [];
      const { client } = connect({ trashed, source });
      await ready(client);
      const result = await client.call('sessions.deleteMany', { sessionIds: [...ids, 'gone-already'] });
      expect(result.deleted.map((d) => d.id).sort()).toEqual([OTHER_ID, SESSION_ID].sort());
      expect(Object.fromEntries(result.skipped.map((s) => [s.id, s.reason]))).toEqual({ [PINNED_ID]: 'pinned', [DRAFT_ID]: 'draft', [QUEUED_ID]: 'queued', 'gone-already': 'not-found' });
      expect(trashed.flat().filter((p) => p.endsWith('.jsonl'))).toHaveLength(2);
      expect((await client.call('sessions.list', {})).sessions.map((s) => s.id).sort()).toEqual([PINNED_ID, DRAFT_ID, QUEUED_ID].sort());
    });

    it('keeps a session another Claude Code window has open', async () => {
      const trashed: string[][] = [];
      const { client, dataDir } = connect({ trashed, source });
      await ready(client);
      const registry = join(dataDir, 'claude', 'sessions');
      mkdirSync(registry, { recursive: true });
      writeFileSync(join(registry, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: OTHER_ID, status: 'idle' }));
      await client.call('sessions.refresh', {});
      const result = await client.call('sessions.deleteMany', { sessionIds: [OTHER_ID] });
      expect(result).toEqual({ deleted: [], skipped: [{ id: OTHER_ID, reason: 'open-elsewhere', error: null }] });
      expect(trashed).toEqual([]);
    });

    it('does nothing in the daily run while deleting is off', async () => {
      const trashed: string[][] = [];
      const { engine, client } = connect({ trashed, source });
      await ready(client);
      engine.setRetention({ archiveAfterDays: 3, deleteArchived: { enabled: false, afterDays: 1 }, doneOnMerge: true });
      await expect(engine.deleteArchivedNow()).resolves.toBeNull();
      expect(trashed).toEqual([]);
      expect((await client.call('sessions.list', {})).sessions).toHaveLength(ids.length);
    });

    it('deletes no archived sessions by itself while pins may be lost with a damaged cache, until you dismiss the notice', async () => {
      const trashed: string[][] = [];
      const { engine, client } = connect({ trashed, source });
      await ready(client);
      await client.call('appState.set', { key: CACHE_RESET_KEY, value: { file: '/x', kept: true, lost: ['pins and session details'], off: [] } });
      engine.setRetention({ archiveAfterDays: 3, deleteArchived: { enabled: true, afterDays: 30 }, doneOnMerge: true });
      await expect(engine.deleteArchivedNow()).resolves.toBeNull();
      expect(trashed).toEqual([]);
      await client.call('appState.set', { key: CACHE_RESET_KEY, value: null });
      await expect(engine.deleteArchivedNow()).resolves.toMatchObject({ deleted: 2 });
    });

    it('cleans up no worktrees by itself while pins may be lost with a damaged cache, until you dismiss the notice', async () => {
      const { client } = connect({ source });
      await ready(client);
      await client.call('appState.set', { key: CACHE_RESET_KEY, value: { file: '/x', kept: true, lost: ['pins and session details'], off: [] } });
      const { next } = await client.call('worktreeCleanup.save', { enabled: true, repeat: 'daily', time: '00:00' });
      const clock = vi.spyOn(Date, 'now');
      cleanups.push(() => clock.mockRestore());
      // Any change makes the scheduler look.
      const lookAt = (at: number) => (clock.mockReturnValue(at), client.call('worktreeCleanup.save', { deleteBranches: false }));
      await lookAt(next!.at + 1_000);
      await new Promise((resolve) => setTimeout(resolve, 50));
      await client.call('appState.set', { key: CACHE_RESET_KEY, value: null });
      await lookAt(next!.at + 2_000);
      for (let i = 0; i < 100 && (await client.call('worktreeCleanup.history', {})).runs.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 20));
      expect((await client.call('worktreeCleanup.history', {})).runs).toMatchObject([{ how: 'schedule', startedAt: next!.at + 2_000 }]);
    });

    it.each<[string, (path: string) => void]>([
      ['it works on a side file, which has no pins', (path) => {
        const db = new DatabaseSync(path);
        db.exec('PRAGMA user_version = 9999');
        db.close();
      }],
      ['the cache turns out damaged while it runs, and asks for a restart', (path) => {
        const db = new DatabaseSync(path);
        const { rootpage } = db.prepare("SELECT rootpage FROM sqlite_master WHERE name = 'sessions_project_updated'").get() as { rootpage: number };
        db.close();
        const file = readFileSync(path);
        file.fill(0x5a, (rootpage - 1) * 4096, rootpage * 4096);
        writeFileSync(path, file);
      }],
    ])('deletes no archived sessions by itself when %s', async (name, change) => {
      const trashed: string[][] = [];
      const { engine, client, dataDir } = connect({
        trashed,
        source: (dir) => {
          openCacheDatabase(join(dir, 'cache.sqlite')).close();
          change(join(dir, 'cache.sqlite'));
          return typeof source === 'function' ? source(dir) : source;
        },
      });
      if (name.includes('damaged')) {
        await until(async () => ((await client.call('appState.get', { key: CACHE_RESET_KEY })).value as { state?: string } | null)?.state === 'restart');
        expect(existsSync(join(dataDir, 'cache.sqlite.damaged'))).toBe(true);
        // Dismissed or not: only the restart ends it.
        await client.call('appState.set', { key: CACHE_RESET_KEY, value: null });
      } else await ready(client);
      engine.setRetention({ archiveAfterDays: 3, deleteArchived: { enabled: true, afterDays: 30 }, doneOnMerge: true });
      await expect(engine.deleteArchivedNow()).resolves.toBeNull();
      expect(trashed).toEqual([]);
    });

    it('deletes archived sessions as soon as it is on, with the same sessions kept, and logs it', async () => {
      const trashed: string[][] = [];
      const logs: string[] = [];
      const { engine, client } = connect({ trashed, source });
      client.on('engine.log', (entry) => void logs.push(entry.message));
      await ready(client);
      // The first settings after the scan start the launch run; a run asked for now waits for it.
      engine.setRetention({ archiveAfterDays: 3, deleteArchived: { enabled: true, afterDays: 30 }, doneOnMerge: true });
      await expect(engine.deleteArchivedNow()).resolves.toMatchObject({ deleted: 0, failed: 0 });
      expect((await client.call('sessions.list', {})).sessions.map((s) => s.id).sort()).toEqual([PINNED_ID, DRAFT_ID, QUEUED_ID].sort());
      expect(trashed.flat().filter((p) => p.endsWith('.jsonl'))).toHaveLength(2);
      await new Promise((resolve) => setTimeout(resolve, 20));
      // Pinned isn't archived at all, and neither are the draft and the queued prompt: they stay listed however old.
      expect(logs.find((line) => line.startsWith('Deleting archived sessions'))).toMatch(/moved 2 to the Trash \(.+\); kept 0$/);
    });
  });

  it('runs shell actions in a terminal tab and refuses unapproved shared ones', async () => {
    const spawned: Array<{ file: string; args: string[]; cwd: string }> = [];
    const dataDir = mkdtempSync(join(tmpdir(), 'seshboard-engine-'));
    const project = mkdtempSync(join(tmpdir(), 'seshboard-project-'));
    writeFileSync(join(project, '.seshboard.json'), JSON.stringify({ actions: [{ id: 'shared', name: 'Shared', command: 'make it' }] }));
    const engine = createEngine({
      dataDir,
      claudeConfigDir: join(dataDir, 'claude'),
      shellEnv: Promise.resolve({ shell: '/bin/zsh', env: { PATH: '', SHELL: '/bin/zsh' }, resolved: false, durationMs: 0 }),
      claudeBinary: '/nonexistent/claude',
      sessionSource: fakeSource,
      spawnPty: async () => (file, args, options) => {
        spawned.push({ file, args, cwd: options.cwd });
        return { pid: 1, onData: () => ({ dispose() {} }), onExit: () => ({ dispose() {} }), write() {}, resize() {}, kill() {} };
      },
    });
    const { port1, port2 } = new MessageChannel();
    const detach = engine.attach(messagePortTransport(asDomPort(port1)));
    const client = createRpcClient<Contract>(messagePortTransport(asDomPort(port2)));
    cleanups.push(() => {
      client.dispose();
      detach();
      engine.close();
      port1.close();
      port2.close();
      rmSync(dataDir, { recursive: true, force: true });
      rmSync(project, { recursive: true, force: true });
    });

    await client.call('actions.save', { projectRoot: project, action: { id: 'greet', name: 'Greet', command: 'echo ${sessionId}' } });
    const result = await client.call('actions.run', { sessionId: SESSION_ID, projectRoot: project, cwd: project, id: 'greet' });
    expect(result.kind).toBe('terminal');
    expect(spawned[0]).toEqual({ file: shell.file, args: shell.run(`echo ${shell.quote(SESSION_ID)}`), cwd: project });
    const { terminals } = await client.call('terminal.list', {});
    expect(terminals[0]).toMatchObject({ kind: 'action', title: 'Greet', sessionId: SESSION_ID });

    await expect(client.call('actions.run', { sessionId: SESSION_ID, projectRoot: project, cwd: project, id: 'shared' })).rejects.toMatchObject({ code: 'UNTRUSTED' });
    // Only what the dialog showed: a command that changed meanwhile is not approved.
    await expect(client.call('actions.trust', { projectRoot: project, id: 'shared', seen: { type: 'shell', command: 'make it nicely', runOnWorktreeCreate: false } })).rejects.toMatchObject({ code: 'CHANGED' });
    await client.call('actions.trust', { projectRoot: project, id: 'shared', seen: { type: 'shell', command: 'make it', runOnWorktreeCreate: false } });
    await expect(client.call('actions.run', { sessionId: SESSION_ID, projectRoot: project, cwd: project, id: 'shared' })).resolves.toMatchObject({ kind: 'terminal' });

    // One you share yourself goes in the file, is approved for you, and says the project's actions changed.
    const changed: Array<string | null> = [];
    client.on('actions.changed', ({ root }) => void changed.push(root));
    await client.call('actions.save', { projectRoot: project, shared: true, action: { id: 'lint', name: 'Lint', command: 'npm run lint' } });
    expect(JSON.parse(readFileSync(join(project, '.seshboard.json'), 'utf8')).actions.map((a: { id: string }) => a.id)).toEqual(['shared', 'lint']);
    await expect(client.call('actions.run', { sessionId: SESSION_ID, projectRoot: project, cwd: project, id: 'lint' })).resolves.toMatchObject({ kind: 'terminal' });
    await client.call('actions.delete', { projectRoot: project, shared: true, id: 'lint' });
    expect((await client.call('actions.list', { projectRoot: project })).actions.map((a) => a.id)).toEqual(['shared', 'greet']);
    // You can move them: the order is yours, and a rename keeps the action's place.
    changed.length = 0;
    await client.call('actions.reorder', { projectRoot: project, ids: ['greet', 'shared'] });
    expect(changed).toEqual([project]);
    expect((await client.call('actions.list', { projectRoot: project })).actions.map((a) => a.id)).toEqual(['greet', 'shared']);
    await client.call('actions.save', { projectRoot: project, previousId: 'greet', action: { id: 'hello', name: 'Hello', command: 'echo hi' } });
    expect((await client.call('actions.list', { projectRoot: project })).actions.map((a) => a.id)).toEqual(['hello', 'shared']);
    await expect(client.call('actions.save', { projectRoot: null, shared: true, action: { id: 'x', name: 'X', command: 'x' } })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    expect(changed).toContain(project);
  });

  it('sends what a command printed, and how it ended, to the session when a run that reports back ends', async () => {
    const ptys: Array<{ emit: (data: string) => void; exit: (event: { exitCode: number }) => void }> = [];
    const prompts: string[] = [];
    const project = mkdtempSync(join(tmpdir(), 'seshboard-project-'));
    // A Claude Code that takes in what it is sent and never answers.
    const sdk: SdkRuntime = {
      query: ({ prompt }) =>
        ({
          async *[Symbol.asyncIterator]() {
            for await (const message of prompt as AsyncIterable<SDKUserMessage>) prompts.push((message.message.content as Array<{ text?: string }>).map((c) => c.text ?? '').join(''));
          },
          interrupt: async () => {},
          close: () => {},
          setPermissionMode: async () => {},
          setModel: async () => {},
          supportedCommands: async () => [],
          supportedModels: async () => [],
        }) as never,
      startup: async () => ({ query: () => ({}) as never, close: () => {} }) as never,
    };
    const dataDir = mkdtempSync(join(tmpdir(), 'seshboard-engine-'));
    const projectDir = join(dataDir, 'claude', 'projects', '-work-parser');
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(join(projectDir, `${SESSION_ID}.jsonl`), '{"entrypoint":"cli"}\n');
    const engine = createEngine({
      dataDir,
      claudeConfigDir: join(dataDir, 'claude'),
      shellEnv: Promise.resolve({ shell: '/bin/zsh', env: { PATH: '', SHELL: '/bin/zsh' }, resolved: false, durationMs: 0 }),
      claudeBinary: '/nonexistent/claude',
      sessionSource: fakeSource,
      sdk: async () => sdk,
      spawnPty: async () => () => {
        const entry: (typeof ptys)[number] = { emit: () => {}, exit: () => {} };
        ptys.push(entry);
        return { pid: 999_998_000 + ptys.length, onData: (l) => ((entry.emit = l), { dispose() {} }), onExit: (l) => ((entry.exit = l), { dispose() {} }), write() {}, resize() {}, kill() {} };
      },
    });
    const { port1, port2 } = new MessageChannel();
    const detach = engine.attach(messagePortTransport(asDomPort(port1)));
    const client = createRpcClient<Contract>(messagePortTransport(asDomPort(port2)));
    cleanups.push(() => {
      client.dispose();
      detach();
      engine.close();
      port1.close();
      port2.close();
      rmSync(dataDir, { recursive: true, force: true });
      rmSync(project, { recursive: true, force: true });
    });
    await new Promise((resolve) => client.on('sessions.changed', resolve));
    const reached = async (text: string) => {
      for (let i = 0; i < 200; i++) {
        const queued = (await client.call('upNext.list', {})).queues.flatMap((q) => q.queue.map((m) => m.text));
        if ([...prompts, ...queued].some((p) => p.includes(text))) return true;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      return false;
    };

    // A plain run tells nobody.
    const plain = await client.call('terminal.run', { sessionId: SESSION_ID, cwd: project, command: 'echo quiet' });
    expect(plain).toMatchObject({ kind: 'action', title: 'echo quiet', sessionId: SESSION_ID });
    ptys[0]!.emit('quiet\r\n');
    ptys[0]!.exit({ exitCode: 0 });

    await client.call('terminal.run', { sessionId: SESSION_ID, cwd: project, command: 'npm test', sendOutput: true });
    ptys[1]!.emit('\u001b[31m1 failed\u001b[0m\r\n');
    ptys[1]!.exit({ exitCode: 1 });
    expect(await reached(`I ran \`npm test\` in the terminal (${shellName(shell)}). It failed with exit code 1.\n\nThe output:\n\`\`\`text\n1 failed\n\`\`\``)).toBe(true);
    expect(await reached('echo quiet')).toBe(false);
  });

  it('sends the output of a run that reports back to the session\'s new id when /clear started a new transcript meanwhile', async () => {
    const ptys: Array<{ emit: (data: string) => void; exit: (event: { exitCode: number }) => void }> = [];
    const prompts: string[] = [];
    const resumed: string[] = [];
    const project = mkdtempSync(join(tmpdir(), 'seshboard-project-'));
    const sdk: SdkRuntime = {
      query: ({ prompt, options }) => {
        if (options.resume) resumed.push(options.resume);
        return {
          async *[Symbol.asyncIterator]() {
            for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
              const text = (message.message.content as Array<{ text?: string }>).map((c) => c.text ?? '').join('');
              if (text === '/clear') {
                yield { type: 'conversation_reset', new_conversation_id: 'not-the-session', trigger: 'clear', session_id: SESSION_ID };
                yield { type: 'system', subtype: 'init', session_id: 'after-clear', cwd: project, model: 'opus', permissionMode: 'default' };
              } else prompts.push(text);
            }
          },
          interrupt: async () => {},
          close: () => {},
          setPermissionMode: async () => {},
          setModel: async () => {},
          supportedCommands: async () => [],
          supportedModels: async () => [],
        } as never;
      },
      startup: async () => ({ query: () => ({}) as never, close: () => {} }) as never,
    };
    const dataDir = mkdtempSync(join(tmpdir(), 'seshboard-engine-'));
    const projectDir = join(dataDir, 'claude', 'projects', '-work-parser');
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(join(projectDir, `${SESSION_ID}.jsonl`), '{"entrypoint":"cli"}\n');
    const engine = createEngine({
      dataDir,
      claudeConfigDir: join(dataDir, 'claude'),
      shellEnv: Promise.resolve({ shell: '/bin/zsh', env: { PATH: '', SHELL: '/bin/zsh' }, resolved: false, durationMs: 0 }),
      claudeBinary: '/nonexistent/claude',
      sessionSource: fakeSource,
      sdk: async () => sdk,
      spawnPty: async () => () => {
        const entry: (typeof ptys)[number] = { emit: () => {}, exit: () => {} };
        ptys.push(entry);
        return { pid: 999_997_000 + ptys.length, onData: (l) => ((entry.emit = l), { dispose() {} }), onExit: (l) => ((entry.exit = l), { dispose() {} }), write() {}, resize() {}, kill() {} };
      },
    });
    const { port1, port2 } = new MessageChannel();
    const detach = engine.attach(messagePortTransport(asDomPort(port1)));
    const client = createRpcClient<Contract>(messagePortTransport(asDomPort(port2)));
    cleanups.push(() => {
      client.dispose();
      detach();
      engine.close();
      port1.close();
      port2.close();
      rmSync(dataDir, { recursive: true, force: true });
      rmSync(project, { recursive: true, force: true });
    });
    await new Promise((resolve) => client.on('sessions.changed', resolve));
    await client.call('session.send', { sessionId: SESSION_ID, text: 'hello', attachments: [], fork: false });
    await vi.waitFor(() => expect(prompts).toEqual(['hello']));
    await client.call('terminal.run', { sessionId: SESSION_ID, cwd: project, command: 'npm test', sendOutput: true });
    await client.call('session.send', { sessionId: SESSION_ID, text: '/clear', attachments: [], fork: false });
    await vi.waitFor(async () => expect((await client.call('hosts.list', {})).hosts.map((h) => h.sessionId)).toEqual(['after-clear']));
    // The terminal belongs to the new id now.
    expect((await client.call('terminal.list', {})).terminals[0]).toMatchObject({ sessionId: 'after-clear' });
    ptys[0]!.emit('1 failed\r\n');
    ptys[0]!.exit({ exitCode: 1 });
    await vi.waitFor(() => expect(prompts.some((p) => p.includes('npm test'))).toBe(true));
    // It went to the running session, not to a second process resuming the old transcript.
    expect(resumed).toEqual([SESSION_ID]);
    expect((await client.call('hosts.list', {})).hosts.map((h) => h.sessionId)).toEqual(['after-clear']);
  });

  it('stops an action terminal and restarts it in the same tab, checking the action again', async () => {
    const spawned: Array<{ args: string[]; exit: (event: { exitCode: number; signal?: number }) => void; written: string[] }> = [];
    const dataDir = mkdtempSync(join(tmpdir(), 'seshboard-engine-'));
    const project = mkdtempSync(join(tmpdir(), 'seshboard-project-'));
    const sharedFile = join(project, '.seshboard.json');
    writeFileSync(sharedFile, JSON.stringify({ actions: [{ id: 'dev', name: 'Dev', command: 'npm run dev' }] }));
    const engine = createEngine({
      dataDir,
      claudeConfigDir: join(dataDir, 'claude'),
      shellEnv: Promise.resolve({ shell: '/bin/zsh', env: { PATH: '', SHELL: '/bin/zsh' }, resolved: false, durationMs: 0 }),
      claudeBinary: '/nonexistent/claude',
      sessionSource: fakeSource,
      spawnPty: async () => (_file, args) => {
        const entry: (typeof spawned)[number] = { args, exit: () => {}, written: [] };
        spawned.push(entry);
        return {
          pid: 999_999_000 + spawned.length,
          onData: () => ({ dispose() {} }),
          onExit: (listener) => ((entry.exit = listener), { dispose() {} }),
          write: (data) => void entry.written.push(data),
          resize() {},
          kill() {},
        };
      },
    });
    const { port1, port2 } = new MessageChannel();
    const detach = engine.attach(messagePortTransport(asDomPort(port1)));
    const client = createRpcClient<Contract>(messagePortTransport(asDomPort(port2)));
    cleanups.push(() => {
      client.dispose();
      detach();
      engine.close();
      port1.close();
      port2.close();
      rmSync(dataDir, { recursive: true, force: true });
      rmSync(project, { recursive: true, force: true });
    });
    const exitCode = async () => (await client.call('terminal.list', {})).terminals[0]!.exitCode;

    await client.call('actions.trust', { projectRoot: project, id: 'dev', seen: { type: 'shell', command: 'npm run dev', runOnWorktreeCreate: false } });
    const run = await client.call('actions.run', { sessionId: SESSION_ID, projectRoot: project, cwd: project, id: 'dev' });
    if (run.kind !== 'terminal') throw new Error('expected a terminal');
    await expect(client.call('terminal.restart', { id: run.terminalId })).rejects.toMatchObject({ code: 'TERMINAL_FAILED' });

    // Stop sends Ctrl+C; a process that dies of SIGINT reports 130, not 0.
    await client.call('terminal.stop', { id: run.terminalId });
    expect(spawned[0]!.written).toEqual(['\x03']);
    spawned[0]!.exit({ exitCode: 0, signal: 2 });
    expect(await exitCode()).toBe(130);

    const restarted = await client.call('terminal.restart', { id: run.terminalId });
    expect(restarted).toMatchObject({ id: run.terminalId, kind: 'action', title: 'Dev', exitCode: null });
    expect(spawned.map((s) => s.args)).toEqual([shell.run('npm run dev'), shell.run('npm run dev')]);
    expect((await client.call('terminal.list', {})).terminals).toHaveLength(1);
    // The first process exiting late doesn't touch the restarted one.
    spawned[0]!.exit({ exitCode: 1 });
    expect(await exitCode()).toBeNull();

    // An edited shared command needs approval again before it reruns.
    spawned[1]!.exit({ exitCode: 0 });
    writeFileSync(sharedFile, JSON.stringify({ actions: [{ id: 'dev', name: 'Dev', command: 'npm run dev -- --open' }] }));
    await expect(client.call('terminal.restart', { id: run.terminalId })).rejects.toMatchObject({ code: 'UNTRUSTED' });
    expect(spawned).toHaveLength(2);
    await client.call('actions.trust', { projectRoot: project, id: 'dev', seen: { type: 'shell', command: 'npm run dev -- --open', runOnWorktreeCreate: false } });
    await client.call('terminal.restart', { id: run.terminalId });
    expect(spawned[2]!.args).toEqual(shell.run('npm run dev -- --open'));
  });
});

describe('git status for watching windows', () => {
  it('sends a checkout\u2019s changes to a window until its last view of it stops watching', async () => {
    const { client } = connect({ path: process.env.PATH ?? '' });
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-git-watch-')));
    cleanups.push(() => rmSync(repo, { recursive: true, force: true }));
    await git(repo, ['init', '-q', '-b', 'main']);
    await git(repo, ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'first']);
    const seen: string[][] = [];
    client.on('git.changed', (event) => event.cwd === repo && seen.push(event.changes?.files.map((f) => f.path) ?? []));
    // Two panes of the window on the same folder: one watch, counted twice, and each pane gets a result.
    await client.call('git.watch', { cwd: repo, base: 'uncommitted' });
    await vi.waitFor(() => expect(seen).toEqual([[]]));
    await client.call('git.watch', { cwd: repo, base: 'uncommitted' });
    await vi.waitFor(() => expect(seen).toEqual([[], []]));
    await client.call('git.unwatch', { cwd: repo, base: 'uncommitted' });
    writeFileSync(join(repo, 'new.txt'), 'hello\n');
    const changes = await client.call('git.changes', { cwd: repo, base: 'uncommitted', fresh: true });
    expect(changes.files.map((f) => f.path)).toEqual(['new.txt']);
    await vi.waitFor(() => expect(seen.at(-1)).toEqual(['new.txt']));
    // The last view stops: nothing more comes.
    await client.call('git.unwatch', { cwd: repo, base: 'uncommitted' });
    const count = seen.length;
    writeFileSync(join(repo, 'other.txt'), 'hi\n');
    await client.call('git.changes', { cwd: repo, base: 'uncommitted', fresh: true });
    await new Promise((r) => setTimeout(r, 100));
    expect(seen.length).toBe(count);
  });
});

describe('events each window gets', () => {
  it('sends streamed text only to the views that watch the session, from the start of the reply, and only the events a port asks for', async () => {
    let push: (text: string) => void = () => {};
    const sdk: SdkRuntime = {
      query: ({ prompt }) =>
        ({
          async *[Symbol.asyncIterator]() {
            for await (const _message of prompt) {
              yield { type: 'system', subtype: 'session_state_changed', state: 'running' };
              yield { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_start', content_block: { type: 'text' } } };
              for (;;) {
                const text = await new Promise<string>((resolve) => (push = resolve));
                if (text === '<idle>') {
                  yield { type: 'system', subtype: 'session_state_changed', state: 'idle' };
                  continue;
                }
                yield { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } };
              }
            }
          },
          interrupt: async () => {},
          close: () => {},
          setPermissionMode: async () => {},
          setModel: async () => {},
          supportedCommands: async () => [],
          supportedModels: async () => [],
        }) as never,
      startup: async () => ({ query: () => ({}) as never, close: () => {} }) as never,
    };
    const { engine, client } = connect({ sdk });
    // A second window, and main's notifier, which asks for a few events only.
    const ports = [new MessageChannel(), new MessageChannel()];
    const [other, main] = ports.map(({ port1, port2 }) => {
      const detach = engine.attach(messagePortTransport(asDomPort(port1)));
      const rpc = createRpcClient<Contract>(messagePortTransport(asDomPort(port2)));
      cleanups.push(() => (rpc.dispose(), detach(), port1.close(), port2.close()));
      return rpc;
    }) as [RpcClient<Contract>, RpcClient<Contract>];
    await main.call('events.only', { names: ['session.host', 'computers.event:sessions.changed'] });
    const heard = { window: [] as string[], other: [] as string[], main: [] as string[], mainEvents: new Set<string>(), windowEvents: new Set<string>() };
    client.on('session.stream', (d) => heard.window.push(`${d.kind}:${d.text}`));
    other.on('session.stream', (d) => heard.other.push(`${d.kind}:${d.text}`));
    main.on('session.stream', (d) => heard.main.push(`${d.kind}:${d.text}`));
    for (const name of ['session.host', 'sessions.changed', 'profiles.changed'] as const) {
      main.on(name, () => heard.mainEvents.add(name));
      client.on(name, () => heard.windowEvents.add(name));
    }

    const folder = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-stream-')));
    cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
    const { sessionId } = await client.call('session.create', { cwd: folder, prompt: 'Write it' });
    // Nothing streams yet: a watch starts clean.
    await client.call('stream.watch', { sessionId });
    await vi.waitFor(() => expect(heard.window).toEqual(['clear:']));
    await vi.waitFor(() => expect(heard.mainEvents.has('session.host')).toBe(true));
    push('Hello');
    await vi.waitFor(() => expect(heard.window.join('')).toContain('Hello'));
    // The other window opens the session mid-reply: it gets the reply from its start.
    await other.call('stream.watch', { sessionId });
    await vi.waitFor(() => expect(heard.other).toEqual(['clear:', 'text:Hello']));
    push(' world');
    await vi.waitFor(() => expect(heard.other.at(-1)).toBe('text: world'));
    // It looks away: no more for it.
    await other.call('stream.unwatch', { sessionId });
    push('!');
    await vi.waitFor(() => expect(heard.window.at(-1)).toBe('text:!'));
    expect(heard.other.at(-1)).toBe('text: world');
    // The turn ends: a watch after it gets a clean start and nothing of the old reply.
    push('<idle>');
    await vi.waitFor(async () => expect((await client.call('hosts.list', {})).hosts.find((h) => h.sessionId === sessionId)?.state).toBe('idle'));
    heard.other.length = 0;
    await other.call('stream.watch', { sessionId });
    await vi.waitFor(() => expect(heard.other).toEqual(['clear:']));
    // A window gets every event; main only those it asked for, and never streamed text.
    await client.call('profiles.add', { name: 'Work', color: 'blue', configDir: join(folder, 'work-profile') }).catch(() => {});
    await vi.waitFor(() => expect(heard.windowEvents.has('profiles.changed')).toBe(true));
    // A round trip on main's port: anything sent to it before has arrived.
    await main.call('system.ping', { sentAt: Date.now() });
    expect(heard.main).toEqual([]);
    expect([...heard.mainEvents]).toEqual(['session.host']);
  });
});

describe('quick questions', () => {
  /** A session in /work/parser and one from before, in the folder questions used to share (known once the engine has a data folder). */
  function connectWithQuestion(sdk?: SdkRuntime) {
    const source = (dataDir: string): SessionSource => ({
      ...fakeSource,
      list: async () => [
        { sessionId: SESSION_ID, summary: 'Refactor parser', lastModified: 42, cwd: PARSER },
        { sessionId: '44444444-4444-4444-8444-444444444444', summary: 'What is a monad?', lastModified: 43, cwd: join(dataDir, 'questions') },
      ],
    });
    const connected = connect({ source, ...(sdk ? { sdk } : {}) });
    // No `seshboardHome` given: the engine uses a folder in its (temporary) data folder, never the real `~/.seshboard`.
    return { ...connected, questions: join(connected.dataDir, 'seshboard-home', 'questions'), legacy: join(connected.dataDir, 'questions') };
  }
  const today = () => {
    const at = new Date();
    return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
  };

  it('gives each new question a folder of its own in Seshboard\'s home folder, and leaves the old shared one alone', async () => {
    const created: Array<{ cwd?: string; model?: string; permissionMode?: string }> = [];
    const { client, questions, legacy } = connectWithQuestion(fakeSdk(created));
    expect(existsSync(questions)).toBe(false);
    await expect(client.call('questions.folder', {})).resolves.toEqual({ path: questions, legacy });
    expect(existsSync(questions)).toBe(true);
    // Deleted while the app runs: the next question makes it again.
    rmSync(questions, { recursive: true });
    await client.call('session.create', { cwd: questions, prompt: 'How do I change the lighting on my NuPhy keyboard?' });
    await client.call('session.create', { cwd: questions, prompt: 'How do I change the lighting on my NuPhy keyboard?' });
    const first = join(questions, `${today()}-change-lighting-nuphy-keyboard`);
    expect(created.map((c) => c.cwd)).toEqual([first, `${first}-2`]);
    expect(existsSync(first) && existsSync(`${first}-2`)).toBe(true);
    expect(created[0]).toMatchObject({ permissionMode: 'default' });
    // The old shared folder is never made, moved or linked.
    expect(existsSync(legacy)).toBe(false);
    // No checkout to branch from or switch, and no folder is made for a start that is refused.
    await expect(client.call('session.create', { cwd: questions, prompt: 'hi', worktree: { name: 'x', baseRef: 'fresh' } })).rejects.toMatchObject({ code: 'INVALID' });
    await expect(client.call('session.create', { cwd: questions, prompt: 'hi', checkoutBranch: 'main' })).rejects.toMatchObject({ code: 'INVALID' });
    expect(readdirSync(questions).sort()).toEqual([`${today()}-change-lighting-nuphy-keyboard`, `${today()}-change-lighting-nuphy-keyboard-2`]);
  });

  it('tells a question to ask before it builds a project in its folder', async () => {
    const created: Array<{ cwd?: string }> = [];
    const sdk = fakeSdk(created);
    // What each session reads after Claude Code's system prompt.
    const appended: string[] = [];
    const { client, questions } = connectWithQuestion({
      ...sdk,
      query: (args) => {
        const prompt = args.options?.systemPrompt;
        appended.push(typeof prompt === 'object' && !Array.isArray(prompt) && prompt.type === 'preset' ? (prompt.append ?? '') : '');
        return sdk.query(args);
      },
    });
    await client.call('session.create', { cwd: questions, prompt: 'Build me a CLI' });
    const folder = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-project-')));
    cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
    await client.call('session.create', { cwd: folder, prompt: 'Refactor' });
    await vi.waitFor(() => expect(appended).toHaveLength(2));
    expect(appended[0]).toContain('ask where it should live before you create files');
    expect(appended[1]).not.toContain('scratch folder');
  });

  it('keeps old and new questions under one Questions entry, never a project', async () => {
    const { client, questions, legacy } = connectWithQuestion(fakeSdk([]));
    const scanned = new Promise((resolve) => client.on('sessions.changed', resolve));
    await client.call('questions.folder', {});
    await scanned;
    const { sessions } = await client.call('sessions.list', {});
    // The question from before stays in its folder, filed under the questions folder.
    expect(sessions.find((s) => s.id === '44444444-4444-4444-8444-444444444444')).toMatchObject({ cwd: legacy, projectRoot: questions });
    expect(sessions.map((s) => s.projectRoot).sort()).toEqual([PARSER, questions].sort());
    expect((await client.call('projects.list', {})).projects.map((p) => p.root)).toEqual([PARSER]);
    for (const root of [questions, legacy, join(questions, '2026-12-14-x')]) {
      await expect(client.call('projects.add', { path: root })).rejects.toMatchObject({ code: 'INVALID' });
    }
    await expect(client.call('projects.rename', { root: questions, name: 'Questions' })).rejects.toMatchObject({ code: 'INVALID' });
    await expect(client.call('projects.setIcon', { root: questions, icon: { kind: 'emoji', value: '❓' } })).rejects.toMatchObject({ code: 'INVALID' });
    await expect(client.call('projects.setProfile', { root: legacy, profileId: null })).rejects.toMatchObject({ code: 'INVALID' });
    await expect(client.call('projects.setDefaults', { root: questions, defaults: {} })).rejects.toMatchObject({ code: 'INVALID' });
    expect((await client.call('projects.list', {})).projects.map((p) => p.root)).toEqual([PARSER]);
    // A question from before has no folder of its own: no hint, nothing to move.
    await expect(client.call('questions.hint', { sessionId: '44444444-4444-4444-8444-444444444444' })).resolves.toBeNull();
  });

  it('hints at a project once the folder has one, and Move takes it, the project and the session along', async () => {
    const created: Array<{ cwd?: string }> = [];
    const { client, questions } = connectWithQuestion(fakeSdk(created));
    const { sessionId } = await client.call('session.create', { cwd: questions, prompt: 'NuPhy lighting tool' });
    const folder = created[0]!.cwd!;
    // Notes only: no hint yet.
    writeFileSync(join(folder, 'notes.md'), '# Lighting');
    await expect(client.call('questions.hint', { sessionId })).resolves.toMatchObject({ folder, name: 'nuphy-lighting-tool', looksLikeProject: false });
    // A package.json in a folder Claude made: it looks like a project.
    mkdirSync(join(folder, 'nuphy-light'));
    writeFileSync(join(folder, 'nuphy-light', 'package.json'), '{}');
    const hint = await client.call('questions.hint', { sessionId });
    expect(hint).toMatchObject({ looksLikeProject: true });
    expect(hint!.suggested.startsWith(join(homedir(), 'Developer', 'nuphy-lighting-tool'))).toBe(true);
    // Refused inside the questions folder, and onto something that is there.
    await expect(client.call('questions.move', { sessionId, to: join(questions, 'elsewhere') })).rejects.toMatchObject({ code: 'INVALID' });
    const place = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-move-')));
    cleanups.push(() => rmSync(place, { recursive: true, force: true }));
    await expect(client.call('questions.move', { sessionId, to: place })).rejects.toMatchObject({ code: 'INVALID' });
    // Not while Claude works in it.
    const to = join(place, 'Developer', 'nuphy-lighting');
    await expect(client.call('questions.move', { sessionId, to })).rejects.toMatchObject({ code: 'SESSION_BUSY' });
    expect(existsSync(folder)).toBe(true);
    await client.call('session.close', { sessionId });
    await vi.waitFor(async () => expect((await client.call('hosts.list', {})).hosts.find((h) => h.sessionId === sessionId)?.state ?? 'closed').toBe('closed'));
    // Moved: the folder with what it had, a project, and the session goes on there.
    await expect(client.call('questions.move', { sessionId, to, gitInit: false })).resolves.toEqual({ path: to, gitInit: 'skipped' });
    expect(existsSync(folder)).toBe(false);
    expect(readFileSync(join(to, 'nuphy-light', 'package.json'), 'utf8')).toBe('{}');
    expect((await client.call('projects.list', {})).projects.map((p) => p.root)).toContain(to);
    await vi.waitFor(async () => expect((await client.call('hosts.list', {})).hosts.find((h) => h.sessionId === sessionId)?.cwd).toBe(to));
    // Moved once: no hint, nothing more to move.
    await expect(client.call('questions.hint', { sessionId })).resolves.toBeNull();
    await expect(client.call('questions.move', { sessionId, to: join(place, 'again') })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('turns the hint off for one question when asked', async () => {
    const created: Array<{ cwd?: string }> = [];
    const { client, questions } = connectWithQuestion(fakeSdk(created));
    const { sessionId } = await client.call('session.create', { cwd: questions, prompt: 'A script' });
    writeFileSync(join(created[0]!.cwd!, 'run.py'), 'print(1)');
    await expect(client.call('questions.hint', { sessionId })).resolves.toMatchObject({ looksLikeProject: true });
    await client.call('questions.dismissHint', { sessionId });
    await expect(client.call('questions.hint', { sessionId })).resolves.toBeNull();
    // The folder stays where it is.
    expect(existsSync(join(created[0]!.cwd!, 'run.py'))).toBe(true);
  });
});

describe('Claude profiles', () => {
  /** A minimal Claude Code transcript, read back through the real SDK. */
  const transcript = (configDir: string, sessionId: string, cwd: string, prompt: string) => {
    const dir = join(configDir, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
    mkdirSync(dir, { recursive: true });
    const at = new Date(Date.now() - 60_000).toISOString();
    const common = { sessionId, cwd, timestamp: at, entrypoint: 'cli', version: '2.1.0', isSidechain: false, userType: 'external' };
    writeFileSync(
      join(dir, `${sessionId}.jsonl`),
      [
        { ...common, type: 'user', uuid: `${sessionId.slice(0, 8)}-u`, parentUuid: null, message: { role: 'user', content: prompt } },
        { ...common, type: 'assistant', uuid: `${sessionId.slice(0, 8)}-a`, parentUuid: `${sessionId.slice(0, 8)}-u`, message: { role: 'assistant', model: 'm', content: [{ type: 'text', text: 'On it.' }] } },
      ]
        .map((line) => JSON.stringify(line))
        .join('\n') + '\n',
    );
  };

  it('lists, searches and runs sessions from two config folders, each with its own login', async () => {
    const previous = process.env.CLAUDE_CONFIG_DIR;
    const dataDir = mkdtempSync(join(tmpdir(), 'seshboard-engine-'));
    const personal = join(dataDir, 'claude');
    const work = join(dataDir, 'claude-work');
    const project = mkdtempSync(join(tmpdir(), 'seshboard-project-'));
    const PERSONAL_ID = '44444444-4444-4444-8444-444444444444';
    const WORK_ID = '55555555-5555-4555-8555-555555555555';
    transcript(personal, PERSONAL_ID, BLOG, 'Write the personal blog post');
    transcript(work, WORK_ID, project, 'Fix the quarterly report');
    writeFileSync(join(work, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'me@work.example', organizationName: 'Work Inc' } }));
    // A stand-in for Claude Code that records the environment each helper process gets.
    const envs: Array<Record<string, string | undefined>> = [];
    const sdk = async () =>
      ({
        query: ({ options }: { options: { env?: Record<string, string | undefined> } }) => {
          envs.push(options.env ?? {});
          return { supportedCommands: async () => [], close() {}, [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) };
        },
        startup: async () => ({ query: () => undefined, close() {} }),
      }) as never;
    // And the config folder each terminal gets.
    const terminalEnvs: Array<{ configDir: string | undefined; entrypoint: string | undefined }> = [];
    const engine = createEngine({
      dataDir,
      claudeConfigDir: personal,
      claudeBinary: '/nonexistent/claude',
      sdk,
      shellEnv: Promise.resolve({ shell: '/bin/zsh', env: { PATH: '', CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' }, resolved: false, durationMs: 0 }),
      spawnPty: async () => (_file, _args, options) => {
        terminalEnvs.push({ configDir: options.env.CLAUDE_CONFIG_DIR, entrypoint: options.env.CLAUDE_CODE_ENTRYPOINT });
        return { pid: 1, onData: () => ({ dispose() {} }), onExit: () => ({ dispose() {} }), write() {}, resize() {}, kill() {} };
      },
    });
    const { port1, port2 } = new MessageChannel();
    const detach = engine.attach(messagePortTransport(asDomPort(port1)));
    const client = createRpcClient<Contract>(messagePortTransport(asDomPort(port2)));
    cleanups.push(() => {
      client.dispose();
      detach();
      engine.close();
      port1.close();
      port2.close();
      rmSync(dataDir, { recursive: true, force: true });
      rmSync(project, { recursive: true, force: true });
      if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = previous;
    });
    const profileOf = async (id: string) => (await client.call('sessions.list', {})).sessions.find((s) => s.id === id)?.profileId;

    // One profile to start with: Claude Code's own folder.
    await until(async () => (await profileOf(PERSONAL_ID)) === 'default');
    expect((await client.call('profiles.list', {})).profiles).toMatchObject([{ id: 'default', builtin: true, isDefault: true, configDir: personal }]);
    expect(await profileOf(WORK_ID)).toBeUndefined();

    const { id: workId } = await client.call('profiles.add', { name: 'Work', color: 'blue', configDir: work });
    await expect(client.call('profiles.add', { name: 'Again', color: 'red', configDir: work })).rejects.toMatchObject({ code: 'DUPLICATE' });
    await until(async () => (await profileOf(WORK_ID)) === workId);
    expect(await profileOf(PERSONAL_ID)).toBe('default');
    expect((await client.call('profiles.list', {})).profiles.find((p) => p.id === workId)).toMatchObject({
      name: 'Work',
      builtin: false,
      isDefault: false,
      account: { email: 'me@work.example', organization: 'Work Inc' },
    });

    // Transcripts and search read each session from its own folder.
    const { messages } = await client.call('transcript.get', { sessionId: WORK_ID });
    expect(messages[0]?.blocks[0]).toEqual({ type: 'text', text: 'Fix the quarterly report' });
    await until(async () => (await client.call('search.query', { query: 'quarterly', limit: 10 })).hits.some((h) => h.sessionId === WORK_ID), 10_000);

    // New processes in a project get the profile it is linked to, else the default.
    await client.call('session.commands', { cwd: resolve('/tmp') });
    expect(envs.at(-1)?.CLAUDE_CONFIG_DIR).toBe(personal);
    expect(envs.at(-1)?.CLAUDE_CODE_ENTRYPOINT).toBe('seshboard');
    await client.call('projects.add', { path: project });
    await client.call('projects.setProfile', { root: project, profileId: workId });
    expect((await client.call('projects.list', {})).projects.find((p) => p.root === project)).toMatchObject({ profileId: workId });
    await client.call('session.commands', { cwd: project });
    expect(envs.at(-1)?.CLAUDE_CONFIG_DIR).toBe(work);
    expect(envs.at(-1)?.CLAUDE_CODE_ENTRYPOINT).toBe('seshboard');
    await client.call('profiles.setDefault', { id: workId });
    expect((await client.call('profiles.list', {})).defaultId).toBe(workId);
    await client.call('session.commands', { cwd: resolve('/var') });
    expect(envs.at(-1)?.CLAUDE_CONFIG_DIR).toBe(work);

    // A terminal can be opened with a profile of its own (Settings signs a new profile in that way), whatever its folder's is.
    await client.call('terminal.open', { sessionId: null, kind: 'shell', cols: 80, rows: 24, profileId: 'default' });
    expect(terminalEnvs.at(-1)).toEqual({ configDir: personal, entrypoint: undefined });
    await client.call('terminal.open', { sessionId: null, cwd: tmpdir(), kind: 'shell', cols: 80, rows: 24 });
    expect(terminalEnvs.at(-1)?.configDir).toBe(work);
    await expect(client.call('terminal.open', { sessionId: null, kind: 'claude', cols: 80, rows: 24, profileId: 'gone' })).rejects.toMatchObject({ code: 'NOT_FOUND' });

    // Removing the profile forgets its sessions and links; the folder stays.
    await expect(client.call('profiles.remove', { id: 'default' })).rejects.toMatchObject({ code: 'BUILTIN' });
    await client.call('profiles.remove', { id: workId });
    await until(async () => (await profileOf(WORK_ID)) === undefined);
    const after = await client.call('profiles.list', {});
    expect(after).toMatchObject({ defaultId: 'default', profiles: [{ id: 'default' }] });
    expect((await client.call('projects.list', {})).projects.find((p) => p.root === project)).toMatchObject({ profileId: null });
    expect(existsSync(join(work, '.claude.json'))).toBe(true);
  }, 30_000);

  it("starts fresh worktrees from a project's own default branch, and compares against it", async () => {
    const created: Array<{ cwd?: string; worktree?: string | null }> = [];
    const { client } = connect({ sdk: fakeSdk(created), path: process.env.PATH ?? '' });
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-default-branch-')));
    cleanups.push(() => rmSync(repo, { recursive: true, force: true }));
    const run = (...args: string[]) => git(repo, args);
    await run('init', '-q', '-b', 'main');
    await run('config', 'user.email', 'test@example.com');
    await run('config', 'user.name', 'Test');
    writeFileSync(join(repo, 'a.txt'), 'one\n');
    await run('add', '.');
    await run('commit', '-qm', 'initial');
    await run('switch', '-qc', 'dev');
    writeFileSync(join(repo, 'a.txt'), 'on dev\n');
    await run('commit', '-qam', 'dev');
    await run('switch', '-q', 'main');
    const dev = (await run('rev-parse', 'dev')).trim();

    await client.call('projects.add', { path: repo });
    expect((await client.call('worktree.status', { cwd: repo })).baseBranch).toBe('main');
    await client.call('projects.setDefaults', { root: repo, defaults: { model: null, effort: null, permissionMode: null, workspace: null, baseRef: null, branch: null, defaultBranch: 'dev' } });
    expect((await client.call('worktree.status', { cwd: repo })).baseBranch).toBe('dev');

    // Seshboard makes the worktree itself, from dev, instead of asking Claude Code for one from origin's HEAD.
    await client.call('session.create', { cwd: repo, prompt: 'hi', worktree: { name: 'from-dev', baseRef: 'fresh' } });
    await until(async () => created.length === 1);
    expect(created[0]!.worktree).toBeUndefined();
    expect(created[0]!.cwd).toBe(join(repo, '.claude', 'worktrees', 'from-dev'));
    expect((await git(created[0]!.cwd!, ['rev-parse', 'HEAD'])).trim()).toBe(dev);
  });

  it("fetches a new worktree's base while the prompt is written, so Start doesn't fetch it again", async () => {
    const created: Array<{ cwd?: string; worktree?: string | null }> = [];
    const { client } = connect({ sdk: fakeSdk(created), path: process.env.PATH ?? '' });
    const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-prefetch-')));
    cleanups.push(() => rmSync(scratch, { recursive: true, force: true }));
    const origin = join(scratch, 'origin');
    const repo = join(scratch, 'repo');
    mkdirSync(origin);
    const commit = (cwd: string, message: string) => git(cwd, ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', message]);
    await git(origin, ['init', '-q', '-b', 'dev']);
    await commit(origin, 'first');
    await git(scratch, ['clone', '-q', origin, repo]);
    await client.call('projects.add', { path: repo });
    await client.call('projects.setDefaults', { root: repo, defaults: { model: null, effort: null, permissionMode: null, workspace: null, baseRef: null, branch: null, defaultBranch: 'dev' } });

    await commit(origin, 'second');
    const second = (await git(origin, ['rev-parse', 'HEAD'])).trim();
    await client.call('worktree.prefetch', { cwd: repo, baseRef: 'fresh' });
    await until(async () => (await git(repo, ['rev-parse', 'refs/remotes/origin/dev'])).trim() === second);

    // Fresh enough: Start makes the worktree from what was fetched, without fetching (and finding the third commit).
    await commit(origin, 'third');
    await client.call('session.create', { cwd: repo, prompt: 'hi', worktree: { name: 'prefetched', baseRef: 'fresh' } });
    await until(async () => created.length === 1);
    expect((await git(created[0]!.cwd!, ['rev-parse', 'HEAD'])).trim()).toBe(second);
  });

  it('refuses a worktree name that is taken before the session opens', async () => {
    const created: Array<{ cwd?: string; worktree?: string | null }> = [];
    const { client } = connect({ sdk: fakeSdk(created), path: process.env.PATH ?? '' });
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-taken-')));
    cleanups.push(() => rmSync(repo, { recursive: true, force: true }));
    await git(repo, ['init', '-q', '-b', 'main']);
    await git(repo, ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'first']);
    await client.call('projects.add', { path: repo });
    mkdirSync(join(repo, '.claude', 'worktrees', 'taken'), { recursive: true });
    await expect(client.call('session.create', { cwd: repo, prompt: 'hi', worktree: { name: 'taken', baseRef: { branch: 'main' } } })).rejects.toMatchObject({ code: 'GIT_FAILED' });
    expect(created).toEqual([]);
  });

  describe('a worktree whose session never got in it', () => {
    const setUp = async () => {
      const created: Array<{ cwd?: string }> = [];
      const { client } = connect({ sdk: fakeSdk(created), path: process.env.PATH ?? '', spawnPty: async () => () => ({ pid: 999_996_001, onData: () => ({ dispose() {} }), onExit: () => ({ dispose() {} }), write() {}, resize() {}, kill() {} }) });
      const repo = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-again-')));
      cleanups.push(() => rmSync(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
      await git(repo, ['init', '-q', '-b', 'main']);
      writeFileSync(join(repo, 'a.txt'), 'one\n');
      writeFileSync(join(repo, '.env'), 'KEY=1\n');
      writeFileSync(join(repo, '.gitignore'), '.env\n.claude\n');
      writeFileSync(join(repo, '.worktreeinclude'), '.env\n');
      await git(repo, ['add', '.']);
      await git(repo, ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'first']);
      await client.call('projects.add', { path: repo });
      // `restartOf` is the session a message is sent again to; without it, New session asks.
      const start = async (restartOf?: string, branch = 'main') => (await client.call('session.create', { cwd: repo, prompt: 'hi', worktree: { name: 'fox', baseRef: { branch } }, ...(restartOf ? { restartOf } : {}) })).sessionId;
      const failed = (id: string) => until(async () => (await client.call('hosts.list', {})).hosts.find((h) => h.sessionId === id)?.state === 'error');
      return { client, created, repo, start, failed, folders: () => readdirSync(join(repo, '.claude', 'worktrees')), fox: join(repo, '.claude', 'worktrees', 'fox') };
    };
    const failingHook = (repo: string) => writeFileSync(join(repo, '.git', 'hooks', 'post-checkout'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    /** Git is busy with a worktree until `go`, then the hook ends with `then`. */
    const waitingHook = (repo: string, then: string) => {
      const go = join(repo, '.git', 'go');
      writeFileSync(join(repo, '.git', 'hooks', 'post-checkout'), `#!/bin/sh\nfor i in $(seq 200); do [ -e '${go.replaceAll('\\', '/')}' ] && break; sleep 0.05; done\n${then}\n`, { mode: 0o755 });
      return () => writeFileSync(go, '');
    };

    it('is used by the next start when that one was stopped while git made it', async () => {
      const { client, created, repo, start, folders, fox } = await setUp();
      await client.call('actions.save', { projectRoot: repo, action: { id: 'install', name: 'Install', command: 'npm ci', runOnWorktreeCreate: true } });
      const stopped = await start();
      await client.call('session.close', { sessionId: stopped });
      const sessionId = await start(stopped);
      await until(async () => created.length === 1);
      expect([created[0]!.cwd, folders()]).toEqual([fox, ['fox']]);
      // Set up once, for the session that is in it.
      const setups = async () => (await client.call('terminal.list', {})).terminals.map((t) => t.sessionId);
      await until(async () => (await setups()).includes(sessionId));
      expect(await setups()).toEqual([sessionId]);
      // A session got in it now, so New session can't have its name, also once that one ended.
      await client.call('session.close', { sessionId });
      await expect(start()).rejects.toMatchObject({ code: 'GIT_FAILED' });
      // The message box can't pick another name, so sending again from the first one gets one.
      await start(stopped);
      await until(async () => created.length === 2);
      expect(dirname(created[1]!.cwd!)).toBe(dirname(fox));
      expect(created[1]!.cwd).not.toBe(fox);
    });

    it('goes to one of two that send again at once, and the other gets one of its own', async () => {
      const { created, repo, start, failed, folders, fox } = await setUp();
      failingHook(repo);
      const first = await start();
      await failed(first);
      rmSync(join(repo, '.git', 'hooks', 'post-checkout'));
      await Promise.all([start(first), start(first)]);
      await until(async () => created.length === 2);
      expect(created.filter((c) => c.cwd === fox)).toHaveLength(1);
      expect(folders()).toHaveLength(2);
    });

    it('is free again when the start that would use it fails', async () => {
      const { client, created, repo, start, failed, fox } = await setUp();
      failingHook(repo);
      const first = await start();
      await failed(first);
      await expect(client.call('session.create', { cwd: repo, prompt: 'hi', worktree: { name: 'fox', baseRef: { branch: 'main' } }, profileId: 'gone', restartOf: first })).rejects.toThrow();
      await start(first);
      await until(async () => created.length === 1);
      expect(created[0]!.cwd).toBe(fox);
    });

    it('is not shared while its own session is still starting', async () => {
      const { created, start, fox } = await setUp();
      await start(await start());
      await until(async () => created.length === 2);
      expect(created.filter((c) => c.cwd === fox)).toHaveLength(1);
    });

    it('is refused to New session, also when no session is in it', async () => {
      const { repo, start, failed } = await setUp();
      failingHook(repo);
      await failed(await start());
      await expect(start()).rejects.toMatchObject({ code: 'GIT_FAILED' });
    });

    it('fails for the next start too when git, still at it then, leaves files out', async () => {
      const { client, created, repo, start, failed, fox } = await setUp();
      const go = waitingHook(repo, 'rm a.txt\nexit 1');
      const stopped = await start();
      await until(async () => existsSync(join(fox, 'a.txt')));
      await client.call('session.close', { sessionId: stopped });
      const next = await start(stopped);
      go();
      await failed(next);
      expect(created).toEqual([]);
    });

    it('is refused to a second New session before git has made its folder', async () => {
      const { repo, start } = await setUp();
      await git(repo, ['branch', 'dev']);
      const starts = await Promise.allSettled([start(), start(undefined, 'dev')]);
      expect(starts.map((s) => s.status)).toEqual(['fulfilled', 'rejected']);
      expect((starts[1] as PromiseRejectedResult).reason).toMatchObject({ code: 'GIT_FAILED' });
    });

    it('is not for an earlier start of the same name that never got a folder', async () => {
      const { created, repo, start, failed } = await setUp();
      const first = await start(undefined, 'gone');
      await failed(first);
      failingHook(repo);
      await failed(await start());
      await failed(await start(first, 'gone'));
      expect(created).toEqual([]);
    });

    it('is not for a start in another repository', async () => {
      const { client, created, repo, start, fox } = await setUp();
      const other = await setUp();
      const go = waitingHook(repo, '');
      const stopped = await start();
      await client.call('session.close', { sessionId: stopped });
      await client.call('session.create', { cwd: other.repo, prompt: 'hi', worktree: { name: 'fox', baseRef: { branch: 'main' } }, restartOf: stopped });
      go();
      await until(async () => created.length === 1);
      expect([created[0]!.cwd === fox, created[0]!.cwd]).toEqual([false, other.fox]);
    });

    it('stays with the first that sent again when a second one fails', async () => {
      const { client, created, repo, start, fox } = await setUp();
      const go = waitingHook(repo, '');
      const stopped = await start();
      await client.call('session.close', { sessionId: stopped });
      await start(stopped);
      await expect(client.call('session.create', { cwd: repo, prompt: 'hi', worktree: { name: 'fox', baseRef: { branch: 'main' } }, profileId: 'gone', restartOf: stopped })).rejects.toThrow();
      await start(stopped);
      go();
      await until(async () => created.length === 2);
      expect(created.filter((c) => c.cwd === fox)).toHaveLength(1);
    });

    it('gets another name when only its folder is left', async () => {
      const { created, repo, start, failed, fox } = await setUp();
      failingHook(repo);
      const first = await start();
      await failed(first);
      rmSync(join(repo, '.git', 'hooks', 'post-checkout'));
      await git(fox, ['switch', '-q', '--detach']);
      await git(repo, ['branch', '-q', '-D', 'worktree-fox']);
      rmSync(join(fox, 'a.txt'));
      await start(first);
      await until(async () => created.length === 1);
      expect(dirname(created[0]!.cwd!)).toBe(dirname(fox));
      expect(created[0]!.cwd).not.toBe(fox);
    });

    it('gets another name when only its branch is left', async () => {
      const { created, repo, start, failed, fox } = await setUp();
      failingHook(repo);
      const first = await start();
      await failed(first);
      rmSync(join(repo, '.git', 'hooks', 'post-checkout'));
      await git(repo, ['worktree', 'remove', '--force', fox]);
      await start(first);
      await until(async () => created.length === 1);
      expect(dirname(created[0]!.cwd!)).toBe(dirname(fox));
      expect(created[0]!.cwd).not.toBe(fox);
    });

    it('is used by the next start when a post-checkout hook failed, with the files a new one gets', async () => {
      const { created, repo, start, failed, folders, fox } = await setUp();
      failingHook(repo);
      const first = await start();
      await failed(first);
      expect(existsSync(join(fox, '.env'))).toBe(false);
      await start(first);
      await until(async () => created.length === 1);
      expect([created[0]!.cwd, folders(), existsSync(join(fox, '.env'))]).toEqual([fox, ['fox'], true]);
    });

    it('stays as it is when it misses files, and the next starts go on in one with another name', async () => {
      const { created, repo, start, failed, folders, fox } = await setUp();
      failingHook(repo);
      const first = await start();
      await failed(first);
      rmSync(join(fox, 'a.txt'));
      // The hook fails for the new one too, so it takes one more.
      const second = await start(first);
      await failed(second);
      await start(second);
      await until(async () => created.length === 1);
      const other = folders().filter((name) => name !== 'fox');
      expect([other.length, created[0]!.cwd]).toEqual([1, join(repo, '.claude', 'worktrees', other[0]!)]);
      expect(readdirSync(fox)).not.toContain('a.txt');
    });

    it('is left alone when another session is in it', async () => {
      const { client, created, repo, start, failed, fox } = await setUp();
      failingHook(repo);
      const first = await start();
      await failed(first);
      await client.call('session.create', { cwd: fox, prompt: 'here' });
      const second = await start(first);
      await failed(second);
      await start(second);
      await until(async () => created.length === 2);
      expect(created[0]!.cwd).toBe(fox);
      expect(created[1]!.cwd).not.toBe(fox);
      expect(dirname(created[1]!.cwd!)).toBe(dirname(fox));
    });
  });

  it('switches the branch of a checkout, keeps uncommitted work and refuses while Claude works there', async () => {
    const { client, dataDir } = connect();
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-switch-')));
    cleanups.push(() => rmSync(repo, { recursive: true, force: true }));
    const run = (...args: string[]) => git(repo, args);
    await run('init', '-q', '-b', 'main');
    await run('config', 'user.email', 'test@example.com');
    await run('config', 'user.name', 'Test');
    // Windows runners default to autocrlf, which makes the rewritten a.txt look modified to git.
    await run('config', 'core.autocrlf', 'false');
    writeFileSync(join(repo, 'a.txt'), 'one\n');
    await run('add', '.');
    await run('commit', '-qm', 'initial');
    await run('branch', 'feature');
    await run('switch', '-qc', 'other');
    writeFileSync(join(repo, 'a.txt'), 'committed on other\n');
    await run('commit', '-qam', 'other');
    await run('switch', '-q', 'main');

    // Another branch, with an uncommitted new file coming along.
    writeFileSync(join(repo, 'scratch.txt'), 'mine\n');
    await expect(client.call('git.switch', { cwd: repo, branch: 'feature' })).resolves.toEqual({ current: 'feature' });
    expect(readFileSync(join(repo, 'scratch.txt'), 'utf8')).toBe('mine\n');
    // The branch already checked out: nothing to do.
    await expect(client.call('git.switch', { cwd: repo, branch: 'feature' })).resolves.toEqual({ current: 'feature' });

    // A change git would overwrite: refused, and the working tree is unchanged.
    writeFileSync(join(repo, 'a.txt'), 'uncommitted\n');
    await expect(client.call('git.switch', { cwd: repo, branch: 'other' })).rejects.toMatchObject({ code: 'GIT_FAILED' });
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('uncommitted\n');
    expect((await client.call('git.branches', { cwd: repo })).current).toBe('feature');
    await expect(client.call('git.switch', { cwd: repo, branch: '--orphan' })).rejects.toMatchObject({ code: 'GIT_FAILED' });

    // A Claude Code session working in this checkout (a subfolder counts): refused until it is idle.
    writeFileSync(join(repo, 'a.txt'), 'one\n');
    mkdirSync(join(repo, 'src'));
    const registry = join(dataDir, 'claude', 'sessions');
    mkdirSync(registry, { recursive: true });
    const entry = (status: string) => JSON.stringify({ pid: process.pid, sessionId: '66666666-6666-4666-8666-666666666666', cwd: join(repo, 'src'), status, entrypoint: 'cli' });
    writeFileSync(join(registry, `${process.pid}.json`), entry('busy'));
    await expect(client.call('git.switch', { cwd: repo, branch: 'main' })).rejects.toMatchObject({ code: 'SESSION_BUSY' });
    expect((await client.call('git.branches', { cwd: repo })).current).toBe('feature');
    writeFileSync(join(registry, `${process.pid}.json`), entry('idle'));
    await expect(client.call('git.switch', { cwd: repo, branch: 'main' })).resolves.toEqual({ current: 'main' });

    // A branch only on a remote (the Branches tab's rows): git makes a local branch that tracks it.
    await run('remote', 'add', 'origin', join(repo, 'nowhere.git'));
    await run('update-ref', 'refs/remotes/origin/remote-only', 'other');
    await expect(client.call('git.switch', { cwd: repo, branch: 'remote-only' })).resolves.toEqual({ current: 'remote-only' });
    expect((await run('rev-parse', '--abbrev-ref', 'remote-only@{upstream}')).trim()).toBe('origin/remote-only');
  });

  it('refuses to switch, merge into or remove a checkout while another session works there', async () => {
    const { client, dataDir } = connect();
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-busy-')));
    cleanups.push(() => rmSync(repo, { recursive: true, force: true }));
    const run = (...args: string[]) => git(repo, args);
    await run('init', '-q', '-b', 'main');
    await run('config', 'user.email', 'test@example.com');
    await run('config', 'user.name', 'Test');
    writeFileSync(join(repo, 'a.txt'), 'one\n');
    await run('add', '.');
    await run('commit', '-qm', 'initial');
    await run('branch', 'feature');
    const tree = join(repo, '.worktrees', 'wt');
    await run('worktree', 'add', '-q', '-b', 'wt-branch', tree);
    await git(tree, ['commit', '-q', '--allow-empty', '-m', 'work']);

    const registry = join(dataDir, 'claude', 'sessions');
    mkdirSync(registry, { recursive: true });
    const busyIn = (cwd: string) =>
      writeFileSync(join(registry, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: '77777777-7777-4777-8777-777777777777', cwd, status: 'busy', entrypoint: 'cli' }));

    busyIn(repo);
    await expect(client.call('session.create', { cwd: repo, prompt: 'hi', checkoutBranch: 'feature' })).rejects.toMatchObject({ code: 'SESSION_BUSY' });
    expect((await client.call('git.branches', { cwd: repo })).current).toBe('main');
    await expect(client.call('worktree.finish', { sessionId: SESSION_ID, cwd: tree, action: 'merge' })).rejects.toMatchObject({ code: 'SESSION_BUSY' });

    busyIn(tree);
    await expect(client.call('worktree.finish', { sessionId: SESSION_ID, cwd: tree, action: 'remove' })).rejects.toMatchObject({ code: 'SESSION_BUSY' });
    expect(existsSync(tree)).toBe(true);
  });
});

describe('worktrees.list in a repository with many worktrees', () => {
  it('answers without the slow facts, then sends them as they are read', async () => {
    const { client } = connect({ worktreeFactsWaitMs: 0 });
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-many-worktrees-')));
    cleanups.push(() => rmSync(repo, { recursive: true, force: true }));
    const run = (cwd: string, ...args: string[]) => git(cwd, args);
    await run(repo, 'init', '-q', '-b', 'main');
    await run(repo, 'config', 'user.email', 'test@example.com');
    await run(repo, 'config', 'user.name', 'Test');
    writeFileSync(join(repo, 'a.txt'), 'one\n');
    await run(repo, 'add', '.');
    await run(repo, 'commit', '-qm', 'initial');
    const trees: string[] = [];
    for (let i = 0; i < 40; i++) {
      const tree = join(repo, '.worktrees', `wt-${i}`);
      await run(repo, 'worktree', 'add', '-q', '-b', `wt-${i}`, tree);
      trees.push(tree);
    }
    // One with a file nobody committed, one with a commit of its own.
    writeFileSync(join(trees[3]!, 'wip.txt'), 'wip\n');
    writeFileSync(join(trees[5]!, 'b.txt'), 'b\n');
    await run(trees[5]!, 'add', '.');
    await run(trees[5]!, 'commit', '-qm', 'own');

    const facts: WorktreeFacts[] = [];
    const pullRequests: Array<unknown> = [];
    client.on('worktrees.facts', (event) => event.root === repo && facts.push(...event.facts));
    client.on('worktrees.pullRequests', (event) => event.root === repo && pullRequests.push(event.pullRequests));

    const list = await client.call('worktrees.list', { root: repo });
    expect(list.worktrees).toHaveLength(41);
    // Rows and what is cheap are there at once; every slow fact is still to come, and says so.
    expect(list.worktrees.every((w) => w.factsPending)).toBe(true);
    expect(list.worktrees[0]).toMatchObject({ isMain: true, branch: 'main' });
    expect(list.worktrees.find((w) => w.name === 'wt-5')).toMatchObject({ branch: 'wt-5', missing: false, underClaudeDir: false });
    // No gh here (the test's PATH is empty): that is answered at once, with none known.
    expect(list.pullRequests).toBe(false);
    expect(list.pullRequestsPending).toBeUndefined();

    await vi.waitFor(() => expect(new Set(facts.map((f) => f.path)).size).toBe(41), { timeout: 60_000, interval: 50 });
    await vi.waitFor(() => expect(pullRequests).toEqual([null]));
    const full = mergeFacts(list, facts);
    expect(full.worktrees.some((w) => w.factsPending)).toBe(false);
    expect(full.worktrees.find((w) => w.name === 'wt-3')).toMatchObject({ uncommitted: 1, ahead: 0 });
    expect(full.worktrees.find((w) => w.name === 'wt-5')).toMatchObject({ uncommitted: 0, ahead: 1, unpushed: 1, merged: false });
    expect(full.worktrees.find((w) => w.name === 'wt-7')).toMatchObject({ uncommitted: 0, ahead: 0 });

    // Asked again, whatever it leaves pending (that depends on how long ago the facts were read) is told by events,
    // and nothing it does carry is a placeholder.
    const again = await client.call('worktrees.list', { root: repo });
    const asked = mergeFacts(again, facts);
    expect(asked.worktrees.some((w) => w.factsPending)).toBe(false);
    for (const w of again.worktrees.filter((x) => !x.factsPending)) {
      const { uncommitted, ahead, unpushed, merged } = full.worktrees.find((x) => x.path === w.path)!;
      expect(w).toMatchObject({ uncommitted, ahead, unpushed, merged });
    }

    // A caller that only needs names reads nothing in the background.
    const before = facts.length;
    const names = await client.call('worktrees.list', { root: repo, facts: false });
    expect(names.worktrees.every((w) => w.factsPending)).toBe(true);
    await new Promise((done) => setTimeout(done, 100));
    expect(facts.length).toBe(before);
  }, 120_000);
});

/**
 * A Copilot CLI whose every session is its own (an id each, the options it got, what it was sent), for a companion on
 * Copilot and the sessions around it.
 */
/** `ids`: how its sessions' ids start, so two engines in one test don't share them. */
function copilotSessions(ids = 'aaaaaaaa') {
  let count = 0;
  const started: Array<{ id: string; options: CopilotSessionOptions; sends: string[]; refuses: number; emit: (event: CopilotEvent) => void }> = [];
  const open = (id: string, options: CopilotSessionOptions): CopilotSdkSession => {
    /** `refuses`: how many of the next messages it takes no answer to. */
    const record = { id, options, sends: [] as string[], refuses: 0, emit: (_event: CopilotEvent) => {} };
    started.push(record);
    return {
      sessionId: id,
      on: (handler) => ((record.emit = handler), () => {}),
      send: async ({ prompt }) => {
        if (record.refuses-- > 0) throw new Error('timed out');
        record.refuses = 0;
        return record.sends.push(prompt), `m${record.sends.length}`;
      },
      abort: async () => {},
      setModel: async () => {},
      disconnect: async () => {},
      rpc: {
        mode: { set: async () => {} },
        commands: { list: async () => ({ commands: [] }), invoke: async () => ({ kind: 'completed' }) },
        mcp: { list: async () => ({ servers: [] }), enable: async () => {}, disable: async () => {}, restartServer: async () => {} },
        skills: { list: async () => ({ skills: [] }) },
        agent: { list: async () => ({ agents: [] }) },
        name: { set: async () => {} },
        history: { listRewindPoints: async () => ({ fileChangeTrackingEnabled: false, points: [] }), previewRewind: async () => ({ available: false, files: [] }), rewind: async () => ({ outcome: 'success', restoredFiles: [] }) },
        queue: { withdrawMessage: async () => ({ removed: false }) },
        tasks: { list: async () => ({ tasks: [] }), cancel: async () => ({ cancelled: false }) },
      },
    } as CopilotSdkSession;
  };
  const client: CopilotSdkClient = {
    start: async () => {},
    stop: async () => {},
    getAuthStatus: async () => ({ isAuthenticated: true, statusMessage: 'octocat' }),
    listModels: async () => [],
    createSession: async (options) => open(`${ids}-0000-4000-8000-${String(++count).padStart(12, '0')}`, options),
    resumeSession: async (id, options) => open(id, options),
  };
  return { client, started };
}

/** One call to a session's `seshboard` server, as its MCP server script makes it: a JSON line on the bridge's socket. */
function bridgeCall(env: Record<string, string>, tool: string, args: Record<string, unknown>): Promise<{ text: string; error?: boolean }> {
  return new Promise((done, failed) => {
    const socket = connectSocket(env.SESHBOARD_ORCHESTRATOR_SOCKET!);
    let buffered = '';
    socket.on('data', (chunk) => {
      buffered += chunk.toString();
      const newline = buffered.indexOf('\n');
      if (newline < 0) return;
      socket.end();
      done((JSON.parse(buffered.slice(0, newline)) as { result: { text: string; error?: boolean } }).result);
    });
    socket.on('error', failed);
    socket.write(`${JSON.stringify({ id: 1, token: env.SESHBOARD_ORCHESTRATOR_TOKEN, tool, args })}\n`);
  });
}

describe('a message from an agent on another computer (#419)', () => {
  it('reaches a linked session while its turn runs', async () => {
    const copilot = copilotSessions();
    const host = connect({ path: process.env.PATH ?? '', remote: testRemote(), sdk: fakeSdk([]), copilot: { createClient: async () => copilot.client, binary: async () => ({ path: '/fake/copilot', version: '1.0.125' }) } });
    const mine = connect({ remote: testRemote() });
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-message-')));
    cleanups.push(() => removeLater(repo));
    await git(repo, ['init', '-q', '-b', 'main']);
    await host.client.call('projects.add', { path: repo });
    const { id: profileId } = await host.client.call('profiles.add', { name: 'Copilot', color: 'purple', configDir: join(host.dataDir, 'copilot'), provider: 'copilot' });
    // Its turn never ends here: a message that waited for that would not arrive.
    const { sessionId } = await host.client.call('session.create', { cwd: repo, prompt: 'Run the tests', profileId });
    const { id: computerId } = await pairEngines(host, mine);
    await host.client.call('remote.setAgents', { deviceId: (await host.client.call('remote.status', {})).devices[0]!.id, policy: { level: 'message', projects: 'all', modeCap: 'none' } });
    const agent = { sessionId: SESSION_ID, title: 'Windows smoke' };
    const call = (method: ComputerMethod, params: object) => mine.client.call('computers.call', { computerId, method, params: { sessionId, agent, ...params } });
    await call('links.create', { peer: agent });
    await call('session.message', { text: 'The build is green' });
    const there = copilot.started.find((s) => s.id === sessionId)!;
    await until(async () => there.sends.some((s) => s.includes('The build is green')));
    // Sent as an agent's: one Copilot refuses waits in Up next instead of failing.
    there.refuses = 1;
    await call('session.message', { text: 'And the docs' });
    expect((await host.client.call('hosts.list', {})).hosts.find((h) => h.sessionId === sessionId)).toMatchObject({ state: 'running', queue: [{ text: expect.stringContaining('And the docs') }] });
  }, 120_000);
});

describe('an approval an agent passes on to its session on another computer, end to end', () => {
  it('asks on a card, then goes without one after Always allow, until that session leaves the project or you take it back', async () => {
    const [there, here] = [copilotSessions('bbbbbbbb'), copilotSessions()];
    const engineWith = (copilot: ReturnType<typeof copilotSessions>) => {
      const made = connect({ path: process.env.PATH ?? '', remote: testRemote(), sdk: fakeSdk([]), copilot: { createClient: async () => copilot.client, binary: async () => ({ path: '/fake/copilot', version: '1.0.125' }) } });
      made.engine.setOrchestratorServer({ command: '/Apps/Seshboard', args: ['/Apps/orchestrator-mcp.js'], env: {} });
      return made;
    };
    const [host, mine] = [engineWith(there), engineWith(here)];
    // The same project on both, by its folder's name; the host has another repository next to it.
    const folder = async (name: string) => {
      const base = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-relay-')));
      cleanups.push(() => removeLater(base));
      mkdirSync(join(base, name));
      await git(join(base, name), ['init', '-q', '-b', 'main']);
      return join(base, name);
    };
    const [appThere, infraThere, appHere] = [await folder('app'), await folder('infra'), await folder('app')];
    await host.client.call('projects.add', { path: appThere });
    await mine.client.call('projects.add', { path: appHere });
    const copilotProfile = async ({ client, dataDir }: typeof host) => (await client.call('profiles.add', { name: 'Copilot', color: 'purple', configDir: join(dataDir, 'copilot'), provider: 'copilot' })).id;
    await copilotProfile(host);
    const profileId = await copilotProfile(mine);
    const { id: computerId, computer } = await pairEngines(host, mine);
    await host.client.call('remote.setAgents', { deviceId: (await host.client.call('remote.status', {})).devices[0]!.id, policy: { level: 'message', projects: 'all', modeCap: 'none', relayApprovals: true } });
    await mine.client.call('computers.update', { id: computerId, agents: 'message' });
    const { name } = (await computer())!;

    const card = async ({ client }: typeof host) => {
      let found: PermissionRequest | undefined;
      await until(async () => !!(found = (await client.call('hosts.list', {})).permissions[0]), WAIT);
      return found!;
    };
    const { sessionId } = await mine.client.call('session.create', { cwd: appHere, prompt: 'Hi', profileId });
    const env = here.started.find((s) => s.id === sessionId)!.options.mcpServers!.seshboard!.env;
    const started = bridgeCall(env, 'start_session', { title: 'Fix it there', prompt: 'Fix it.', computer: name, agent: 'Copilot' });
    await mine.client.call('session.respond', { requestId: (await card(mine)).requestId, decision: { behavior: 'allow' } });
    const key = /remote:\S+?:[0-9a-f-]{36}/.exec((await started).text)![0];
    const child = there.started.at(-1)!;
    const relay = (text: string) => bridgeCall(env, 'message_session', { session: key, text, on_behalf_of_user: true });
    const arrived = (text: string) => until(async () => child.sends.some((s) => s.includes(text)), WAIT);

    // The card says what Always allow covers. Picked, the next one goes without a card. Not a rule for starts.
    const first = relay('Commit it.');
    const asked = await card(mine);
    expect(asked).toMatchObject({ alwaysLabel: `Allow any approval on ${name} in app`, description: expect.stringContaining('That can approve commits and pushes there.') });
    await mine.client.call('session.respond', { requestId: asked.requestId, decision: { behavior: 'allow', always: true } });
    expect((await first).text).toMatch(/^Sent to /);
    await arrived('Commit it.');
    expect(await computer()).toMatchObject({ relaysAllowed: [{ root: appHere, name: 'app' }], startsAllowed: [] });
    expect(await relay('Push it.')).toMatchObject({ text: expect.stringContaining('so no card asked') });
    await arrived('Push it.');

    // That session moved to another repository there: a card again, with no Always allow.
    const moved = bridgeCall(child.options.mcpServers!.seshboard!.env, 'switch_folder', { folder: infraThere });
    await host.client.call('session.respond', { requestId: (await card(host)).requestId, decision: { behavior: 'allow' } });
    expect((await moved).error).toBeFalsy();
    const elsewhere = relay('Push that too.');
    const again = await card(mine);
    expect(again.alwaysLabel).toBeNull();
    await mine.client.call('session.respond', { requestId: again.requestId, decision: { behavior: 'deny', message: 'No' } });
    expect((await elsewhere).text).toContain('nothing was sent');

    // Taken back in Settings, and gone with the project.
    await mine.client.call('computers.askRelaysAgain', { id: computerId, root: appHere });
    expect((await computer())!.relaysAllowed).toEqual([]);
    const db = new DatabaseSync(join(mine.dataDir, 'cache.sqlite'));
    db.prepare("INSERT INTO remote_relay_allows (computer_id, project_root, remote_project_id, project_name, allowed_at) VALUES (?, ?, 'p', 'app', 1)").run(computerId, appHere);
    await mine.client.call('projects.remove', { root: appHere });
    expect(db.prepare('SELECT COUNT(*) AS n FROM remote_relay_allows').get()).toEqual({ n: 0 });
    db.close();
  }, 120_000);
});

describe('Always allow for starts on this computer, end to end', () => {
  it('starts without a card after it, still asks for the rest, and goes with the project, the profile or your click', async () => {
    const copilot = copilotSessions();
    const { client, engine, dataDir } = connect({ path: process.env.PATH ?? '', sdk: fakeSdk([]), copilot: { createClient: async () => copilot.client, binary: async () => ({ path: '/fake/copilot', version: '1.0.125' }) } });
    engine.setOrchestratorServer({ command: '/Apps/Seshboard', args: ['/Apps/orchestrator-mcp.js'], env: {} });
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-allow-here-')));
    cleanups.push(() => removeLater(repo));
    await git(repo, ['init', '-q', '-b', 'main']);
    await client.call('projects.add', { path: repo });
    // An older session in the folder, which keeps it listed once it is no added project.
    const older = join(dataDir, 'copilot', 'session-state', 'cccccccc-0000-4000-8000-000000000001');
    mkdirSync(older, { recursive: true });
    writeFileSync(join(older, 'events.jsonl'), [{ type: 'session.start', id: 'e1', data: { context: { cwd: repo } } }, { type: 'user.message', id: 'u1', data: { content: 'Hi' } }].map((e) => JSON.stringify(e)).join('\n') + '\n');
    const { id: profileId } = await client.call('profiles.add', { name: 'Copilot', color: 'purple', configDir: join(dataDir, 'copilot'), provider: 'copilot' });
    const { sessionId } = await client.call('session.create', { cwd: repo, prompt: 'Hi', profileId });
    const env = copilot.started.find((s) => s.id === sessionId)!.options.mcpServers!.seshboard!.env;
    const card = async () => {
      let found: PermissionRequest | undefined;
      await until(async () => !!(found = (await client.call('hosts.list', {})).permissions[0]), WAIT);
      return found!;
    };
    const answer = async (decision: PermissionDecision) => {
      const request = await card();
      await client.call('session.respond', { requestId: request.requestId, decision });
      return request;
    };
    const deny = () => answer({ behavior: 'deny', message: 'No' });
    const start = (title: string, more: object = {}, from = env) => bridgeCall(from, 'start_session', { title, prompt: 'Do it.', workspace: 'current', ...more });
    const allowed = async () => (await client.call('projects.list', {})).projects.find((p) => p.root === repo)?.startsAllowed;
    expect(await allowed()).toEqual([]);
    const db = new DatabaseSync(join(dataDir, 'cache.sqlite'));
    const rows = () => db.prepare('SELECT project_root, profile_id FROM start_allows ORDER BY project_root, profile_id').all().map((r) => Object.values(r));

    const first = start('One');
    expect((await answer({ behavior: 'allow', always: true })).alwaysLabel).toBe(`Allow starts in ${basename(repo)} with Copilot`);
    expect((await first).text).toMatch(/^The user allowed it\. Started "One"/);
    expect(await allowed()).toEqual([profileId]);
    // From the session that asked and from the one it started.
    expect((await start('Two')).text).toContain('so no card asked. Started "Two"');
    expect((await start('Three', {}, copilot.started.at(-1)!.options.mcpServers!.seshboard!.env)).text).toContain('so no card asked. Started "Three"');

    // Another profile, hand_off and start_later ask as before.
    const claude = (await client.call('profiles.list', {})).profiles.find((p) => p.provider === 'claude')!.name;
    for (const call of [() => start('Four', { agent: claude }), () => bridgeCall(env, 'hand_off', { brief: 'Go on.' }), () => bridgeCall(env, 'start_later', { title: 'Later', prompt: 'x', when: 'reset' })]) {
      const asked = call();
      await deny();
      await asked;
    }

    // The card names the mode the start runs in, by the profile's own label. Copilot's Auto mode never asks, so it is
    // not covered, nor is a start from a session in Plan mode. The allow stays, and works again after.
    const described = async (title: string, more: object = {}) => {
      const asked = start(title, more);
      const { description, alwaysLabel } = await deny();
      await asked;
      return { description, alwaysLabel };
    };
    const uncovered = (mode: string, why: string) => ({ description: expect.stringMatching(new RegExp(`Its permission mode is ${mode}\\..*${why}`)), alwaysLabel: null });
    await client.call('projects.setDefaults', { root: repo, defaults: { permissionMode: 'auto' } });
    expect(await described('Auto')).toEqual(uncovered('Auto mode', 'never asks before it acts'));
    // Codex's neither: its sandbox does not reach the MCP tools it calls without asking.
    await client.call('profiles.add', { name: 'Codex', color: 'green', configDir: join(dataDir, 'codex'), provider: 'codex' });
    expect(await described('Sandboxed', { agent: 'Codex' })).toEqual(uncovered('Auto mode', 'never asks before it acts'));
    // Claude Code's Auto mode checks each action, so its card offers the allow. Copilot has no Bypass permissions.
    expect(await described('Checked', { agent: claude })).toMatchObject({ description: expect.stringContaining('Its permission mode is Auto mode.'), alwaysLabel: `Allow starts in ${basename(repo)} with ${claude}` });
    await client.call('projects.setDefaults', { root: repo, defaults: { permissionMode: 'bypassPermissions' } });
    expect(await described('Bypass', { agent: claude })).toEqual(uncovered('Bypass permissions', 'never asks before it acts'));
    expect((await start('First mode')).text).toContain('so no card asked');
    await client.call('projects.setDefaults', { root: repo, defaults: {} });
    await client.call('session.setPermissionMode', { sessionId, mode: 'plan' });
    expect(await described('Planned')).toEqual(uncovered('Accept edits', 'from a session in Plan mode'));
    await client.call('session.setPermissionMode', { sessionId, mode: 'default' });
    expect((await start('Covered')).text).toContain('so no card asked');
    expect(await allowed()).toEqual([profileId]);

    // Answered after its profile went, a card keeps nothing.
    const { id: spare } = await client.call('profiles.add', { name: 'Spare', color: 'green', configDir: join(dataDir, 'spare'), provider: 'copilot' });
    const orphan = start('Orphan', { agent: 'Spare' });
    await card();
    await client.call('profiles.remove', { id: spare });
    await answer({ behavior: 'allow', always: true });
    await orphan;
    expect(rows()).toEqual([[repo, profileId]]);

    // Taken back: a card again. Answered after the project went, it keeps nothing.
    await client.call('projects.askStartsAgain', { root: repo, profileId });
    expect(await allowed()).toEqual([]);
    const late = start('Late');
    await card();
    await client.call('projects.remove', { root: repo });
    await answer({ behavior: 'allow', always: true });
    await late;
    // Still listed for its sessions, but no added project: nothing to take an allow back in, so no offer.
    await until(async () => (await client.call('projects.list', {})).projects.find((p) => p.root === repo)?.added === false, WAIT);
    expect((await described('Loose')).alwaysLabel).toBeNull();
    await client.call('projects.add', { path: repo });
    expect(await allowed()).toEqual([]);

    // Removing the project clears it, and so does removing the profile. Neither touches another's.
    const add = db.prepare('INSERT INTO start_allows (project_root, profile_id, allowed_at) VALUES (?, ?, 1)');
    add.run(repo, profileId);
    add.run('/other', 'default');
    await client.call('projects.remove', { root: repo });
    expect(rows()).toEqual([['/other', 'default']]);
    add.run('/other', profileId);
    await client.call('profiles.remove', { id: profileId });
    expect(rows()).toEqual([['/other', 'default']]);
    // Before the folder goes: Windows does not remove one with an open file in it.
    db.close();
  }, 120_000);
});

describe('two paired computers with the same name', () => {
  it('names them apart for agents, refuses the shared name, and starts on the one picked by id', async () => {
    const copilot = copilotSessions();
    const mine = connect({ path: process.env.PATH ?? '', remote: testRemote(), sdk: fakeSdk([]), copilot: { createClient: async () => copilot.client, binary: async () => ({ path: '/fake/copilot', version: '1.0.125' }) } });
    mine.engine.setOrchestratorServer({ command: '/Apps/Seshboard', args: ['/Apps/orchestrator-mcp.js'], env: {} });
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-twins-')));
    cleanups.push(() => removeLater(base));
    const folder = async (name: string) => {
      mkdirSync(join(base, name, 'app'), { recursive: true });
      await git(join(base, name, 'app'), ['init', '-q', '-b', 'main']);
      return join(base, name, 'app');
    };
    // Both run on this computer, so both call themselves the same.
    const hosts = [connect({ remote: testRemote(), sdk: fakeSdk([]) }), connect({ remote: testRemote(), sdk: fakeSdk([]) })];
    for (const [i, host] of hosts.entries()) {
      await host.client.call('companions.create', { draft: { name: 'Nova', projects: null, profileId: null, model: null, effort: null, instructions: '' } });
      await host.client.call('projects.add', { path: await folder(`there-${i}`) });
      await pairEngines(host, mine);
    }
    const listed = async () => (await mine.client.call('computers.status', {})).computers;
    await until(async () => (await listed()).filter((c) => c.state === 'connected').length === 2, WAIT);
    const [a, b] = await listed();
    expect(a!.name).toBe(b!.name);
    // Agents may see what is there, on both sides.
    for (const host of hosts) await host.client.call('remote.setAgents', { deviceId: (await host.client.call('remote.status', {})).devices[0]!.id, policy: { level: 'read', projects: 'all', modeCap: 'none' } });
    for (const { id } of [a!, b!]) await mine.client.call('computers.update', { id, agents: 'read' });

    const here = await folder('here');
    await mine.client.call('projects.add', { path: here });
    const { id: profileId } = await mine.client.call('profiles.add', { name: 'Copilot', color: 'purple', configDir: join(mine.dataDir, 'copilot'), provider: 'copilot' });
    const { sessionId } = await mine.client.call('session.create', { cwd: here, prompt: 'Hi', profileId });
    const env = copilot.started.find((s) => s.id === sessionId)!.options.mcpServers!.seshboard!.env;
    const { text } = await bridgeCall(env, 'list_computers', {});
    for (const c of [a!, b!]) expect(text).toContain(`- ${c.name} (${c.id}): connected, has this project`);
    // The companions of both are listed; with one computer picked, only that one's.
    const novas = (answer: { text: string }) => [a!, b!].filter((c) => answer.text.includes(`- companion:Nova@${c.name} (${c.id}) `));
    expect(novas({ text })).toEqual([a, b]);
    expect(novas(await bridgeCall(env, 'find_sessions', { computer: b!.id }))).toEqual([b]);

    const start = (computer: string) => bridgeCall(env, 'start_session', { title: 'Fix it there', prompt: 'Fix it.', computer });
    for (const refused of [await start(a!.name), await bridgeCall(env, 'message_session', { session: `companion:Nova@${a!.name}`, text: 'Hi' })]) {
      expect(refused).toMatchObject({ error: true, text: expect.stringContaining('More than one paired computer is called') });
      expect(refused.text).toContain(b!.id);
    }
    // By its id, and the card says which of the two it is.
    const started = start(b!.id);
    let card: PermissionRequest | undefined;
    await until(async () => !!(card = (await mine.client.call('hosts.list', {})).permissions[0]), WAIT);
    expect(JSON.stringify(card)).toContain(`${b!.name} (${b!.id})`);
    await mine.client.call('session.respond', { requestId: card!.requestId, decision: { behavior: 'deny', message: 'No' } });
    expect((await started).text).toContain(b!.id);

    // Release on, saved by a name: the id of the one that has it, and as it was while two do.
    const nova = await mine.client.call('companions.create', { draft: { name: 'Nova', projects: null, profileId: null, model: null, effort: null, instructions: '' } });
    const releaseOn = async (computer: string) => {
      const { work } = (await mine.client.call('companions.list', {})).companions[0]!;
      await mine.client.call('companions.setWork', { id: nova.id, work: { ...work, events: { ...work.events, 'beta-commits': { ...work.events['beta-commits'], computer } } } });
      return (await mine.client.call('companions.list', {})).companions[0]!.work.events['beta-commits'].computer;
    };
    expect(await releaseOn(a!.name)).toBe(a!.name);
    await mine.client.call('computers.update', { id: b!.id, name: 'Studio' });
    expect(await releaseOn('studio')).toBe(b!.id);
  }, 120_000);
});

describe('a companion on another agent (#424), end to end', () => {
  it('runs on Copilot: its role and server, @Nova, a message behind a card, start_session under its rules, Activity, Pause and the phone', async () => {
    const copilot = copilotSessions();
    const { engine, client: rpc, dataDir } = connect({ path: process.env.PATH ?? '', sdk: fakeSdk([]), copilot: { createClient: async () => copilot.client, binary: async () => ({ path: '/fake/copilot', version: '1.0.125' }) } });
    engine.setOrchestratorServer({ command: '/Apps/Seshboard', args: ['/Apps/orchestrator-mcp.js'], env: {} });
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-companion-')));
    cleanups.push(() => rmSync(repo, { recursive: true, force: true }));
    await git(repo, ['init', '-q', '-b', 'main']);
    await rpc.call('projects.add', { path: repo });
    const { id: profileId } = await rpc.call('profiles.add', { name: 'Copilot', color: 'purple', configDir: join(dataDir, 'copilot'), provider: 'copilot' });
    const idle = (id: string) => copilot.started.filter((s) => s.id === id).forEach((s) => s.emit({ type: 'session.idle', data: {} }));
    const permissionIn = async (sessionId: string) => {
      let found: string | undefined;
      await until(async () => !!(found = (await rpc.call('hosts.list', {})).permissions.find((p) => p.sessionId === sessionId)?.requestId));
      return found!;
    };

    // Its own session on Copilot, in its folder: its role as the system message, and the server in the companion role.
    const { id, sessionId } = await rpc.call('companions.create', { draft: { name: 'Nova', projects: null, profileId, model: null, effort: null, instructions: 'Keep pull requests small.' } });
    expect(sessionId).toBe(copilot.started[0]!.id);
    const own = copilot.started[0]!;
    expect(own.options.systemMessage?.content).toContain('You are Nova');
    expect(own.options.systemMessage?.content).toContain('Keep pull requests small.');
    expect(own.options.mcpServers?.seshboard?.env.SESHBOARD_ORCHESTRATOR_ROLE).toBe('companion');
    const novaEnv = own.options.mcpServers!.seshboard!.env;
    expect((await rpc.call('companions.list', {})).companions[0]).toMatchObject({ id, agent: 'GitHub Copilot', lookAvailable: true, sessionId });
    idle(sessionId!);

    // @Nova from another session: it reaches Nova's chat, with that session linked.
    await rpc.call('companions.message', { id, text: 'check the build', fromSessionId: SESSION_ID, attachments: [] });
    await until(async () => own.sends.some((s) => s.includes('check the build')));

    // Another session's agent messages Nova: a card in that session first, then the message arrives.
    const other = await rpc.call('session.create', { cwd: repo, prompt: 'Hi', profileId });
    const otherSession = copilot.started.find((s) => s.id === other.sessionId)!;
    expect(otherSession.options.mcpServers?.seshboard?.env.SESHBOARD_ORCHESTRATOR_ROLE).toBe('session');
    idle(other.sessionId);
    const messaged = bridgeCall(otherSession.options.mcpServers!.seshboard!.env, 'message_session', { session: 'companion:Nova', text: 'The build is green' });
    await rpc.call('session.respond', { requestId: await permissionIn(other.sessionId), decision: { behavior: 'allow' } });
    expect((await messaged).error).toBeFalsy();
    // Steered: it arrives while Nova's turn on the question above still runs.
    await until(async () => own.sends.some((s) => s.includes('The build is green')));
    // As an agent's: one Copilot refuses waits in Up next instead of failing.
    own.refuses = 1;
    expect((await bridgeCall(otherSession.options.mcpServers!.seshboard!.env, 'message_session', { session: 'companion:Nova', text: 'And the docs' })).error).toBeFalsy();
    idle(sessionId!);
    await until(async () => own.sends.some((s) => s.includes('And the docs')));
    idle(sessionId!);

    // start_session: Ask (a card in Nova's chat), then Allow (none), then Block (refused).
    const asked = bridgeCall(novaEnv, 'start_session', { project: repo, title: 'Fix the parser', prompt: 'Fix it.', workspace: 'current' });
    await rpc.call('session.respond', { requestId: await permissionIn(sessionId!), decision: { behavior: 'allow' } });
    const first = await asked;
    expect(first.error).toBeFalsy();
    expect(first.text).toMatch(/as session \S+/);
    await rpc.call('companions.setRule', { id, projectRoot: null, tool: 'start_session', choice: 'allow' });
    const allowed = await bridgeCall(novaEnv, 'start_session', { project: repo, title: 'Add a test', prompt: 'Add it.', workspace: 'current' });
    expect(allowed.text).toMatch(/^The user allowed it\. Started/);
    await rpc.call('companions.setRule', { id, projectRoot: null, tool: 'start_session', choice: 'block' });
    const blocked = await bridgeCall(novaEnv, 'start_session', { project: repo, title: 'Nope', prompt: 'No.', workspace: 'current' });
    expect(blocked.error).toBe(true);

    // Activity: what it started, and its tokens.
    const listed = (await rpc.call('companions.list', {})).companions[0]!;
    expect(listed.started.map((s) => s.title)).toEqual(expect.arrayContaining(['Fix the parser', 'Add a test']));
    expect(await rpc.call('companions.activity', { id })).toEqual({ own: expect.objectContaining({ today: expect.any(Number) }), started: expect.objectContaining({ week: expect.any(Number) }) });

    // Paused, it starts nothing, even under Allow.
    await rpc.call('companions.setRule', { id, projectRoot: null, tool: 'start_session', choice: 'allow' });
    await rpc.call('companions.setPaused', { id, paused: true });
    const paused = await bridgeCall(novaEnv, 'start_session', { project: repo, title: 'Later', prompt: 'Later.', workspace: 'current' });
    expect(paused.error).toBe(true);
    expect(paused.text).toMatch(/paused/i);

    // On the phone: Nova with its chat, paused, and what it started.
    const phone = remoteCompanions((await rpc.call('companions.list', {})).companions, [], new Map());
    expect(phone).toEqual([expect.objectContaining({ id, name: 'Nova', sessionId, paused: true, started: expect.arrayContaining([expect.any(String), expect.any(String)]) })]);
  });
});

describe('a session whose folder was removed', () => {
  /** A repository and a worktree under .claude/worktrees that a session runs in, until its agent removes it. */
  async function worktreeSession() {
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-moved-')));
    cleanups.push(() => {
      try {
        rmSync(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch {
        // On Windows the engine, closed by a later cleanup, can still hold the folder (EPERM). A temp folder left behind is harmless.
      }
    });
    await git(repo, ['init', '-q', '-b', 'main']);
    writeFileSync(join(repo, 'a.txt'), 'a\n');
    await git(repo, ['add', '.']);
    await git(repo, ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'one']);
    const worktree = join(repo, '.claude', 'worktrees', 'keen-falcon');
    await git(repo, ['worktree', 'add', '-q', '-b', 'keen-falcon', worktree]);
    const source: SessionSource = { ...fakeSource, list: async () => [{ sessionId: SESSION_ID, summary: 'Clean up', lastModified: 42, cwd: worktree }] };
    return { repo, worktree, source, remove: () => git(repo, ['worktree', 'remove', worktree]) };
  }
  /** Terminals that only record where they would start. */
  const recordingPty = (cwds: string[], ends: Array<() => void> = []): EngineOptions['spawnPty'] => async () => (_file, _args, options) => {
    cwds.push(options.cwd);
    return { pid: 999_997_000 + cwds.length, onData: () => ({ dispose() {} }), onExit: (listener) => (ends.push(() => listener({ exitCode: 0 })), { dispose() {} }), write() {}, resize() {}, kill() {} };
  };
  const indexed = (client: RpcClient<Contract>) => until(async () => (await client.call('sessions.list', {})).sessions.some((s) => s.id === SESSION_ID));
  const notices = async (client: RpcClient<Contract>) => (await client.call('transcript.get', { sessionId: SESSION_ID })).messages.filter((m) => m.role === 'system').map((m) => m.blocks.map((b) => (b.type === 'text' ? b.text : '')).join('\n'));

  it('runs the run button in the main checkout, says so in the session, and never makes the folder again', async () => {
    const { repo, worktree, source, remove } = await worktreeSession();
    const cwds: string[] = [];
    const { client } = connect({ source, spawnPty: recordingPty(cwds) });
    await indexed(client);
    await remove();
    // The window still has the old folder: the session's, as Claude Code recorded it.
    const run = await client.call('terminal.run', { sessionId: SESSION_ID, cwd: worktree, command: 'ls' });
    expect(run.cwd).toBe(repo);
    expect(cwds).toEqual([repo]);
    expect(existsSync(worktree)).toBe(false);
    expect(await notices(client)).toEqual([expect.stringContaining(`Folder ${worktree} was removed, now running in ${repo}`)]);
    // The shell tab (⌘J) of the session goes there too, and the move is said once.
    const shellTab = await client.call('terminal.open', { sessionId: SESSION_ID, cwd: worktree, kind: 'shell', cols: 80, rows: 24 });
    expect(shellTab.cwd).toBe(repo);
    expect(await notices(client)).toHaveLength(1);
  });

  it('pulls, pushes and makes a pull request in the checkout of a session on another computer (#551)', async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-git-there-')));
    cleanups.push(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
    const [repo, bare] = [join(base, 'repo'), join(base, 'remote.git')];
    await git(base, ['init', '-q', '--bare', '-b', 'main', bare]);
    await git(base, ['init', '-q', '-b', 'main', repo]);
    for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']] as const) await git(repo, ['config', key, value]);
    await git(repo, ['remote', 'add', 'origin', bare]);
    await git(repo, ['commit', '-q', '--allow-empty', '-m', 'First']);
    await git(repo, ['push', '-q', '-u', 'origin', 'main']);
    await git(repo, ['push', '-q', 'origin', 'main:dev']);
    await git(repo, ['switch', '-q', '-c', 'feat/there']);
    await git(repo, ['commit', '-q', '--allow-empty', '-m', 'Made there']);
    // Never the machine's own gh.
    vi.stubEnv('SESHBOARD_GH', join(base, 'no-gh'));
    cleanups.push(() => vi.unstubAllEnvs());

    const cwds: string[] = [];
    const ends: Array<() => void> = [];
    const source: SessionSource = { ...fakeSource, list: async () => [{ sessionId: SESSION_ID, summary: 'Refactor parser', lastModified: Date.now(), cwd: repo }] };
    const host = connect({ remote: testRemote(), source, spawnPty: recordingPty(cwds, ends), path: process.env.PATH });
    const mine = connect({ remote: testRemote() });
    await host.client.call('companion.focus', { sessionId: null, scope: 'all' });
    await until(async () => (await host.client.call('sessions.list', {})).sessions.some((s) => s.id === SESSION_ID && s.cwd === repo), WAIT);
    const { id: computerId } = await pairEngines(host, mine);
    const ask = (method: ComputerMethod, params: object = {}) => mine.client.call('computers.call', { computerId, method, params: { sessionId: SESSION_ID, ...params } });
    await expect(ask('git.status')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await host.client.call('remote.setAccess', { deviceId: (await host.client.call('remote.status', {})).devices[0]!.id, access: 'full' });

    expect(await ask('git.status')).toMatchObject({ status: { branch: 'feat/there', ahead: 1, upstream: null, hasRemote: true }, readOnly: false });
    // In a terminal of that session, in its folder there.
    const { terminalId } = (await ask('git.sync', { action: 'push' })) as { terminalId: string };
    expect((await mine.client.call('computers.terminals', { computerId })).terminals).toEqual([expect.objectContaining({ id: `remote:${computerId}:${terminalId}`, sessionId: `remote:${computerId}:${SESSION_ID}`, title: 'Push' })]);
    expect(cwds).toEqual([repo]);
    expect(await ask('git.prDraft')).toMatchObject({ branch: 'feat/there', base: 'main', commits: ['Made there'], gh: { installed: false } });
    // The project's own default branch there, once it has one.
    await host.client.call('projects.add', { path: repo });
    await host.client.call('projects.setDefaults', { root: repo, defaults: { defaultBranch: 'dev' } });
    expect(await ask('git.prDraft')).toMatchObject({ base: 'dev' });

    // The branch is pushed there, and this computer hears each step, up to the gh that isn't there.
    const steps: string[] = [];
    mine.client.on('computers.event', (event) => void (event.name === 'git.pr' && steps.push((event.payload as { step: string }).step)));
    await ask('git.prCreate', { jobId: 'job', title: 'Made there', body: '', base: 'main' });
    await until(async () => steps.includes('failed'), WAIT);
    expect(steps[0]).toBe('push');
    expect((await git(bare, ['branch', '--list', 'feat/there'])).trim()).toBe('feat/there');

    // Files lists again once a terminal there ends (a pull), not half a minute later.
    const listed = async () => ((await ask('files.list')) as { files: string[] }).files;
    expect(await listed()).toEqual([]);
    writeFileSync(join(repo, 'pulled.txt'), 'x');
    ends[0]!();
    expect(await listed()).toEqual(['pulled.txt']);

    // Another branch is checked out there than the window shows: nothing of it is committed or leaves that computer.
    const { status } = (await ask('git.status')) as { status: { path: string; branch: string } };
    const seen = { path: status.path, branch: status.branch };
    await git(repo, ['switch', '-q', '-c', 'wip/private']);
    await git(repo, ['commit', '-q', '--allow-empty', '-m', 'Not for others']);
    const changed = { code: 'CHANGED', message: expect.stringContaining('on wip/private now, not on feat/there') };
    await expect(ask('git.prCreate', { jobId: 'job-2', title: 'Made there', body: '', base: 'main', seen })).rejects.toMatchObject(changed);
    await expect(ask('git.sync', { action: 'push', seen })).rejects.toMatchObject(changed);
    await expect(ask('git.sync', { action: 'pull', seen })).rejects.toMatchObject(changed);
    await expect(ask('git.commit', { message: 'Mine', seen })).rejects.toMatchObject(changed);
    expect(cwds).toEqual([repo]);
    expect((await git(bare, ['branch', '--format=%(refname:short)'])).trim().split('\n')).toEqual(['dev', 'feat/there', 'main']);
    // A fetch changes nothing there, and the same branch in another folder is another checkout too.
    await ask('git.sync', { action: 'fetch', seen });
    await expect(ask('git.sync', { action: 'push', seen: { path: '/elsewhere', branch: 'wip/private' } })).rejects.toMatchObject({ code: 'CHANGED' });
    // After a commit whose answer got lost: what isn't staged stays out.
    await expect(ask('changes.commit', { message: 'Mine', branch: 'feat/there' })).rejects.toMatchObject(changed);
    await expect(ask('changes.commit', { message: 'Mine', branch: null })).rejects.toMatchObject({ code: 'CHANGED' });
    await expect(ask('git.commit', { message: 'Again', staged: true })).rejects.toMatchObject({ code: 'NOTHING_TO_COMMIT', message: expect.stringContaining('Nothing is staged any more') });
    expect(await git(repo, ['diff', '--cached', '--name-only'])).toBe('');
    expect(await ask('changes.commit', { message: 'Pulled', branch: 'wip/private' })).toMatchObject({ ok: true });
  }, 120_000);

  it('takes a picture of the page an agent has open there, by the session alone, without the address’s query (#551)', async () => {
    const asked: unknown[] = [];
    let answer: BrowserToolResult = { text: '', image: { data: 'anBn', mimeType: 'image/jpeg' }, url: 'https://portal.example/apps?code=secret#token' };
    // Recent, so the host lists it for its paired computers.
    const source: SessionSource = { ...fakeSource, list: async () => [{ sessionId: SESSION_ID, summary: 'Refactor parser', lastModified: Date.now(), cwd: PARSER }] };
    const host = connect({
      remote: testRemote(),
      source,
      browser: async (request) => {
        asked.push(request);
        // Live: a picture, then no page, then the reason there is none.
        if (typeof request.watch === 'object' && 'after' in request.watch) {
          const frame = Math.min(request.watch.after + 1, 3);
          if (frame > 1) await new Promise((r) => setTimeout(r, 20));
          return [{ ...answer, frame }, { text: '', frame }, { text: 'No Seshboard window is open there.', error: true, frame }][frame - 1]!;
        }
        return answer;
      },
    });
    const mine = connect({ remote: testRemote() });
    await host.client.call('companion.focus', { sessionId: null, scope: 'all' });
    await until(async () => (await host.client.call('sessions.list', {})).sessions.some((s) => s.id === SESSION_ID), WAIT);
    const { id: computerId, computer } = await pairEngines(host, mine);
    const look = () => mine.client.call('computers.call', { computerId, method: 'browser.picture', params: { sessionId: SESSION_ID } });
    const deviceId = (await host.client.call('remote.status', {})).devices[0]!.id;
    await host.client.call('remote.setAccess', { deviceId, access: 'full' });
    await expect(look()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await host.client.call('remote.setBrowser', { deviceId, on: true });

    expect(await look()).toEqual({ picture: { data: 'anBn', mimeType: 'image/jpeg', url: 'https://portal.example/apps' } });
    expect(asked).toEqual([{ sessionId: SESSION_ID, tool: 'screenshot', args: {}, watch: true }]);
    answer = { text: '' };
    expect(await look()).toEqual({ picture: null });
    answer = { text: 'The browser is off there.', error: true };
    await expect(look()).rejects.toMatchObject({ message: 'The browser is off there.' });

    answer = { text: '', image: { data: 'anBn', mimeType: 'image/jpeg' }, url: 'https://portal.example/apps?code=secret#token' };
    const heard: unknown[] = [];
    mine.client.on('computers.page', (event) => heard.push(event));
    await mine.client.call('computers.watchPage', { computerId, sessionId: SESSION_ID });
    await until(async () => heard.length === 3, WAIT);
    const of = (line: unknown) => ({ computerId, sessionId: SESSION_ID, line });
    expect(heard).toEqual([of({ page: { data: 'anBn', url: 'https://portal.example/apps' } }), of({ page: null }), of({ stopped: 'No Seshboard window is open there.' })]);
    expect((await host.client.call('remote.status', {})).watching).toHaveLength(1);
    // Taken over: what is done here reaches the page there, and someone there can take it back.
    const input = (what: AgentPageInput) => mine.client.call('computers.pageInput', { computerId, sessionId: SESSION_ID, input: what });
    const pushed: RemoteStatus[] = [];
    host.client.on('remote.changed', (status) => void pushed.push(status));
    await input({ control: true });
    await input({ text: 'hello' });
    await until(async () => asked.some((r) => JSON.stringify(r).includes('"watch":{"act":{"text":"hello"}}')), WAIT);
    expect((await host.client.call('remote.status', {})).watching).toMatchObject([{ control: true }]);
    // The windows there hear it by themselves: the sign with Take back.
    await until(async () => pushed.at(-1)?.watching?.[0]?.control === true, WAIT);
    await host.client.call('remote.takeBackPage', { sessionId: SESSION_ID });
    await until(async () => pushed.at(-1)?.watching?.length === 1 && !pushed.at(-1)!.watching![0]!.control, WAIT);
    expect((await host.client.call('remote.status', {})).watching?.[0]?.control).toBeUndefined();
    await until(async () => JSON.stringify(heard.at(-1)).includes('"control":false'), WAIT);
    await mine.client.call('computers.unwatchPage', { computerId, sessionId: SESSION_ID });
    await until(async () => !(await host.client.call('remote.status', {})).watching?.length, WAIT);
  }, 120_000);

  it('sends a terminal of another computer there, and never opens or types into one here instead (#551)', async () => {
    const cwds: string[] = [];
    const { client } = connect({ spawnPty: recordingPty(cwds), remote: { appVersion: '1.0.0', identity: async () => null, deviceKey: async () => null } });
    const id = 'remote:pc:t1';
    const gone = { code: 'NOT_FOUND', message: 'This computer isn’t paired' };
    await expect(client.call('terminal.open', { sessionId: 'remote:pc:s1', kind: 'shell', cols: 80, rows: 24 })).rejects.toMatchObject(gone);
    await expect(client.call('terminal.open', { sessionId: 'remote:pc:s1', kind: 'claude', cols: 80, rows: 24 })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(client.call('terminal.attach', { id })).rejects.toMatchObject(gone);
    await expect(client.call('terminal.write', { id, data: 'x' })).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await expect(client.call('terminal.write', { id, data: 'x', whenReady: true })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    for (const method of ['terminal.restart', 'terminal.stop', 'terminal.close'] as const) await expect(client.call(method, { id })).rejects.toMatchObject(gone);
    await expect(client.call('computers.terminals', { computerId: 'pc' })).rejects.toMatchObject(gone);
    // A code block of a session there doesn't run here.
    await expect(client.call('terminal.run', { sessionId: 'remote:pc:s1', cwd: tmpdir(), command: 'ls' })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    // Nor does git or an action, and a commit stages nothing first.
    const repo = mkdtempSync(join(tmpdir(), 'seshboard-not-there-'));
    cleanups.push(() => rmSync(repo, { recursive: true, force: true }));
    execFileSync('git', ['init', '-q'], { cwd: repo });
    writeFileSync(join(repo, 'a.txt'), 'a');
    const there = { sessionId: 'remote:pc:s1', cwd: repo };
    await expect(client.call('git.sync', { ...there, action: 'push' })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(client.call('git.commit', { ...there, message: 'No' })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    expect(String(execFileSync('git', ['status', '--porcelain'], { cwd: repo }))).toBe('?? a.txt\n');
    await expect(client.call('worktree.finish', { ...there, action: 'remove', deleteBranch: false })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await client.call('actions.save', { projectRoot: repo, action: { id: 'list', name: 'List', command: 'ls' } });
    await expect(client.call('actions.run', { ...there, projectRoot: repo, id: 'list' })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    // An id the windows take for one there, that doesn't read back as a key, never reaches a terminal here.
    for (const bad of ['remote:pc:s1\n', 'remote:pc:s1 ', 'remote:pc:a\u2028b']) {
      await expect(client.call('terminal.open', { sessionId: bad, kind: 'shell', cols: 80, rows: 24 })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
      for (const method of ['terminal.attach', 'terminal.restart', 'terminal.stop', 'terminal.close'] as const) await expect(client.call(method, { id: bad })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
      await expect(client.call('terminal.write', { id: bad, data: 'x' })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
      await expect(client.call('terminal.resize', { id: bad, cols: 90, rows: 30 })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
      await expect(client.call('terminal.detach', { id: bad })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    }
    // Leaving one that is gone is fine.
    await client.call('terminal.resize', { id, cols: 90, rows: 30 });
    await client.call('terminal.detach', { id });
    expect(cwds).toEqual([]);
  });

  it('finds a file of another repository where a session worked, but not in another checkout of its own', async () => {
    const { repo, worktree, source } = await worktreeSession();
    const { client } = connect({ source });
    const other = join(repo, 'other-repo');
    mkdirSync(join(other, '.git'), { recursive: true });
    for (const folder of [other, repo]) writeFileSync(join(folder, 'only-there.md'), 'x');
    const find = async (folder: string) => (await client.call('files.resolve', { cwd: worktree, paths: ['only-there.md'], near: { files: [], folders: [folder] } })).paths;
    expect(await find(other)).toEqual([join(other, 'only-there.md')]);
    expect(await find(repo)).toEqual([null]);
    const second = join(repo, '.claude', 'worktrees', 'second');
    await git(repo, ['worktree', 'add', '-q', '-b', 'second', second]);
    writeFileSync(join(second, 'only-there.md'), 'x');
    expect(await find(second)).toEqual([null]);
    // A session in a subfolder: the rest of its own checkout counts, in a worktree and in the main one.
    for (const checkout of [worktree, repo]) {
      for (const folder of ['app', 'lib']) mkdirSync(join(checkout, folder));
      writeFileSync(join(checkout, 'lib', 'b.md'), 'x');
      const { paths } = await client.call('files.resolve', { cwd: join(checkout, 'app'), paths: ['lib/b.md', 'b.md'], near: { files: [], folders: [checkout, '../lib'] } });
      expect(paths).toEqual([join(checkout, 'lib', 'b.md'), join(checkout, 'lib', 'b.md')]);
    }
  });

  it('finds a file of another repository where only a subagent worked', async () => {
    const { repo, source } = await worktreeSession();
    const { client, dataDir } = connect({ source });
    await indexed(client);
    const other = join(repo, 'other-repo');
    mkdirSync(join(other, '.git'), { recursive: true });
    writeFileSync(join(other, 'by-agent.md'), 'x');
    const agents = join(dataDir, 'claude', 'projects', '-work-parser', SESSION_ID, 'subagents');
    mkdirSync(agents, { recursive: true });
    writeFileSync(join(agents, 'agent-a1.jsonl'), `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: `cd "${other}" && ls` } }] } })}\n`);
    const find = async (sessionId?: string) => (await client.call('files.resolve', { cwd: join(repo, '.claude'), paths: ['by-agent.md'], sessionId })).paths;
    expect(await find(SESSION_ID)).toEqual([join(other, 'by-agent.md')]);
    expect(await find()).toEqual([null]);
  });

  it('keeps the file list of @-mentions while a session writes: only a git step or a terminal that ends drops it', async () => {
    const { repo, source, remove } = await worktreeSession();
    const { client } = connect({ source, sdk: fakeSdk([]) });
    await indexed(client);
    await remove();
    const found = async () => (await client.call('files.search', { cwd: repo, query: 'fresh', limit: 5 })).files;
    expect(await found()).toEqual([]);
    writeFileSync(join(repo, 'fresh.txt'), 'x');
    await client.call('session.send', { sessionId: SESSION_ID, text: 'What is left?', attachments: [], fork: false });
    expect(await found()).toEqual([]);
    await client.call('git.stage', { cwd: repo, paths: ['fresh.txt'], staged: true });
    expect(await found()).toEqual(['fresh.txt']);
  });

  it('starts Claude Code in the main checkout for the next message, and keeps it there after a restart of the app', async () => {
    const { repo, worktree, source, remove } = await worktreeSession();
    const created: Array<{ cwd?: string }> = [];
    const { client, dataDir } = connect({ source, sdk: fakeSdk(created) });
    await indexed(client);
    await remove();
    await client.call('session.send', { sessionId: SESSION_ID, text: 'What is left?', attachments: [], fork: false });
    expect(created.map((c) => c.cwd)).toEqual([repo]);
    expect(existsSync(worktree)).toBe(false);
    expect(await notices(client)).toEqual([expect.stringContaining(`Folder ${worktree} was removed, now running in ${repo}`)]);
    // Kept in the database: Claude Code records only the folder it started in.
    const db = new DatabaseSync(join(dataDir, 'cache.sqlite'), { readOnly: true });
    try {
      expect(db.prepare('SELECT cwd, moved_from FROM session_folders WHERE session_id = ?').get(SESSION_ID)).toEqual({ cwd: repo, moved_from: worktree });
    } finally {
      db.close();
    }
  });

  /** A Claude Code that reports its folder and works on each message until the test ends the turn, then goes idle. */
  function turnSdk() {
    const started: string[] = [];
    const prompts: Array<{ cwd: string; text: string }> = [];
    const turns: Array<() => void> = [];
    const sdk: SdkRuntime = {
      query: ({ prompt, options }) => {
        // Only the session's own process: catch-up asks its one question in a process of its own.
        if (options.resume === SESSION_ID) started.push(options.cwd!);
        return {
          async *[Symbol.asyncIterator]() {
            for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
              prompts.push({ cwd: options.cwd!, text: (message.message.content as Array<{ text?: string }>).map((c) => c.text ?? '').join('') });
              yield { type: 'system', subtype: 'init', session_id: SESSION_ID, cwd: options.cwd, model: 'claude-opus-5-5', permissionMode: 'default' };
              yield { type: 'system', subtype: 'session_state_changed', state: 'running', session_id: SESSION_ID };
              await new Promise<void>((resolve) => turns.push(resolve));
              yield { type: 'result', subtype: 'success', is_error: false, result: 'Done.', total_cost_usd: 0 };
              yield { type: 'system', subtype: 'session_state_changed', state: 'idle', session_id: SESSION_ID };
            }
          },
          interrupt: async () => {},
          close: () => {},
          initializationResult: async () => ({}),
          setPermissionMode: async () => {},
          setModel: async () => {},
          supportedCommands: async () => [],
          supportedModels: async () => [],
        } as never;
      },
      startup: async () => ({ query: () => ({}) as never, close: () => {} }) as never,
    };
    return { sdk, started, prompts, endTurn: () => turns.shift()?.() };
  }
  const hostIs = (client: RpcClient<Contract>, check: (host: { state: string; cwd: string }) => boolean) => until(async () => (await client.call('hosts.list', {})).hosts.some((h) => h.sessionId === SESSION_ID && check(h)));

  it('starts the running process again in the main checkout once the turn that removed its folder is over', async () => {
    const { repo, worktree, source, remove } = await worktreeSession();
    const { sdk, started, endTurn } = turnSdk();
    const { client } = connect({ source, sdk });
    await indexed(client);
    await client.call('session.send', { sessionId: SESSION_ID, text: 'Clean up the worktree', attachments: [], fork: false });
    await hostIs(client, (h) => h.state === 'running');
    // The agent removes its own worktree during the turn: nothing moves until the turn is over.
    await remove();
    endTurn();
    await until(async () => started.length === 2);
    expect(started).toEqual([worktree, repo]);
    await hostIs(client, (h) => h.cwd === repo);
    expect(existsSync(worktree)).toBe(false);
    expect(await notices(client)).toEqual([expect.stringContaining(`Folder ${worktree} was removed, now running in ${repo}`)]);
  });

  it('moves an idle session whose folder was removed between turns before the next message reaches it', async () => {
    const { repo, worktree, source, remove } = await worktreeSession();
    const { sdk, started, prompts, endTurn } = turnSdk();
    const { client } = connect({ source, sdk });
    await indexed(client);
    await client.call('session.send', { sessionId: SESSION_ID, text: 'Make the change', attachments: [], fork: false });
    await hostIs(client, (h) => h.state === 'running');
    endTurn();
    await hostIs(client, (h) => h.state === 'idle');
    // Removed from outside, while the session waits for you: no turn ends to notice it.
    await remove();
    await client.call('session.send', { sessionId: SESSION_ID, text: 'Now push it', attachments: [], fork: false });
    expect(started).toEqual([worktree, repo]);
    await until(async () => prompts.some((p) => p.text.includes('Now push it')));
    expect(prompts.find((p) => p.text.includes('Now push it'))?.cwd).toBe(repo);
    expect(existsSync(worktree)).toBe(false);
  });
});
