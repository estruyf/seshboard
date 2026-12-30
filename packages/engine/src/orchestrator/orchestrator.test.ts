import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isSessionUpdate, MODE_WORDS, parseAgentMessage, ORCHESTRATOR_MAX_WORKING, ORCHESTRATOR_PROMPT, RpcError, WORKER_JUDGMENT, type CatchUp, type LaterDraft, type PermissionMode, type ProfileDefaults, type ProjectDefaults, type RemoteAgentPolicy, type SessionStartAnswer, type SessionStartAsk, type WorkerStatus } from '@seshboard/protocol';
import { openCacheDatabase } from '../db/database.ts';
import { Orchestrator, type OrchestratorDeps } from './orchestrator.ts';
import { OrchestratorBridge } from './orchestratorBridge.ts';
import { OrchestratorStore } from './orchestratorStore.ts';
import { AgentOutbox } from './agentOutbox.ts';
import { AgentLinks } from './agentLinks.ts';
import { LocalStartAllows } from './localStartAllows.ts';

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((fn) => fn()));

function tempStore() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-orchestrator-')));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const cache = openCacheDatabase(join(dir, 'cache.sqlite'));
  cleanups.unshift(() => cache.close());
  let now = 1_000;
  return { cache, store: new OrchestratorStore(cache.db, () => now++) };
}

const ROOT = '/work/app';
const AGENTS = [
  { profileId: 'default', name: 'Work', agent: 'Claude Code', worktree: true },
  { profileId: 'copilot-1', name: 'Copilot', agent: 'GitHub Copilot', worktree: true },
  { profileId: 'codex-1', name: 'Codex', agent: 'OpenAI Codex', worktree: false },
];
const card = (state: CatchUp['state'], did: string[] = [], need = ''): CatchUp =>
  ({ sessionId: 's', turnId: 't', generatedAt: 0, source: 'fallback', state, ask: '', did, skipped: [], need: { kind: 'none', title: need, text: need }, signals: { tests: null, diff: null, outOfScope: [], scope: null, plan: null }, reviewMinutes: 1 }) as unknown as CatchUp;

function setup(overrides: Partial<OrchestratorDeps> = {}) {
  const { store, cache } = tempStore();
  const links = new AgentLinks(cache.db);
  const started: Array<{ draft: LaterDraft; title: string; instructions: string | null }> = [];
  const queued: LaterDraft[] = [];
  const sent: Array<{ sessionId: string; text: string; mode?: 'queue' | 'steer' }> = [];
  const parents = new Map<string, string>();
  const asks: Array<{ sessionId: string; ask: SessionStartAsk }> = [];
  let answer: SessionStartAnswer = true;
  const status = new Map<string, WorkerStatus>();
  let defaults = {} as ProjectDefaults;
  const profileDefaults = new Map<string, ProfileDefaults>();
  let changes = 0;
  const deps: OrchestratorDeps = {
    store,
    links,
    session: () => ({ projectRoot: ROOT, profileId: 'default' }),
    defaults: () => defaults,
    profileDefaults: (id) => profileDefaults.get(id) ?? ({} as ProfileDefaults),
    globals: () => ({ model: null, effort: null }),
    inRepo: () => true,
    agents: () => AGENTS,
    hold: () => null,
    queue: (draft) => (queued.push(draft), `item-${queued.length}`),
    start: async (draft, title, instructions) => (started.push({ draft, title, instructions }), `worker-${started.length}`),
    setParent: (sessionId, parent) => void parents.set(sessionId, parent),
    askStart: async (sessionId, ask) => (asks.push({ sessionId, ask }), answer),
    startMode: (_profileId, mode) => ({ label: MODE_WORDS[mode], neverAsks: mode === 'bypassPermissions' }),
    modeOf: () => 'default',
    status: (id) => status.get(id) ?? 'working',
    info: async () => ({ gone: false, branch: 'fix-login', pr: null }),
    pr: () => null,
    catchUp: () => null,
    brief: async (_from, id, label) => `brief of ${label} (${id})`,
    send: async (sessionId, text, mode) => void sent.push({ sessionId, text, ...(mode ? { mode } : {}) }),
    changed: () => void changes++,
    log: () => {},
    ...overrides,
  };
  const orchestrator = new Orchestrator(deps);
  orchestrator.mark('orc', ROOT);
  return { orchestrator, deps, links, store, started, queued, sent, parents, asks, answer: (value: SessionStartAnswer) => (answer = value), status, changes: () => changes, setDefaults: (d: Partial<ProjectDefaults>) => (defaults = d as ProjectDefaults), setProfileDefaults: (id: string, d: Partial<ProfileDefaults>) => void profileDefaults.set(id, d as ProfileDefaults) };
}

describe('Orchestrator: start_session', () => {
  it('starts a session in its own worktree, in the project’s mode, under the orchestrator', async () => {
    const { orchestrator, started, parents, store } = setup();
    const result = await orchestrator.run('orc', 'start_session', { title: 'Fix login', prompt: 'Fix the redirect.' });
    expect(result).toEqual({ text: expect.stringContaining('Started "Fix login" as session worker-1, in its own worktree') });
    expect(started[0]).toMatchObject({ title: 'Fix login', instructions: expect.stringContaining(WORKER_JUDGMENT), draft: { cwd: ROOT, prompt: 'Fix the redirect.', workspace: 'worktree', permissionMode: 'acceptEdits', profileId: 'default', baseRef: 'fresh' } });
    expect(parents.get('worker-1')).toBe('orc');
    expect(store.workersOf('orc')).toMatchObject([{ sessionId: 'worker-1', itemId: null, title: 'Fix login' }]);
    expect(orchestrator.infos()).toMatchObject([{ sessionId: 'orc', projectRoot: ROOT, workers: [{ sessionId: 'worker-1', title: 'Fix login', pr: null }] }]);
  });

  it('uses the project’s defaults and gives its instructions to the session', async () => {
    const { orchestrator, started, setDefaults } = setup();
    setDefaults({ model: 'sonnet', effort: 'low', permissionMode: 'plan', baseRef: 'head', orchestratorInstructions: 'Branch from dev.' });
    await orchestrator.run('orc', 'start_session', { title: 'Docs', prompt: 'Write them.', model: 'haiku' });
    expect(started[0]!.draft).toMatchObject({ model: 'haiku', effort: 'low', permissionMode: 'plan', baseRef: 'head' });
    expect(started[0]!.instructions).toContain('Branch from dev.');
  });

  it('takes its profile’s defaults where the project sets none, and the global model last', async () => {
    const { orchestrator, started, setDefaults, setProfileDefaults } = setup({ globals: () => ({ model: 'opus', effort: 'high' }) });
    setProfileDefaults('default', { permissionMode: 'auto', effort: 'medium', baseRef: 'head' });
    await orchestrator.run('orc', 'start_session', { title: 'A', prompt: 'a' });
    expect(started[0]!.draft).toMatchObject({ model: 'opus', effort: 'medium', permissionMode: 'auto', baseRef: 'head' });
    setDefaults({ permissionMode: 'plan' });
    await orchestrator.run('orc', 'start_session', { title: 'B', prompt: 'b' });
    expect(started[1]!.draft.permissionMode).toBe('plan');
    setDefaults({ permissionMode: null, globalPermissionMode: true });
    setProfileDefaults('default', {});
    await orchestrator.run('orc', 'start_session', { title: 'C', prompt: 'c' });
    expect(started[2]!.draft).toMatchObject({ permissionMode: 'acceptEdits', baseRef: 'fresh' });
  });

  it('starts in the global permission mode where the project and profile set none', async () => {
    let globalMode: 'auto' | 'default' = 'auto';
    const { orchestrator, started } = setup({ globals: () => ({ model: null, effort: null, permissionMode: globalMode }) });
    await orchestrator.run('orc', 'start_session', { title: 'A', prompt: 'a' });
    expect(started[0]!.draft.permissionMode).toBe('auto');
    // Ask before edits would stall a session nobody watches, so it lets edits through instead.
    globalMode = 'default';
    await orchestrator.run('orc', 'start_session', { title: 'B', prompt: 'b' });
    expect(started[1]!.draft.permissionMode).toBe('acceptEdits');
  });

  it('starts with the orchestrator’s own profile, not the project’s, when no agent is asked for', async () => {
    const { orchestrator, started } = setup({ session: (id) => ({ projectRoot: ROOT, profileId: id === 'orc' ? 'copilot-1' : 'default' }) });
    const result = await orchestrator.run('orc', 'start_session', { title: 'A', prompt: 'a' });
    expect(started[0]!.draft.profileId).toBe('copilot-1');
    expect(result.text).toContain('with Copilot');
  });

  it('starts with another agent by its profile’s or its own name, in the folder when it has no worktrees', async () => {
    const { orchestrator, started } = setup();
    await orchestrator.run('orc', 'start_session', { title: 'A', prompt: 'a', agent: 'copilot' });
    const codex = await orchestrator.run('orc', 'start_session', { title: 'B', prompt: 'b', agent: 'OpenAI Codex', workspace: 'worktree' });
    expect(started.map((s) => [s.draft.profileId, s.draft.workspace])).toEqual([
      ['copilot-1', 'worktree'],
      ['codex-1', 'current'],
    ]);
    expect(codex.text).toContain('a worktree is not possible here');
    const unknown = await orchestrator.run('orc', 'start_session', { title: 'C', prompt: 'c', agent: 'gemini' });
    expect(unknown).toMatchObject({ error: true, text: expect.stringContaining('Work, Copilot, Codex') });
  });

  it('queues a start at a limit, and puts it under the orchestrator once it starts', async () => {
    const { orchestrator, started, queued, parents, store } = setup({ hold: () => ({ reason: 'at the focus limit', detail: 'It starts when a slot frees.' }) });
    const result = await orchestrator.run('orc', 'start_session', { title: 'Later', prompt: 'x' });
    expect(result.text).toContain('waits in the queue: It starts when a slot frees.');
    expect(started).toEqual([]);
    expect(queued).toHaveLength(1);
    expect(store.workersOf('orc')).toMatchObject([{ sessionId: null, itemId: 'item-1' }]);
    expect(await orchestrator.run('orc', 'list_sessions', {})).toMatchObject({ text: expect.stringContaining('Queued (1):\n- (no id yet) "Later"') });
    expect(orchestrator.itemStarted('item-1', 'worker-9')).toBe('Later');
    expect(parents.get('worker-9')).toBe('orc');
    expect(store.workersOf('orc')).toMatchObject([{ sessionId: 'worker-9', itemId: null }]);
    expect(orchestrator.itemStarted('someone-elses', 'x')).toBeNull();
  });

  it('refuses a start beyond the most that work at once, and bad arguments', async () => {
    const { orchestrator } = setup();
    for (let i = 0; i < ORCHESTRATOR_MAX_WORKING; i++) await orchestrator.run('orc', 'start_session', { title: `T${i}`, prompt: 'x' });
    expect(await orchestrator.run('orc', 'start_session', { title: 'One more', prompt: 'x' })).toMatchObject({ error: true, text: expect.stringContaining('work already') });
    expect(await orchestrator.run('orc', 'start_session', { title: '', prompt: 'x' })).toMatchObject({ error: true });
  });

  it('says why a start failed', async () => {
    const { orchestrator, store } = setup({ start: async () => Promise.reject(new Error('Folder not found')) });
    expect(await orchestrator.run('orc', 'start_session', { title: 'X', prompt: 'x' })).toEqual({ error: true, text: 'Could not start "X": Folder not found' });
    expect(store.workersOf('orc')).toEqual([]);
  });
});

describe('Orchestrator: its sessions', () => {
  it('lists them by state with the agents, reads one and messages one, only its own', async () => {
    const { orchestrator, status, sent } = setup();
    await orchestrator.run('orc', 'start_session', { title: 'Fix login', prompt: 'x' });
    await orchestrator.run('orc', 'start_session', { title: 'Docs', prompt: 'y' });
    status.set('worker-2', 'needsYou');
    const list = await orchestrator.run('orc', 'list_sessions', {});
    expect(list.text).toContain('Waiting on you (1):\n- worker-2 "Docs": Work, branch fix-login');
    expect(list.text).toContain('Working (1):\n- worker-1 "Fix login"');
    expect(list.text).toContain('Work, Copilot, Codex');
    expect(await orchestrator.run('orc', 'read_session', { session: 'worker-1' })).toEqual({ text: 'brief of Fix login (worker-1)' });
    expect(await orchestrator.run('orc', 'message_session', { session: 'worker-1', text: ' Use dev. ' })).toMatchObject({ text: expect.stringContaining('Sent to "Fix login"') });
    expect(sent).toEqual([{ sessionId: 'worker-1', text: 'Use dev.', mode: 'steer' }]);
    expect(await orchestrator.run('orc', 'read_session', { session: 'not-mine' })).toMatchObject({ error: true });
    expect(await orchestrator.run('orc', 'message_session', { session: 'not-mine', text: 'x' })).toMatchObject({ error: true });
    expect(await orchestrator.run('not-an-orchestrator', 'list_sessions', {})).toMatchObject({ error: true });
  });

  // Steered: the parent reads it at its next step, also while it polls or its background tasks keep it from going idle.
  it('reports a started session’s turns to the session that started it, unless it said report_back: false (#419)', async () => {
    const { orchestrator, sent, asks } = setup();
    expect((await orchestrator.startChild('plain', { title: 'Fix login', prompt: 'x' })).text).toContain('sends you a Session update each time its turn ends');
    expect(asks[0]!.ask.reportBack).toBe(true);
    expect((await orchestrator.startChild('plain', { title: 'Quiet', prompt: 'y', report_back: false })).text).toContain('does not report back to you');
    orchestrator.turnEnded('worker-1', 'clean', card('finished', ['Changed 2 files']));
    orchestrator.turnEnded('worker-1', 'stopped', null);
    orchestrator.turnEnded('worker-2', 'clean', card('finished'));
    expect(sent).toEqual([{ sessionId: 'plain', text: expect.stringContaining('"Fix login" (worker-1) finished its turn'), mode: 'steer' }]);
  });

  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('messages a session it started as an agent, and only one it started (#419)', async () => {
    const { orchestrator, sent } = setup();
    await orchestrator.startChild('plain', { title: 'Fix login', prompt: 'x' });
    expect((await orchestrator.messageChild('plain', { session: 'worker-1', text: ' Which callback URL? ' })).text).toContain('Sent to "Fix login"');
    expect(parseAgentMessage(sent[0]!.text)).toEqual({ sessionId: 'plain', title: 'A session', computer: null, text: 'Which callback URL?' });
    expect(await orchestrator.messageChild('stranger', { session: 'worker-1', text: 'x' })).toMatchObject({ error: true, text: expect.stringContaining('only message and wait for a session you started') });
    expect(await orchestrator.messageChild('plain', { session: 'remote:c1:r1', text: 'x' })).toMatchObject({ error: true, text: expect.stringContaining('only message and wait for a session you started') });
    expect(await orchestrator.messageChild('plain', { session: 'worker-1', text: ' ' })).toMatchObject({ error: true });
  });

  it('passes on your approval to a session it started only after your card, as your words (on_behalf_of_user)', async () => {
    const { orchestrator, sent } = setup();
    await orchestrator.startChild('plain', { title: 'Fix login', prompt: 'x' });
    const asked: Array<{ id: string; text: string }> = [];
    let allow = false;
    const ask = async (target: { id: string; title: string }, text: string) => (asked.push({ id: target.id, text }), allow);
    const relay = { session: 'worker-1', text: 'The user approved: commit and push to dev.', on_behalf_of_user: true };
    // Denied: nothing goes, not even as an agent's message.
    expect((await orchestrator.relayToChild('plain', relay, ask)).text).toContain('nothing was sent');
    expect(sent).toHaveLength(0);
    allow = true;
    expect((await orchestrator.relayToChild('plain', relay, ask)).text).toContain('Sent to "Fix login"');
    expect(asked).toEqual([{ id: 'worker-1', text: relay.text }, { id: 'worker-1', text: relay.text }]);
    expect(parseAgentMessage(sent[0]!.text)).toEqual({ sessionId: 'plain', title: 'A session', computer: null, text: relay.text, approval: 'card' });
    // The flag without a card that allowed it never reaches the session as your words.
    expect(await orchestrator.messageChild('plain', relay)).toMatchObject({ error: true });
    expect(sent).toHaveLength(1);
  });

  it('refuses on_behalf_of_user for a session it did not start: the one that started it, a linked one, one on another computer it did not start', async () => {
    const { orchestrator } = setup();
    await orchestrator.startChild('plain', { title: 'Fix login', prompt: 'x' });
    orchestrator.link('plain', 'peer', 'Mac side', 'you');
    let asked = 0;
    const ask = async () => (asked++, true);
    for (const [from, session] of [['worker-1', 'plain'], ['plain', 'peer'], ['stranger', 'worker-1'], ['plain', 'remote:c1:r1']] as const) {
      expect(await orchestrator.relayToChild(from, { session, text: 'Commit.', on_behalf_of_user: true }, ask)).toMatchObject({ error: true });
    }
    expect(asked).toBe(0);
  });

  it('waits for its turn to end and gives its last reply, without a Session update too (#419)', async () => {
    const { orchestrator, sent } = setup({ lastReply: async () => 'myapp://auth/callback' });
    await orchestrator.startChild('plain', { title: 'Fix login', prompt: 'x', report_back: true });
    const answer = orchestrator.messageChild('plain', { session: 'worker-1', text: 'Which callback URL?', wait: true });
    await tick();
    orchestrator.turnEnded('worker-1', 'clean', card('finished'));
    const { text } = await answer;
    expect(text).toContain('"Fix login" finished its turn.');
    expect(text).toContain('Its last reply:\n\nmyapp://auth/callback');
    expect(sent).toHaveLength(1);
    // The next turn end reports as asked.
    orchestrator.turnEnded('worker-1', 'clean', card('finished'));
    expect(sent.map((m) => m.sessionId)).toEqual(['worker-1', 'plain']);
  });

  it('stops a wait when the waiting session’s turn ends, and refuses past the limit until the user prompts it (#419)', async () => {
    const { orchestrator } = setup();
    await orchestrator.startChild('plain', { title: 'Fix login', prompt: 'x' });
    const answer = orchestrator.messageChild('plain', { session: 'worker-1', text: 'q', wait: true });
    await tick();
    orchestrator.turnEnded('plain', 'stopped', null);
    expect((await answer).text).toBe('The wait stopped: your turn ended.');
    for (let i = 0; i < 7; i++) await orchestrator.messageChild('plain', { session: 'worker-1', text: `q${i}` });
    expect(await orchestrator.messageChild('plain', { session: 'worker-1', text: 'again' })).toMatchObject({ error: true, text: expect.stringContaining('without a prompt from the user') });
    orchestrator.prompted('plain');
    expect((await orchestrator.messageChild('plain', { session: 'worker-1', text: 'again' })).text).toContain('Sent to');
  });

  it('keeps to the message limits set in Settings › Remote (#419)', async () => {
    const { orchestrator } = setup({ messageLimits: () => ({ perHour: 20, withoutYou: 2 }) });
    await orchestrator.startChild('plain', { title: 'Fix login', prompt: 'x' });
    await orchestrator.messageChild('plain', { session: 'worker-1', text: 'one' });
    await orchestrator.messageChild('plain', { session: 'worker-1', text: 'two' });
    expect(await orchestrator.messageChild('plain', { session: 'worker-1', text: 'three' })).toMatchObject({ error: true, text: expect.stringContaining('2 messages without a prompt') });
  });

  it('waits for a session it started, or reads it at once when it isn’t working (#419)', async () => {
    const { orchestrator, status } = setup();
    await orchestrator.startChild('plain', { title: 'Fix login', prompt: 'x' });
    status.set('worker-1', 'idle');
    expect((await orchestrator.waitFor('plain', { session: 'worker-1' })).text).toBe('brief of Fix login (worker-1)');
    status.set('worker-1', 'working');
    const read = orchestrator.waitFor('plain', { session: 'worker-1' });
    await tick();
    orchestrator.turnEnded('worker-1', 'error', null);
    expect((await read).text).toBe('brief of Fix login (worker-1)');
  });

  it('lets an orchestrator wait for its session’s reply (#419)', async () => {
    const { orchestrator, sent } = setup({ lastReply: async () => 'Done.' });
    await orchestrator.run('orc', 'start_session', { title: 'Fix login', prompt: 'x' });
    const answer = orchestrator.run('orc', 'message_session', { session: 'worker-1', text: 'Status?', wait: true });
    await tick();
    orchestrator.turnEnded('worker-1', 'clean', card('finished'));
    expect((await answer).text).toContain('Its last reply:\n\nDone.');
    // It reads its own sessions' messages as it wrote them, and the wait stood in for the update.
    expect(sent).toEqual([{ sessionId: 'worker-1', text: 'Status?', mode: 'steer' }]);
  });

  it('tells the orchestrator how a session’s turn ended, but not one you stopped or another session’s', async () => {
    const { orchestrator, sent } = setup();
    await orchestrator.run('orc', 'start_session', { title: 'Fix login', prompt: 'x' });
    orchestrator.turnEnded('worker-1', 'clean', card('finished', ['Changed 2 files']));
    orchestrator.turnEnded('worker-1', 'clean', card('waiting', [], 'Run the migration?'));
    orchestrator.turnEnded('worker-1', 'error', null);
    orchestrator.turnEnded('worker-1', 'stopped', null);
    orchestrator.turnEnded('orc', 'clean', null);
    orchestrator.turnEnded('stranger', 'clean', null);
    expect(sent.map((s) => s.sessionId)).toEqual(['orc', 'orc', 'orc']);
    expect(sent.every((s) => isSessionUpdate(s.text))).toBe(true);
    expect(sent[0]!.text).toContain('"Fix login" (worker-1) finished its turn');
    expect(sent[0]!.text).toContain('- Changed 2 files');
    expect(sent[1]!.text).toContain('waits for the user');
    expect(sent[1]!.text).toContain('It asks: Run the migration?');
    expect(sent[2]!.text).toContain('failed');
  });

  it('gives an orchestrator its role and a session it started the project’s instructions', async () => {
    const { orchestrator, setDefaults } = setup();
    await orchestrator.run('orc', 'start_session', { title: 'Fix login', prompt: 'x' });
    expect(orchestrator.systemTextFor('orc')).toBe(ORCHESTRATOR_PROMPT);
    // Without instructions of the project's own, it still gets the built-in judgment line.
    expect(orchestrator.systemTextFor('worker-1')).toContain(WORKER_JUDGMENT);
    expect(orchestrator.systemTextFor('worker-1')).not.toContain('Instructions for this project');
    setDefaults({ orchestratorInstructions: 'Run make test.' });
    expect(orchestrator.systemTextFor('orc')).toContain('Run make test.');
    expect(orchestrator.systemTextFor('worker-1')).toContain('Run make test.');
    expect(orchestrator.systemTextFor('worker-1')).not.toContain('You are the orchestrator');
    expect(orchestrator.systemTextFor('stranger')).toBeNull();
    expect(orchestrator.systemTextForNew(ROOT)).toContain('You are the orchestrator');
  });

  it('forgets a deleted session: an orchestrator stops being one, a started one leaves the list', async () => {
    const { orchestrator, store } = setup();
    await orchestrator.run('orc', 'start_session', { title: 'A', prompt: 'x' });
    await orchestrator.run('orc', 'start_session', { title: 'B', prompt: 'x' });
    orchestrator.sessionRemoved('worker-1');
    expect(store.workersOf('orc').map((w) => w.sessionId)).toEqual(['worker-2']);
    orchestrator.sessionRemoved('orc');
    expect(orchestrator.isOrchestrator('orc')).toBe(false);
    expect(store.orchestratorOf('worker-2')).toBeNull();
  });
});

describe('Orchestrator: agent links (#419 phase 3)', () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('keeps a started session across a restart: it still reports back, and both may message each other', async () => {
    const { orchestrator, deps, sent } = setup();
    await orchestrator.startChild('plain', { title: 'Fix login', prompt: 'x', report_back: true });
    const restarted = new Orchestrator(deps);
    expect(restarted.startedChildren()).toEqual([{ sessionId: 'worker-1', parentId: 'plain', title: 'Fix login' }]);
    restarted.turnEnded('worker-1', 'clean', card('finished'));
    expect(sent.map((m) => m.sessionId)).toEqual(['plain']);
    expect((await restarted.messageChild('plain', { session: 'worker-1', text: 'q' })).text).toContain('Sent to "Fix login"');
    // The started session asks the one that started it (decision 4).
    expect((await restarted.messageChild('worker-1', { session: 'plain', text: 'Which branch?' })).text).toContain('Sent to');
    expect(parseAgentMessage(sent.at(-1)!.text)).toMatchObject({ sessionId: 'worker-1', text: 'Which branch?' });
    // Started sessions are not links: no chip.
    expect(restarted.linkInfos()).toEqual([]);
  });

  it('lets two linked sessions message and wait for each other, until it is paused or removed', async () => {
    const { orchestrator, sent, status } = setup({ session: (id) => ({ projectRoot: ROOT, profileId: 'default', title: id === 'a' ? 'Windows side' : 'Mac side' }) });
    expect(await orchestrator.messageChild('a', { session: 'b', text: 'x' })).toMatchObject({ error: true });
    const link = orchestrator.link('a', 'b', 'Mac side', 'you');
    expect(orchestrator.linkInfos()).toEqual([{ id: link.id, sessionId: 'a', peerSessionId: 'b', peerTitle: 'Mac side', peerComputerId: null, peerDeviceId: null, kind: 'link', direction: 'both', paused: false, createdBy: 'you' }]);
    expect((await orchestrator.messageChild('a', { session: 'b', text: 'ping' })).text).toContain('Sent to "Mac side"');
    expect((await orchestrator.messageChild('b', { session: 'a', text: 'pong' })).text).toContain('Sent to "Windows side"');
    expect(sent.map((m) => m.sessionId)).toEqual(['b', 'a']);
    status.set('a', 'idle');
    expect((await orchestrator.waitFor('b', { session: 'a' })).text).toBe('brief of Windows side (a)');
    expect(orchestrator.linkBetween('b', 'a')).toMatchObject({ id: link.id, peerTitle: 'Windows side' });
    orchestrator.pauseLink(link.id, true);
    expect(await orchestrator.messageChild('b', { session: 'a', text: 'x' })).toMatchObject({ error: true, text: expect.stringContaining('paused') });
    orchestrator.pauseLink(link.id, false);
    expect((await orchestrator.messageChild('b', { session: 'a', text: 'x' })).text).toContain('Sent to');
    orchestrator.unlink(link.id);
    expect(await orchestrator.messageChild('b', { session: 'a', text: 'x' })).toMatchObject({ error: true });
    expect(() => orchestrator.link('a', 'a', 'x', 'you')).toThrow();
  });

  it('refuses a wait back that could never end, and counts the limit both ways', async () => {
    const { orchestrator } = setup({ messageLimits: () => ({ perHour: 20, withoutYou: 3 }) });
    orchestrator.link('a', 'b', 'B', 'agent');
    const waiting = orchestrator.messageChild('a', { session: 'b', text: 'Ready?', wait: true });
    await tick();
    expect(await orchestrator.messageChild('b', { session: 'a', text: 'Are you?', wait: true })).toMatchObject({ error: true, text: expect.stringContaining('is waiting for your reply') });
    orchestrator.turnEnded('b', 'clean', card('finished'));
    await waiting;
    // The refused wait didn't count: one each way so far, then a third.
    await orchestrator.messageChild('b', { session: 'a', text: 'two' });
    await orchestrator.messageChild('a', { session: 'b', text: 'three' });
    expect(await orchestrator.messageChild('b', { session: 'a', text: 'four' })).toMatchObject({ error: true, text: expect.stringContaining('sent each other 3 messages') });
    orchestrator.prompted('a');
    expect((await orchestrator.messageChild('b', { session: 'a', text: 'four' })).text).toContain('Sent to');
  });

  it('drops a deleted session’s links from both ends', () => {
    const { orchestrator, links } = setup();
    orchestrator.link('a', 'b', 'B', 'you');
    orchestrator.child('c', 'b', 'C');
    orchestrator.sessionRemoved('b');
    expect(links.all()).toEqual([]);
  });
});

describe('OrchestratorStore', () => {
  it('keeps orchestrators and what they started across a restart', () => {
    const { cache, store } = tempStore();
    store.add('orc', ROOT);
    store.addWorker('orc', { sessionId: 'w1', itemId: null, title: 'One' });
    store.addWorker('orc', { sessionId: null, itemId: 'i1', title: 'Two' });
    const again = new OrchestratorStore(cache.db);
    expect(again.get('orc')).toMatchObject({ projectRoot: ROOT });
    expect(again.workersOf('orc').map((w) => [w.sessionId, w.itemId, w.title])).toEqual([
      ['w1', null, 'One'],
      [null, 'i1', 'Two'],
    ]);
    expect(again.itemRemoved('i1')).toBe(true);
    expect(again.itemRemoved('i1')).toBe(false);
    expect(again.orchestratorOf('w1')).toBe('orc');
  });
});

describe('Orchestrator: a session that asks to start another', () => {
  it('asks on a card, then starts the session under the one that asked, without instructions, and reports its turns', async () => {
    const { orchestrator, started, parents, asks, store, sent } = setup({ session: (id) => ({ projectRoot: ROOT, profileId: id === 'plain' ? 'copilot-1' : 'default' }) });
    const result = await orchestrator.startChild('plain', { title: 'Fix lint', prompt: 'Fix the lint errors.' });
    expect(asks).toEqual([{ sessionId: 'plain', ask: { title: 'Fix lint', prompt: 'Fix the lint errors.', agent: 'Copilot', workspace: 'worktree', mode: 'Accept edits', reportBack: true } }]);
    expect(result).toEqual({ text: expect.stringContaining('The user allowed it. Started "Fix lint" as session worker-1, in its own worktree, with Copilot') });
    expect(started[0]).toMatchObject({ title: 'Fix lint', instructions: null, draft: { cwd: ROOT, workspace: 'worktree', profileId: 'copilot-1', permissionMode: 'acceptEdits' } });
    expect(parents.get('worker-1')).toBe('plain');
    // Not an orchestrator's worker, but its turns report back by default.
    expect(store.workersOf('plain')).toEqual([]);
    orchestrator.turnEnded('worker-1', 'clean', null);
    expect(sent).toEqual([{ sessionId: 'plain', text: expect.stringContaining('"Fix lint" (worker-1) finished its turn'), mode: 'steer' }]);
    expect(orchestrator.systemTextFor('worker-1')).toBeNull();
  });

  it('tells the windows about each session it starts, with its parent and title, until the session is deleted', async () => {
    const { orchestrator, changes } = setup();
    const before = changes();
    await Promise.all(['PR 1', 'PR 2'].map((title) => orchestrator.startChild('plain', { title, prompt: `Review ${title}.` })));
    // Sent at once, so a window nests them under the session while they start, before their transcripts exist.
    expect(orchestrator.startedChildren()).toEqual([
      { sessionId: 'worker-1', parentId: 'plain', title: 'PR 1' },
      { sessionId: 'worker-2', parentId: 'plain', title: 'PR 2' },
    ]);
    expect(changes() - before).toBe(2);
    // Not an orchestrator: nothing about it goes with the orchestrators.
    expect(orchestrator.infos().map((o) => o.sessionId)).toEqual(['orc']);
    orchestrator.sessionRemoved('worker-1');
    expect(orchestrator.startedChildren()).toEqual([{ sessionId: 'worker-2', parentId: 'plain', title: 'PR 2' }]);
    expect(changes() - before).toBe(3);
  });

  it('starts nothing when you deny it, or when the arguments are wrong', async () => {
    const { orchestrator, started, asks, answer } = setup();
    answer(false);
    expect(await orchestrator.startChild('plain', { title: 'Fix lint', prompt: 'Fix it.' })).toEqual({ text: expect.stringContaining('The user did not start "Fix lint"') });
    expect(await orchestrator.startChild('plain', { title: 'No prompt' })).toMatchObject({ error: true });
    expect(await orchestrator.startChild('plain', { title: 'A', prompt: 'a', agent: 'Gemini' })).toMatchObject({ error: true, text: expect.stringContaining('No agent called "Gemini"') });
    expect(asks).toHaveLength(1);
    expect(started).toEqual([]);
  });

  it('waits in the queue at a limit, and goes under the session once it starts', async () => {
    const { orchestrator, queued, parents } = setup({ hold: () => ({ reason: 'focus', detail: 'The focus limit is reached.' }) });
    expect(await orchestrator.startChild('plain', { title: 'Fix lint', prompt: 'Fix it.' })).toEqual({ text: expect.stringContaining('waits in the queue: The focus limit is reached.') });
    expect(queued).toHaveLength(1);
    expect(orchestrator.itemStarted('item-1', 'later-1')).toBe('Fix lint');
    expect(parents.get('later-1')).toBe('plain');
    expect(orchestrator.startedChildren()).toEqual([{ sessionId: 'later-1', parentId: 'plain', title: 'Fix lint' }]);
    expect(orchestrator.itemStarted('item-1', 'later-2')).toBeNull();
  });

  it('runs in the project’s folder where a worktree is not possible, and names no agent when there is one', async () => {
    const { orchestrator, asks, started } = setup({ inRepo: () => false, agents: () => AGENTS.slice(0, 1) });
    await orchestrator.startChild('plain', { title: 'Notes', prompt: 'Write notes.' });
    expect(asks[0]!.ask).toMatchObject({ agent: null, workspace: 'current' });
    expect(started[0]!.draft.workspace).toBe('current');
  });
});

describe('Orchestrator: Always allow for starts on this computer', () => {
  /** start_session's own start: the one Always allow covers. */
  const OWN = { allows: true };
  const start = (title: string, more: Record<string, unknown> = {}) => ({ title, prompt: 'Do it.', ...more });

  function withAllows(overrides: Partial<OrchestratorDeps> = {}) {
    const allows = new LocalStartAllows(tempStore().cache.db);
    const localStartAllows = { projectName: (root: string) => (root === '/not/added' ? null : 'Work app'), has: allows.has.bind(allows), add: allows.add.bind(allows) };
    return { allows, ...setup({ localStartAllows, ...overrides }) };
  }

  it('offers it by name, keeps it by profile id, then starts without a card from any session in the project', async () => {
    const { orchestrator, allows, asks, answer, started, parents } = withAllows();
    expect((await orchestrator.startChild('plain', start('A'), OWN)).text).toMatch(/^The user allowed it\. Started "A"/);
    expect(asks[0]!.ask.offerAlwaysHere).toEqual({ project: 'Work app', profile: 'Work' });
    // A plain Allow keeps nothing.
    expect(allows.list(ROOT)).toEqual([]);
    answer('always');
    expect((await orchestrator.startChild('plain', start('B'), OWN)).text).toMatch(/^The user allowed it\. Started "B"/);
    expect(allows.list(ROOT)).toEqual(['default']);
    answer(false);
    const result = await orchestrator.startChild('another', start('C'), OWN);
    expect(result.text).toMatch(/^The user picked Always allow for starts in this project with this profile, so no card asked\. Started "C" as session worker-3/);
    expect(result.text).not.toContain('The user allowed it');
    // Its profile by name is the same profile, and the start is the same as after a card.
    await orchestrator.startChild('another', start('D', { agent: 'work' }), OWN);
    expect(asks).toHaveLength(2);
    expect(started[2]!.draft).toEqual(started[0]!.draft);
    expect(parents.get('worker-3')).toBe('another');
  });

  it('asks for another profile, also one it runs on without naming it, for another project, and after you take it back', async () => {
    const at = { root: ROOT, profileId: 'default' };
    const { orchestrator, allows, asks, answer } = withAllows({ session: () => ({ projectRoot: at.root, profileId: at.profileId }) });
    allows.add(ROOT, 'default');
    answer(false);
    await orchestrator.startChild('plain', start('Named', { agent: 'Copilot' }), OWN);
    expect(asks.at(-1)!.ask.offerAlwaysHere).toEqual({ project: 'Work app', profile: 'Copilot' });
    at.profileId = 'copilot-1';
    await orchestrator.startChild('plain', start('Own'), OWN);
    expect(asks).toHaveLength(2);
    Object.assign(at, { root: '/work/other', profileId: 'default' });
    await orchestrator.startChild('plain', start('Elsewhere'), OWN);
    expect(asks).toHaveLength(3);
    // A folder that is no added project has no settings to take it back in: no offer.
    at.root = '/not/added';
    allows.add('/not/added', 'default');
    await orchestrator.startChild('plain', start('Loose'), OWN);
    expect(asks).toHaveLength(4);
    expect(asks[3]!.ask.offerAlwaysHere).toBeUndefined();
    at.root = ROOT;
    allows.remove(ROOT, 'default');
    await orchestrator.startChild('plain', start('Again'), OWN);
    expect(asks).toHaveLength(5);
  });

  it('asks without the offer for a start that never asks, and from a session in Plan mode or an unknown one, and keeps the allow', async () => {
    let own: PermissionMode | null = 'default';
    const { orchestrator, allows, asks, answer, setDefaults, started } = withAllows({ modeOf: () => own });
    const go = () => orchestrator.startChild('plain', start('A'), OWN);
    answer('always');
    const uncovered = async (notCovered: string, mode = 'Accept edits') => {
      const before = asks.length;
      await go();
      expect(asks).toHaveLength(before + 1);
      expect(asks.at(-1)!.ask).toMatchObject({ mode, notCovered });
      expect(asks.at(-1)!.ask.offerAlwaysHere).toBeUndefined();
    };
    for (const allowed of [[], ['default']]) {
      if (allowed.length) allows.add(ROOT, 'default');
      setDefaults({ permissionMode: 'bypassPermissions' });
      await uncovered('neverAsks', 'Bypass permissions');
      setDefaults({});
      own = 'plan';
      await uncovered('plan');
      own = null;
      await uncovered('unknownMode');
      own = 'default';
      // `always` on such a card keeps nothing, and an allow you gave before stays.
      expect(allows.list(ROOT)).toEqual(allowed);
    }
    await go();
    expect(asks).toHaveLength(6);
    expect(started).toHaveLength(7);
  });

  it('covers start_session alone: any other caller asks without the offer, and an orchestrator’s own path never looks at it', async () => {
    const { orchestrator, allows, asks, answer, started } = withAllows();
    allows.add(ROOT, 'default');
    answer('always');
    await orchestrator.startChild('plain', start('Handed'));
    expect(asks).toHaveLength(1);
    expect(asks[0]!.ask.offerAlwaysHere).toBeUndefined();
    allows.remove(ROOT, 'default');
    await orchestrator.startChild('plain', start('Handed'));
    expect(allows.list(ROOT)).toEqual([]);
    await orchestrator.run('orc', 'start_session', start('Worker'));
    expect(asks).toHaveLength(2);
    expect(started).toHaveLength(3);
  });

  it('skips only the card: a limit still queues the start, and one that fails says no card asked', async () => {
    const held = withAllows({ hold: () => ({ reason: 'focus', detail: 'The focus limit is reached.' }) });
    held.allows.add(ROOT, 'default');
    expect((await held.orchestrator.startChild('plain', start('A'), OWN)).text).toMatch(/so no card asked\. "A" waits in the queue: The focus limit is reached\./);
    expect([held.asks, held.started, held.queued.length]).toEqual([[], [], 1]);
    const failing = withAllows({ start: async () => { throw new Error('no login'); } });
    failing.allows.add(ROOT, 'default');
    expect(await failing.orchestrator.startChild('plain', start('A'), OWN)).toMatchObject({ error: true, text: 'No card asked (Always allow), but "A" could not start: no login' });
  });

  it('asks again while the most sessions started without a card still work, also for calls made at once', async () => {
    const { orchestrator, allows, asks, answer, started, status } = withAllows();
    allows.add(ROOT, 'default');
    answer(false);
    await Promise.all(Array.from({ length: ORCHESTRATOR_MAX_WORKING + 2 }, (_, i) => orchestrator.startChild(`s${i}`, start(`T${i}`), OWN)));
    expect(started).toHaveLength(ORCHESTRATOR_MAX_WORKING);
    expect(asks).toHaveLength(2);
    expect(asks[0]!.ask).toMatchObject({ stillWorking: ORCHESTRATOR_MAX_WORKING });
    expect(asks[0]!.ask.offerAlwaysHere).toBeUndefined();
    // One that waits for you, or went on under another id (/clear), still counts; one that is done makes room.
    status.set('worker-1', 'needsYou');
    status.set('worker-2', 'idle');
    orchestrator.sessionIdChanged('worker-2', 'worker-2b');
    await orchestrator.startChild('plain', start('Full'), OWN);
    expect(asks).toHaveLength(3);
    status.set('worker-2b', 'idle');
    await orchestrator.startChild('plain', start('Room'), OWN);
    expect(asks).toHaveLength(3);
    expect(started.at(-1)!.title).toBe('Room');
  });

  it('counts per project: a full project does not bring the card back in another', async () => {
    let root = ROOT;
    const { orchestrator, allows, asks, answer } = withAllows({ session: () => ({ projectRoot: root, profileId: 'default' }) });
    allows.add(ROOT, 'default');
    allows.add('/work/other', 'default');
    answer(false);
    for (let i = 0; i < ORCHESTRATOR_MAX_WORKING; i++) await orchestrator.startChild('plain', start(`T${i}`), OWN);
    root = '/work/other';
    await orchestrator.startChild('plain', start('Elsewhere'), OWN);
    expect(asks).toEqual([]);
    root = ROOT;
    await orchestrator.startChild('plain', start('Full'), OWN);
    expect(asks).toHaveLength(1);
  });

  it('counts queued starts too, until they leave the queue or finish, and forgets one that failed', async () => {
    let hold: { reason: string; detail: string } | null = { reason: 'focus', detail: 'Full.' };
    let broken = false;
    let count = 0;
    const { orchestrator, allows, asks, answer, status } = withAllows({
      hold: () => hold,
      start: async () => {
        if (broken) throw new Error('no login');
        return `n${++count}`;
      },
    });
    allows.add(ROOT, 'default');
    answer(false);
    const go = () => orchestrator.startChild('plain', start('Q'), OWN);
    for (let i = 0; i < ORCHESTRATOR_MAX_WORKING; i++) await go();
    await go();
    expect(asks).toHaveLength(1);
    orchestrator.itemRemoved('item-1');
    await go();
    expect(asks).toHaveLength(1);
    // Started from the queue, it still counts while it works.
    orchestrator.itemStarted('item-2', 'later-2');
    await go();
    expect(asks).toHaveLength(2);
    status.set('later-2', 'idle');
    hold = null;
    broken = true;
    await go();
    broken = false;
    await go();
    expect(asks).toHaveLength(2);
    await go();
    expect(asks).toHaveLength(3);
  });
});

describe('Orchestrator: a session that asks to start one on another computer', () => {
  const PROJECTS = { projects: [{ id: '0000000000000a01', name: 'site', repo: 'me/site' }, { id: '0000000000000a02', name: 'Work app', repo: 'me/app' }] };
  function remote(overrides: { connected?: boolean; projects?: unknown; created?: unknown; fail?: string; clonePlan?: unknown; cloned?: unknown; features?: string[]; policy?: unknown; linked?: unknown; briefRefusal?: string; forbid?: string } = {}) {
    const calls: Array<{ computerId: string; method: string; params: unknown }> = [];
    const computers = {
      list: () => [
        { id: 'c1', name: 'mystic', connected: overrides.connected ?? true, features: overrides.features ?? ['projects.clone'] },
        { id: 'c2', name: 'Windows box', connected: false },
      ],
      // The clone's last progress, as that computer sends it once the clone is done.
      next: async (_id: string, _name: string, match: (payload: unknown) => boolean) => {
        // The engine listens before it asks for the clone, so the progress can't come first.
        await new Promise((resolve) => setTimeout(resolve, 0));
        const jobId = (calls.find((c) => c.method === 'projects.clone')?.params as { jobId?: string } | undefined)?.jobId ?? 'none';
        const payload = { jobId, state: 'done', projectId: '0000000000000a09', brings: null, error: null, ...((overrides.cloned as object) ?? {}) };
        return match(payload) ? payload : null;
      },
      call: async (computerId: string, method: string, params: unknown) => {
        calls.push({ computerId, method, params });
        if (overrides.fail && method === overrides.fail) throw new Error('UNAVAILABLE');
        if (overrides.forbid && method === overrides.forbid) throw new RpcError('FORBIDDEN', 'Not from there.');
        if (method === 'projects.list') return overrides.projects ?? PROJECTS;
        if (method === 'options.get') return { profiles: [{ id: 'prof-work', name: 'Work' }, { id: 'prof-cop', name: 'Copilot', provider: { id: 'copilot' } }] };
        if (method === 'session.create') return overrides.created ?? { sessionId: 'remote-1' };
        if (method === 'projects.clonePlan') return overrides.clonePlan ?? { state: 'free', repo: { owner: 'me', name: 'app' }, name: 'app', where: '~/Developer/app' };
        if (method === 'projects.clone') return {};
        if (method === 'agents.policy') return overrides.policy ?? { enabled: true, level: 'read', projects: 'all', modeCap: 'acceptEdits' };
        if (method === 'sessions.find') return { sessions: [{ id: 'r9', title: 'Login fix', updatedAt: Date.UTC(2026, 11, 5, 9, 30), did: 'Registered the callback' }] };
        if (method === 'catchup.get') return { catchUp: card('finished', ['Registered the callback']) };
        if (method === 'session.message') return {};
        if (method === 'sessions.list') return { sessions: [{ id: 'r9', title: 'Mac side', projectId: '0000000000000a02', updatedAt: 5 }, { id: 'r8', title: 'Site work', projectId: '0000000000000a01', updatedAt: 6 }] };
        if (method === 'links.create') return overrides.linked ?? { direction: 'both', deviceId: 'dev-here' };
        if (method === 'links.update' || method === 'links.remove') return {};
        if (method === 'session.reply') return { reply: 'myapp://auth/callback' };
        if (method === 'session.brief' && overrides.briefRefusal) throw new Error(overrides.briefRefusal);
        if (method === 'session.brief') return { brief: `Brief of ${(params as { sessionId: string }).sessionId}` };
        throw new Error(`unexpected ${method}`);
      },
    };
    return { computers, calls, localProject: async () => ({ name: 'app', repos: ['me/app'] }) };
  }

  it('finds the project by its repository, asks on a card that names the computer, then starts it there', async () => {
    const { computers, calls, localProject } = remote();
    const { orchestrator, asks, started, parents } = setup({ computers, localProject });
    const result = await orchestrator.startChild('plain', { title: 'Windows smoke', prompt: 'Run the smoke.', computer: 'MYSTIC', agent: 'copilot', workspace: 'current', model: 'sonnet' });
    expect(asks).toEqual([{ sessionId: 'plain', ask: { title: 'Windows smoke', prompt: 'Run the smoke.', agent: 'Copilot', workspace: 'current', computer: 'mystic', project: 'Work app', reportBack: true } }]);
    expect(calls.at(-1)).toEqual({ computerId: 'c1', method: 'session.create', params: { projectId: '0000000000000a02', prompt: 'Run the smoke.', title: 'Windows smoke', profileId: 'prof-cop', model: 'sonnet', worktree: false, agent: { sessionId: 'plain', title: 'A session' } } });
    expect(result).toEqual({ text: expect.stringContaining('Started "Windows smoke" on mystic as session remote:c1:remote-1, in its project "Work app".') });
    // Nothing starts here, and nothing nests: a parent works within one computer.
    expect(started).toEqual([]);
    expect(parents.size).toBe(0);
  });

  it('starts for a companion in its project there, its name as the origin, and without a card its rule allowed (#424)', async () => {
    const { computers, calls, localProject } = remote();
    const { orchestrator, asks } = setup({ computers, localProject, agentTitle: (id) => (id === 'nova-chat' ? 'Nova' : null) });
    const result = await orchestrator.startOnFor('nova-chat', '/work/app', { title: 'Win fix', prompt: 'Go.', agent: null, model: null, workspace: null, computer: 'mystic' }, false);
    expect(asks).toEqual([]);
    expect(calls.at(-1)).toMatchObject({ method: 'session.create', params: { agent: { sessionId: 'nova-chat', title: 'Nova' } } });
    expect(result).toMatchObject({ key: 'remote:c1:remote-1', text: expect.stringMatching(/^Started "Win fix" on mystic/) });
    // A link row, so message_session and wait_for_session reach it; the engine leaves it out of what nests.
    expect(orchestrator.startedChildren()).toEqual([{ sessionId: 'remote:c1:remote-1', parentId: 'nova-chat', title: 'Win fix' }]);
  });

  it('leaves the workspace and the agent to the project there when the call leaves them out', async () => {
    const { computers, calls, localProject } = remote();
    const { orchestrator, asks } = setup({ computers, localProject });
    await orchestrator.startChild('plain', { title: 'A', prompt: 'a', computer: 'mystic' });
    expect(asks[0]!.ask).toMatchObject({ agent: null, workspace: null });
    expect(calls.map((c) => c.method)).toEqual(['projects.list', 'session.create']);
    expect(calls[1]!.params).toEqual({ projectId: '0000000000000a02', prompt: 'a', title: 'A', agent: { sessionId: 'plain', title: 'A session' } });
  });

  it('refuses before the card: an unknown or offline computer, no such project there, an unknown agent', async () => {
    const { computers, localProject } = remote();
    const { orchestrator, asks } = setup({ computers, localProject });
    expect(await orchestrator.startChild('plain', { title: 'A', prompt: 'a', computer: 'nowhere' })).toMatchObject({ error: true, text: expect.stringContaining('Pick one of: mystic, Windows box') });
    expect(await orchestrator.startChild('plain', { title: 'A', prompt: 'a', computer: 'windows box' })).toMatchObject({ error: true, text: expect.stringContaining('Windows box is not connected now') });
    expect(await orchestrator.startChild('plain', { title: 'A', prompt: 'a', computer: 'mystic', agent: 'Gemini' })).toMatchObject({ error: true, text: expect.stringContaining('Pick one of: Work, Copilot') });
    const other = remote({ projects: { projects: [{ id: '0000000000000a03', name: 'app', repo: 'someone/app' }] }, clonePlan: { state: 'off', name: 'app', where: '' } });
    const second = setup({ computers: other.computers, localProject: other.localProject });
    expect(await second.orchestrator.startChild('plain', { title: 'A', prompt: 'a', computer: 'mystic' })).toMatchObject({ error: true, text: expect.stringContaining('Clone from GitHub is off there') });
    expect(asks).toEqual([]);
    expect(second.asks).toEqual([]);
    const none = setup({ localProject });
    expect(await none.orchestrator.startChild('plain', { title: 'A', prompt: 'a', computer: 'mystic' })).toMatchObject({ error: true, text: expect.stringContaining('No other computers are paired') });
  });

  it('starts nothing when you deny it, and says so when the start fails there', async () => {
    const { computers, calls, localProject } = remote({ fail: 'session.create' });
    const { orchestrator, answer } = setup({ computers, localProject });
    answer(false);
    expect(await orchestrator.startChild('plain', { title: 'A', prompt: 'a', computer: 'mystic' })).toEqual({ text: expect.stringContaining('The user did not start "A" on mystic') });
    expect(calls.map((c) => c.method)).toEqual(['projects.list']);
    answer(true);
    expect(await orchestrator.startChild('plain', { title: 'A', prompt: 'a', computer: 'mystic' })).toMatchObject({ error: true, text: expect.stringContaining('could not start on mystic: UNAVAILABLE') });
  });

  /** start_session's own start: the one Always allow covers. */
  const OWN = { allows: true };

  /** Always allow, as the hub keeps it: per computer id, project folder here and project id there. */
  function allowStore() {
    const allows = new Map<string, string>();
    const names = new Map<string, string>();
    const add = (id: string, root: string, projectId: string, name: string) => {
      allows.set(`${id} ${root}`, projectId);
      names.set(`${id} ${root}`, name);
    };
    return { allows, names, startAllows: { has: (id: string, root: string, projectId: string) => allows.get(`${id} ${root}`) === projectId, add } };
  }

  it('remembers Always allow per computer and project, then starts there without a card; a clone still asks', async () => {
    const { computers, calls, localProject } = remote();
    const { allows, names, startAllows } = allowStore();
    const store = startAllows;
    const { orchestrator, asks, answer } = setup({ computers, localProject, startAllows: store });
    answer('always');
    const first = await orchestrator.startChild('plain', { title: 'A', prompt: 'a', computer: 'mystic' }, OWN);
    expect(asks[0]!.ask).toMatchObject({ computer: 'mystic', project: 'Work app', offerAlways: true });
    expect(first.text).toMatch(/^The user allowed it\. Started "A" on mystic/);
    expect([...allows]).toEqual([[`c1 ${ROOT}`, '0000000000000a02']]);
    expect(names.get(`c1 ${ROOT}`)).toBe('Work app');
    answer(false);
    const second = await orchestrator.startChild('plain', { title: 'B', prompt: 'b', computer: 'mystic' }, OWN);
    expect(asks).toHaveLength(1);
    expect(second.text).toMatch(/^The user picked Always allow for this project there, so no card asked\. Started "B" on mystic/);
    expect(calls.filter((c) => c.method === 'session.create')).toHaveLength(2);
    // Not there yet: the clone card asks again, and offers no Always allow.
    const cloning = remote({ projects: { projects: [] } });
    const other = setup({ computers: cloning.computers, localProject: cloning.localProject, startAllows: store });
    await other.orchestrator.startChild('plain', { title: 'C', prompt: 'c', computer: 'mystic' }, OWN);
    expect(other.asks).toHaveLength(1);
    expect(other.asks[0]!.ask.offerAlways).toBeUndefined();
  });

  it('logs a start there without the characters nobody sees in its title', async () => {
    const { computers, localProject } = remote();
    const logged: string[] = [];
    const { orchestrator, answer } = setup({ computers, localProject, startAllows: allowStore().startAllows, log: (_level, line) => void logged.push(line) });
    answer('always');
    const args = { title: 'Fix\u202ethe login', prompt: 'a', computer: 'mystic' };
    await orchestrator.startChild('plain', args, OWN);
    await orchestrator.startChild('plain', args, OWN);
    expect(logged.filter((l) => l.includes('Fix the login'))).toEqual([expect.stringContaining(' started "'), expect.stringContaining(' without a card'), expect.stringContaining(' started "')]);
  });

  it('keeps nothing on a plain Allow, and asks for another computer or project', async () => {
    const { computers, localProject } = remote();
    const { allows, startAllows } = allowStore();
    const { orchestrator, asks } = setup({ computers, localProject, startAllows });
    await orchestrator.startChild('plain', { title: 'A', prompt: 'a', computer: 'mystic' }, OWN);
    expect(allows.size).toBe(0);
    allows.set(`c2 ${ROOT}`, '0000000000000a02');
    allows.set('c1 /somewhere/else', '0000000000000a02');
    await orchestrator.startChild('plain', { title: 'B', prompt: 'b', computer: 'mystic' }, OWN);
    expect(asks).toHaveLength(2);
  });

  it('asks again, offering Always allow, when this project matches another project there than the one allowed', async () => {
    // A second checkout of the repository there, listed first: the match moved from the one allowed.
    const moved = remote({ projects: { projects: [{ id: '0000000000000a07', name: 'scratch copy', repo: 'me/app' }, ...PROJECTS.projects] } });
    const { allows, startAllows } = allowStore();
    allows.set(`c1 ${ROOT}`, '0000000000000a02');
    const { orchestrator, asks, answer } = setup({ computers: moved.computers, localProject: moved.localProject, startAllows });
    answer('always');
    await orchestrator.startChild('plain', { title: 'A', prompt: 'a', computer: 'mystic' }, OWN);
    expect(asks).toHaveLength(1);
    expect(asks[0]!.ask).toMatchObject({ project: 'scratch copy', offerAlways: true });
    expect(allows.get(`c1 ${ROOT}`)).toBe('0000000000000a07');
  });

  it('leaves a companion to its own rules: its card offers no Always allow, and an allow from a session\'s card does not skip it', async () => {
    const { computers, localProject } = remote();
    const { allows, names, startAllows } = allowStore();
    allows.set('c1 /work/app', '0000000000000a02');
    const { orchestrator, asks, answer } = setup({ computers, localProject, startAllows });
    answer('always');
    await orchestrator.startOnFor('nova-chat', '/work/app', { title: 'Win fix', prompt: 'Go.', agent: null, model: null, workspace: null, computer: 'mystic' }, true);
    expect(asks).toHaveLength(1);
    expect(asks[0]!.ask.offerAlways).toBeUndefined();
    // Always on the companion's card keeps nothing.
    expect(names.size).toBe(0);
    // hand_off's start (no `allows`) asks the same way, and so would any new caller.
    allows.set(`c1 ${ROOT}`, '0000000000000a02');
    await orchestrator.startChild('plain', { title: 'Handed', prompt: 'p', computer: 'mystic' });
    expect(asks).toHaveLength(2);
    expect(asks[1]!.ask.offerAlways).toBeUndefined();
  });

  it('says no card asked when an always-allowed start fails there', async () => {
    const failing = remote({ fail: 'session.create' });
    const { allows, startAllows } = allowStore();
    allows.set(`c1 ${ROOT}`, '0000000000000a02');
    const { orchestrator, asks } = setup({ computers: failing.computers, localProject: failing.localProject, startAllows });
    const result = await orchestrator.startChild('plain', { title: 'A', prompt: 'a', computer: 'mystic' }, OWN);
    expect(asks).toHaveLength(0);
    expect(result).toMatchObject({ error: true, text: expect.stringMatching(/^No card asked \(Always allow\), but "A" could not start on mystic/) });
  });

  it('still refuses before the card when agents here may not start there, Always allow or not', async () => {
    const { computers, localProject } = remote();
    const { allows, startAllows } = allowStore();
    allows.set(`c1 ${ROOT}`, '0000000000000a02');
    const { orchestrator, asks } = setup({ computers, localProject, startAllows, agentsOut: () => ({ enabled: true, level: 'off', projects: 'all', modeCap: 'acceptEdits' }) });
    const result = await orchestrator.startChild('plain', { title: 'A', prompt: 'a', computer: 'mystic' });
    expect(result.error).toBe(true);
    expect(asks).toHaveLength(0);
  });

  it('nests the new session under the asking one here, by its row id', async () => {
    const { computers, localProject } = remote();
    const { orchestrator } = setup({ computers, localProject });
    await orchestrator.startChild('plain', { title: 'Windows smoke', prompt: 'Run it.', computer: 'mystic' });
    expect(orchestrator.startedChildren()).toEqual([{ sessionId: 'remote:c1:remote-1', parentId: 'plain', title: 'Windows smoke' }]);
  });

  it('offers to clone the project there when it has none, on the same card, then starts in the clone', async () => {
    const { computers, calls, localProject } = remote({ projects: { projects: [] } });
    const { orchestrator, asks } = setup({ computers, localProject });
    const result = await orchestrator.startChild('plain', { title: 'A', prompt: 'a', computer: 'mystic' });
    expect(asks[0]!.ask).toMatchObject({ computer: 'mystic', project: 'app, cloned there first into ~/Developer/app' });
    expect(calls.map((c) => c.method)).toEqual(['projects.list', 'projects.clonePlan', 'projects.clone', 'session.create']);
    expect(calls[2]!.params).toMatchObject({ url: 'https://github.com/me/app', name: 'app' });
    expect(calls[3]!.params).toMatchObject({ projectId: '0000000000000a09' });
    expect(result.text).toContain('in its project "app"');
  });

  it('asks again when the clone brings hooks, and starts nothing when you say no', async () => {
    const brings = { hooks: [{ event: 'PreToolUse', command: './check.sh' }], mcpServers: [], allow: [], plugins: [], settings: [] };
    const { computers, calls, localProject } = remote({ projects: { projects: [] }, cloned: { brings } });
    const seen: unknown[] = [];
    const { orchestrator } = setup({ computers, localProject, askBrings: async (_id, _computer, _repo, lines) => (seen.push(lines), false) });
    expect(await orchestrator.startChild('plain', { title: 'A', prompt: 'a', computer: 'mystic' })).toMatchObject({ error: true, text: expect.stringContaining('did not start a session in it') });
    expect(seen).toEqual([[['Hook (PreToolUse)', './check.sh']]]);
    expect(calls.map((c) => c.method)).not.toContain('session.create');
  });

  it('lets an orchestrator start on another computer without a card, as one of its sessions', async () => {
    const { computers, calls, localProject } = remote();
    const { orchestrator, asks, store } = setup({ computers, localProject });
    const result = await orchestrator.run('orc', 'start_session', { title: 'Windows smoke', prompt: 'Run it.', computer: 'mystic' });
    expect(result.text).toContain('Started "Windows smoke" on mystic as session remote:c1:remote-1');
    expect(asks).toEqual([]);
    expect(calls.at(-1)!.method).toBe('session.create');
    expect(store.workersOf('orc')).toMatchObject([{ sessionId: 'remote:c1:remote-1', title: 'Windows smoke' }]);
  });

  it('lists the computers, and which have this project', async () => {
    const { computers, localProject } = remote();
    const { orchestrator } = setup({ computers, localProject });
    const { text } = await orchestrator.listComputers('plain');
    // An older Seshboard there can't say what agents may do: start, as before.
    expect(text.split('\n').slice(0, 2)).toEqual(['- mystic: connected, has this project as "Work app"; agents may start sessions there and read the ones they started', '- Windows box: not connected now']);
    expect((await setup().orchestrator.listComputers('plain')).text).toContain('No other computers are paired');
  });

  const READ = { enabled: true, level: 'read', projects: 'all', modeCap: 'acceptEdits' } as const;

  it('says what agents may do there: what both computers allow, in this project (#419)', async () => {
    const both = remote({ features: ['agents'] });
    expect((await setup({ computers: both.computers, localProject: both.localProject, agentsOut: () => READ }).orchestrator.listComputers('plain')).text).toContain('"Work app"; agents may start, find and read sessions there');
    expect((await setup({ computers: both.computers, localProject: both.localProject }).orchestrator.listComputers('plain')).text).toContain('"Work app"; agents may start sessions there');
    const otherProjects = remote({ features: ['agents'], policy: { ...READ, projects: ['0000000000000a01'] } });
    expect((await setup({ computers: otherProjects.computers, localProject: otherProjects.localProject, agentsOut: () => READ }).orchestrator.listComputers('plain')).text).toContain('"Work app"; agents may do nothing there');
  });

  it('finds and reads this project’s sessions there, keyed so read_session takes them (#419)', async () => {
    const { computers, calls, localProject } = remote({ features: ['agents'] });
    const { orchestrator } = setup({ computers, localProject, agentsOut: () => READ });
    const found = await orchestrator.findOn('plain', 'mystic', 'login', 10);
    expect(found.text).toContain('- remote:c1:r9 "Login fix" (2026-12-05 09:30 UTC): Registered the callback');
    expect(calls.at(-1)).toEqual({ computerId: 'c1', method: 'sessions.find', params: { projectId: '0000000000000a02', query: 'login', limit: 10, agent: { sessionId: 'plain', title: 'A session' } } });
    expect((await orchestrator.readOn('plain', 'c1', 'r9')).text).toMatch(/^Brief of r9\n\nThis is a session on mystic\./);
    expect(calls.at(-1)!.params).toEqual({ sessionId: 'r9', agent: { sessionId: 'plain', title: 'A session' } });
    // An orchestrator reads its session there too.
    await orchestrator.run('orc', 'start_session', { title: 'Windows smoke', prompt: 'Run it.', computer: 'mystic' });
    expect((await orchestrator.run('orc', 'read_session', { session: 'remote:c1:remote-1' })).text).toContain('Brief of remote-1');
  });

  it('reads and waits for the sessions it started there at Start, and finds or reads no other', async () => {
    const { computers, calls, localProject } = remote({ features: ['agents', 'agents.read-started'] });
    // No agentsOut: Start, the default, here.
    const { orchestrator } = setup({ computers, localProject });
    await orchestrator.startChild('plain', { title: 'Windows smoke', prompt: 'Run it.', computer: 'mystic' });
    expect((await orchestrator.readOn('plain', 'mystic', 'remote-1')).text).toMatch(/^Brief of remote-1\n\nThis is a session on mystic\./);
    expect(calls.at(-1)).toEqual({ computerId: 'c1', method: 'session.brief', params: { sessionId: 'remote-1', agent: { sessionId: 'plain', title: 'A session' } } });
    expect((await orchestrator.waitFor('plain', { session: 'remote:c1:remote-1' })).text).toContain('Brief of remote-1');
    // Another session's, or the same one asked by another session: Read.
    expect(await orchestrator.readOn('plain', 'mystic', 'r9')).toMatchObject({ error: true, text: expect.stringContaining('Agents here may not find or read sessions on mystic') });
    expect(await orchestrator.readOn('other', 'mystic', 'remote-1')).toMatchObject({ error: true, text: expect.stringContaining('may not find or read') });
    expect(await orchestrator.findOn('plain', 'mystic', null, 10)).toMatchObject({ error: true, text: expect.stringContaining('may not find or read') });
    // An orchestrator reads its own session there at Start too.
    await orchestrator.run('orc', 'start_session', { title: 'Lint', prompt: 'Lint it.', computer: 'mystic' });
    expect((await orchestrator.run('orc', 'read_session', { session: 'remote:c1:remote-1' })).text).toContain('Brief of remote-1');
  });

  it('refuses its own session there when agents here are off, and says when an older Seshboard there wants Read', async () => {
    const off = remote({ features: ['agents', 'agents.read-started'] });
    // Started at Start, then the user turned agents here off for that computer.
    let level: 'start' | 'off' = 'start';
    const here = setup({ computers: off.computers, localProject: off.localProject, agentsOut: () => ({ enabled: true, level, projects: 'all', modeCap: 'none' }) });
    await here.orchestrator.startChild('plain', { title: 'A', prompt: 'a', computer: 'mystic' });
    level = 'off';
    expect(await here.orchestrator.readOn('plain', 'mystic', 'remote-1')).toMatchObject({ error: true, text: expect.stringContaining('Agents here may not read the sessions they started on mystic') });
    expect(await here.orchestrator.waitFor('plain', { session: 'remote:c1:remote-1' })).toMatchObject({ error: true });

    const older = remote({ features: ['agents'], briefRefusal: 'Agents may not find or read sessions on mystic. The user allows it in Settings › Remote › Paired devices there.' });
    const { orchestrator } = setup({ computers: older.computers, localProject: older.localProject });
    await orchestrator.startChild('plain', { title: 'A', prompt: 'a', computer: 'mystic' });
    expect(await orchestrator.readOn('plain', 'mystic', 'remote-1')).toMatchObject({ error: true, text: expect.stringMatching(/may not find or read sessions on mystic\..* mystic runs an older Seshboard, which needs the Read level even for the sessions you started there\.$/) });
  });

  it('reports a turn there to the session that asked with report_back, from that computer’s list and catch-up (#419)', async () => {
    const { computers, calls, localProject } = remote();
    const { orchestrator, asks, sent } = setup({ computers, localProject });
    await orchestrator.startChild('plain', { title: 'Windows smoke', prompt: 'Run it.', computer: 'mystic', report_back: true });
    expect(asks[0]!.ask.reportBack).toBe(true);
    await orchestrator.remoteListed('c1', [{ id: 'remote-1', status: 'working' }]);
    await orchestrator.remoteListed('c1', [{ id: 'remote-1', status: 'unread' }]);
    expect(calls.at(-1)).toMatchObject({ method: 'catchup.get', params: { sessionId: 'remote-1' } });
    expect(sent).toEqual([{ sessionId: 'plain', text: expect.stringMatching(/^Session update .*"Windows smoke" \(remote:c1:remote-1\) finished its turn\.\n- Registered the callback/), mode: 'steer' }]);
  });

  it('names a companion’s open questions in the update of the session they are about (#424)', async () => {
    const { orchestrator, sent } = setup({ openQuestions: (parent, session) => (parent === 'plain' && session === 'worker-1' ? ['Push Fix login?'] : []) });
    await orchestrator.startChild('plain', { title: 'Fix login', prompt: 'x', report_back: true });
    orchestrator.turnEnded('worker-1', 'clean', null);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain('Still open for the user: “Push Fix login?”. If this settles it, call close_question.');
  });

  it('says in the update which sessions of the same request still run', async () => {
    const { orchestrator, sent } = setup({ requestOf: (parent, session) => (parent === 'plain' && session === 'worker-1' ? { running: [{ title: 'Docs' }], ended: [] } : null) });
    await orchestrator.startChild('plain', { title: 'Fix login', prompt: 'x', report_back: true });
    orchestrator.turnEnded('worker-1', 'clean', null);
    expect(sent[0]!.text).toContain('Still running for the same request: "Docs".');
  });

  it('knows from a computer’s list whether a session there works', async () => {
    const { orchestrator } = setup();
    expect(orchestrator.workingThere('remote:c1:remote-1')).toBeUndefined();
    await orchestrator.remoteListed('c1', [{ id: 'remote-1', status: 'working' }]);
    expect(orchestrator.workingThere('remote:c1:remote-1')).toBe(true);
    await orchestrator.remoteListed('c1', [{ id: 'remote-1', status: 'idle' }]);
    expect(orchestrator.workingThere('remote:c1:remote-1')).toBe(false);
  });

  it('reports an orchestrator’s session there without asking (#419)', async () => {
    const { computers, localProject } = remote();
    const { orchestrator, sent } = setup({ computers, localProject });
    await orchestrator.run('orc', 'start_session', { title: 'Windows smoke', prompt: 'Run it.', computer: 'mystic' });
    await orchestrator.remoteListed('c1', [{ id: 'remote-1', status: 'working' }]);
    await orchestrator.remoteListed('c1', [{ id: 'remote-1', status: 'error' }]);
    expect(sent).toEqual([{ sessionId: 'orc', text: expect.stringContaining('"Windows smoke" (remote:c1:remote-1) failed.'), mode: 'steer' }]);
  });

  it('messages a session it started there and waits for its reply there (#419)', async () => {
    const { computers, calls, localProject } = remote({ features: ['agents', 'agents.messages'] });
    const { orchestrator, sent } = setup({ computers, localProject, agentsOut: () => ({ ...READ, level: 'message' }) });
    await orchestrator.startChild('plain', { title: 'Windows smoke', prompt: 'Run it.', computer: 'mystic', report_back: true });
    await orchestrator.remoteListed('c1', [{ id: 'remote-1', status: 'working' }]);
    const answer = orchestrator.messageChild('plain', { session: 'remote:c1:remote-1', text: 'Which callback URL?', wait: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls.at(-1)).toEqual({ computerId: 'c1', method: 'session.message', params: { sessionId: 'remote-1', text: 'Which callback URL?', agent: { sessionId: 'plain', title: 'A session' }, waits: true } });
    // While it waits, the session there can't wait back on it: that would never end.
    expect(orchestrator.remoteWaits('remote-1', 'plain', true)).toContain('waiting for your reply');
    expect(orchestrator.remoteWaits('remote-9', 'plain', false)).toBeNull();
    await orchestrator.remoteListed('c1', [{ id: 'remote-1', status: 'unread' }]);
    const { text } = await answer;
    expect(text).toContain('"Windows smoke" finished its turn.');
    expect(text).toContain('Its last reply:\n\nmyapp://auth/callback');
    // The wait stood in for the Session update report_back would send.
    expect(sent).toEqual([]);
  });

  it('passes on your approval to a session it started there only after the card here, where that computer takes it (#424)', async () => {
    const RELAY = ['agents', 'agents.messages', 'agents.relay-approval'];
    const run = async (opts: { features?: string[]; policy?: unknown; connected?: boolean; allow?: boolean }) => {
      const fx = remote({ features: opts.features ?? RELAY, policy: opts.policy ?? { ...READ, level: 'message', relayApprovals: true } });
      // Away only after the start, as a computer that went to sleep.
      let online = true;
      const computers = { ...fx.computers, list: () => fx.computers.list().map((c) => (c.id === 'c1' ? { ...c, connected: online } : c)) };
      const { calls, localProject } = fx;
      const { orchestrator, sent } = setup({ computers, localProject, agentsOut: () => ({ ...READ, level: 'message' }) });
      await orchestrator.startChild('plain', { title: 'Windows smoke', prompt: 'Run it.', computer: 'mystic' });
      online = opts.connected !== false;
      const asked: Array<{ id: string; title: string; computer: string | null }> = [];
      const result = await orchestrator.relayToChild('plain', { session: 'remote:c1:remote-1', text: 'Commit and push to dev.', on_behalf_of_user: true }, async (target) => (asked.push(target), opts.allow ?? true));
      return { result, asked, messages: calls.filter((c) => c.method === 'session.message'), sent };
    };
    // Allowed on the card here: that computer gets the plain text and the approval, and writes the header itself.
    const ok = await run({});
    expect(ok.asked).toEqual([{ id: 'remote:c1:remote-1', title: 'Windows smoke', computer: 'mystic' }]);
    expect(ok.result.text).toContain('Sent to "Windows smoke"');
    expect(ok.messages).toEqual([{ computerId: 'c1', method: 'session.message', params: { sessionId: 'remote-1', text: 'Commit and push to dev.', agent: { sessionId: 'plain', title: 'A session' }, approval: 'card' } }]);
    // Denied on the card: nothing goes there at all.
    const denied = await run({ allow: false });
    expect(denied.result.text).toContain('nothing was sent');
    expect(denied.messages).toEqual([]);
    // An older Seshboard there, a computer that is away, or one that doesn't take your approvals: refused before any card.
    const refusals: Array<[Parameters<typeof run>[0], string]> = [
      [{ features: ['agents', 'agents.messages'] }, 'mystic runs an older Seshboard that can’t take your approvals'],
      [{ connected: false }, 'mystic is not connected now, and on_behalf_of_user goes only while it is'],
      [{ policy: { ...READ, level: 'message' } }, 'mystic doesn’t take your approvals passed on from this computer'],
      [{ policy: READ }, 'may not message sessions on mystic'],
    ];
    for (const [opts, says] of refusals) {
      const refused = await run(opts);
      expect(refused.result).toMatchObject({ error: true, text: expect.stringContaining(says) });
      expect(refused.asked).toEqual([]);
      expect(refused.messages).toEqual([]);
    }
    // The flag without the card that allowed it never goes there as your words.
    const { computers, calls, localProject } = remote({ features: RELAY, policy: { ...READ, level: 'message', relayApprovals: true } });
    const { orchestrator } = setup({ computers, localProject, agentsOut: () => ({ ...READ, level: 'message' }) });
    await orchestrator.startChild('plain', { title: 'Windows smoke', prompt: 'Run it.', computer: 'mystic' });
    expect(await orchestrator.messageChild('plain', { session: 'remote:c1:remote-1', text: 'Commit.', on_behalf_of_user: true })).toMatchObject({ error: true, text: expect.stringContaining('needs the user’s Allow on a card first') });
    expect(calls.filter((c) => c.method === 'session.message')).toEqual([]);
  });

  it('passes on your approval without a card once you picked Always allow, to any session it started in that project there', async () => {
    const HERE = '0000000000000a02';
    const run = async (sessionProject: string | null | undefined, store = allowStore(), more: { fail?: string; projects?: string[]; name?: string } = {}) => {
      const fx = remote({ features: ['agents', 'agents.messages', 'agents.relay-approval'], policy: { ...READ, level: 'message', relayApprovals: true, sessionProject } });
      let online = true;
      const list = () => fx.computers.list().map((c) => (c.id === 'c1' ? { ...c, connected: online } : c));
      const call = async (id: string, method: string, params: unknown) => {
        if (started && more.fail === 'asleep' && method === 'projects.list') online = false;
        if (started && (more.fail === method || !online)) throw new Error('UNAVAILABLE');
        const answer = await fx.computers.call(id, method, params);
        if (more.name && method === 'projects.list') return { projects: PROJECTS.projects.map((p) => (p.id === HERE ? { ...p, name: more.name } : p)) };
        return started && more.projects && method === 'agents.policy' ? { ...(answer as object), projects: more.projects } : answer;
      };
      let started = false;
      const { orchestrator } = setup({ computers: { ...fx.computers, list, call }, localProject: fx.localProject, agentsOut: () => ({ ...READ, level: 'message' }), relayAllows: store.startAllows });
      await orchestrator.startChild('plain', { title: 'Windows smoke', prompt: 'Run it.', computer: 'mystic' });
      started = true;
      const asked: Array<string | undefined> = [];
      const relay = (answer: SessionStartAnswer) => orchestrator.relayToChild('plain', { session: 'remote:c1:remote-1', text: 'Commit and push.', on_behalf_of_user: true }, async (target) => (asked.push(target.project), answer));
      const approvals = () => fx.calls.filter((c) => c.method === 'session.message').map((c) => (c.params as { approval?: string }).approval);
      return { relay, asked, approvals, store };
    };
    const first = await run(HERE);
    // A plain Allow keeps nothing, Always allow keeps the computer, the project here and the one there.
    await first.relay(true);
    expect(first.store.allows.size).toBe(0);
    await first.relay('always');
    expect(first.asked).toEqual(['Work app', 'Work app']);
    expect([...first.store.allows]).toEqual([[`c1 ${ROOT}`, HERE]]);
    // From then on no card, and that computer is told it was your rule, not a card.
    const sent = await first.relay(false);
    expect(first.asked).toHaveLength(2);
    expect(sent.text).toMatch(/^The user picked Always allow for passing on their approvals.*Sent to "Windows smoke"/);
    expect(first.approvals()).toEqual(['card', 'card', 'rule']);
    // A session in another project there, one that left its project, an older Seshboard that doesn't say, or projects
    // that can't be read: a card for this once, with no Always allow.
    for (const other of [await run('0000000000000a01', first.store), await run(null, first.store), await run(undefined, first.store), await run(HERE, first.store, { fail: 'projects.list' })]) {
      await other.relay(false);
      expect(other.asked).toEqual([undefined]);
      expect(other.approvals()).toEqual([]);
    }
    // The project's name comes from that computer: one line, without control characters.
    const named = await run(HERE, allowStore(), { name: 'Work\napp' });
    await named.relay(false);
    expect(named.asked).toEqual(['Work app']);
    // Refused there under the rule: the agent hears that no card asked.
    const failing = await run(HERE, first.store, { fail: 'session.message' });
    expect(await failing.relay(false)).toMatchObject({ error: true, text: expect.stringMatching(/^No card asked \(Always allow\), but it did not go through\. Could not message/) });
    // That computer limits agents to other projects, or went to sleep meanwhile: said without a card.
    for (const [opts, says] of [[{ projects: ['0000000000000a01'] }, 'may not use this project on mystic'], [{ fail: 'asleep' }, 'mystic is not connected now']] as const) {
      const refused = await run(HERE, allowStore(), opts as { fail?: string; projects?: string[] });
      expect(await refused.relay('always')).toMatchObject({ error: true, text: expect.stringContaining(says) });
      expect(refused.asked).toEqual([]);
      expect(refused.store.allows.size).toBe(0);
    }
  });

  it('refuses a relayed approval to an older Seshboard when it is sent, never sending it as an agent’s (#424)', async () => {
    const { computers, calls, localProject } = remote({ features: ['agents', 'agents.messages'] });
    const { orchestrator } = setup({ computers, localProject, agentsOut: () => ({ ...READ, level: 'message' }) });
    await orchestrator.startChild('plain', { title: 'Windows smoke', prompt: 'Run it.', computer: 'mystic' });
    // What a companion's own card (relayGate) hands on: the approval is set, so routing checks the feature itself.
    expect(await orchestrator.messageChild('plain', { session: 'remote:c1:remote-1', text: 'Commit.', on_behalf_of_user: true }, 'card')).toMatchObject({ error: true, text: expect.stringContaining('older Seshboard') });
    expect(calls.filter((c) => c.method === 'session.message')).toEqual([]);
  });

  /** The demo computer, which goes away and comes back as the test says. */
  function flaky(fail?: string) {
    const fx = remote({ features: ['agents', 'agents.messages'], ...(fail ? { fail } : {}) });
    let online = true;
    const computers = { ...fx.computers, list: () => [{ id: 'c1', name: 'mystic', connected: online, features: online ? ['agents', 'agents.messages'] : [] }] };
    const outbox = new AgentOutbox(tempStore().cache.db);
    return { ...fx, computers, outbox, go: (on: boolean) => void (online = on) };
  }

  it('keeps a message for a computer that is away, and sends it when it connects (#419)', async () => {
    const { computers, calls, localProject, outbox, go } = flaky();
    const { orchestrator, sent } = setup({ computers, localProject, outbox, agentsOut: () => ({ ...READ, level: 'message' }) });
    await orchestrator.startChild('plain', { title: 'Windows smoke', prompt: 'Run it.', computer: 'mystic' });
    go(false);
    const queued = await orchestrator.messageChild('plain', { session: 'remote:c1:remote-1', text: 'Which callback URL?', wait: true });
    expect(queued.text).toContain('mystic is not connected now. The message to "Windows smoke" waits and goes when it connects');
    expect(queued.text).toContain('nothing to wait for yet');
    expect(calls.map((c) => c.method)).not.toContain('session.message');
    // Still away: nothing goes.
    await orchestrator.flushOutbox('c1');
    expect(outbox.pending('c1')).toHaveLength(1);
    go(true);
    await orchestrator.flushOutbox('c1');
    expect(calls.at(-1)).toEqual({ computerId: 'c1', method: 'session.message', params: { sessionId: 'remote-1', text: 'Which callback URL?', agent: { sessionId: 'plain', title: 'A session' } } });
    expect(outbox.pending('c1')).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('messages a companion’s chat there by its key, and keeps the message while that computer is away (#424)', async () => {
    const { computers, calls, localProject, outbox, go } = flaky();
    const { orchestrator } = setup({ computers, localProject, outbox, agentsOut: () => ({ ...READ, level: 'message' }) });
    const sent = await orchestrator.messageThere('plain', 'remote:c1:nova-chat', 'Nova on mystic', { text: 'Is the build green?' });
    expect(sent.text).toContain('Sent to "Nova on mystic"');
    expect(calls.at(-1)).toMatchObject({ method: 'session.message', params: { sessionId: 'nova-chat', text: 'Is the build green?' } });
    go(false);
    expect((await orchestrator.messageThere('plain', 'remote:c1:nova-chat', 'Nova on mystic', { text: 'And now?' })).text).toContain('mystic is not connected now');
    expect(outbox.pending('c1')).toHaveLength(1);
  });

  it('sends your @ message to a companion’s chat there now, and brings back its reply when that turn ends (#424)', async () => {
    const { computers, calls, localProject, outbox, go } = flaky();
    // It goes the agents' way, so this computer's Outgoing level for mystic must be Message.
    const { orchestrator } = setup({ computers, localProject, outbox, agentsOut: () => ({ ...READ, level: 'message' }) });
    await orchestrator.remoteListed('c1', [{ id: 'nova-chat', status: 'idle' }]);
    const { ended } = await orchestrator.askThere('plain', 'remote:c1:nova-chat', 'Is the build green?', 60_000);
    expect(calls.at(-1)).toEqual({ computerId: 'c1', method: 'session.message', params: { sessionId: 'nova-chat', text: 'Is the build green?', agent: { sessionId: 'plain', title: 'A session' } } });
    await orchestrator.remoteListed('c1', [{ id: 'nova-chat', status: 'working' }]);
    await orchestrator.remoteListed('c1', [{ id: 'nova-chat', status: 'unread' }]);
    expect(await ended).toEqual({ end: 'finished', reply: 'myapp://auth/callback' });
    // Away: it never waits in the outbox, it says so at once.
    go(false);
    await expect(orchestrator.askThere('plain', 'remote:c1:nova-chat', 'And now?', 60_000)).rejects.toThrow('mystic is not connected now');
    expect(outbox.pending('c1')).toEqual([]);
  });

  describe('what the user can change about a refusal (blocked.ts)', () => {
    const MESSAGE = { ...READ, level: 'message' as const };
    const there = (fix: string) => ({ code: 'refused-there', about: { computer: 'mystic', here: 'laptop', fix } });
    const policy = (more: object = {}) => ({ enabled: true, level: 'message', projects: 'all', modeCap: 'none', ...more });
    const at = (overrides: Parameters<typeof remote>[0], own: RemoteAgentPolicy = MESSAGE) => {
      const made = remote({ features: ['projects.clone', 'agents', 'agents.messages', 'agents.links'], ...overrides });
      return { ...setup({ computers: made.computers, localProject: made.localProject, agentsOut: () => own, computerName: () => 'laptop' }), calls: made.calls };
    };
    const start = { title: 'A', prompt: 'a', computer: 'mystic' };

    it('is this computer’s switch when agents across computers are off here, for every tool, and nothing is asked there', async () => {
      const { orchestrator, asks, calls } = at({}, { ...MESSAGE, enabled: false });
      for (const result of [await orchestrator.startChild('plain', start), await orchestrator.findOn('plain', 'mystic', null, 5), await orchestrator.readOn('plain', 'mystic', 'r9')]) {
        expect(result).toMatchObject({ error: true, blocked: { code: 'agents-off' }, text: expect.stringMatching(/off on this computer.*Only the user can change this/) });
      }
      expect(asks).toEqual([]);
      expect(calls).toEqual([]);
    });

    it('has no card for this computer’s own level for that one', async () => {
      const result = await at({}, { ...READ, level: 'off' }).orchestrator.startChild('plain', start);
      expect(result).toMatchObject({ error: true, text: expect.stringContaining('Agents here may not start sessions on mystic') });
      expect(result.blocked).toBeUndefined();
    });

    it('is the other computer’s setting when its policy says no, before the card', async () => {
      for (const [change, fix] of [[{ enabled: false }, 'switch'], [{ level: 'off' }, 'start'], [{ projects: ['another'] }, 'projects']] as const) {
        const { orchestrator, asks } = at({ policy: policy(change) });
        expect((await orchestrator.startChild('plain', start)).blocked).toEqual(there(fix));
        expect(asks).toEqual([]);
      }
    });

    it('is read from its policy when it refuses the call itself, not from what it says', async () => {
      const found = await at({ forbid: 'sessions.find', policy: policy({ level: 'start' }) }).orchestrator.findOn('plain', 'mystic', null, 5);
      expect(found).toMatchObject({ error: true, text: expect.stringContaining('Not from there.'), blocked: there('read') });
      expect((await at({ forbid: 'session.brief', policy: policy({ enabled: false }) }).orchestrator.readOn('plain', 'mystic', 'r9')).blocked).toEqual(there('switch'));
      // Its project isn't one agents may use there: looked up, as the call names only the session.
      expect((await at({ forbid: 'session.brief', policy: policy({ projects: ['another'] }) }).orchestrator.readOn('plain', 'mystic', 'r9')).blocked).toEqual(there('projects'));
      // Refused for a reason no setting there explains, or failed some other way: no card.
      expect((await at({ forbid: 'session.brief', policy: policy() }).orchestrator.readOn('plain', 'mystic', 'r9')).blocked).toBeUndefined();
      expect((await at({ fail: 'session.brief', policy: policy({ enabled: false }) }).orchestrator.readOn('plain', 'mystic', 'r9')).blocked).toBeUndefined();
    });

    it('names Message for a message, and your own @ message throws the same reason', async () => {
      const { orchestrator } = at({ forbid: 'session.message', policy: policy({ level: 'read' }) });
      await orchestrator.startChild('plain', start);
      expect((await orchestrator.messageChild('plain', { session: 'remote:c1:remote-1', text: 'hi' })).blocked).toEqual(there('message'));
      const error = await orchestrator.askThere('plain', 'remote:c1:nova-chat', 'go', 60_000).catch((e: unknown) => e);
      expect(await orchestrator.blockedThere('c1', 'companion', {}, error)).toEqual(there('companions'));
      const off = at({}, { ...MESSAGE, enabled: false });
      await expect(off.orchestrator.askThere('plain', 'remote:c1:nova-chat', 'go', 60_000)).rejects.toMatchObject({ code: 'FORBIDDEN', details: { blocked: { code: 'agents-off' } } });
    });

    it('is Clone from GitHub there when the project would have to be cloned and that is off', async () => {
      const result = await at({ projects: { projects: [] }, clonePlan: { state: 'off', name: 'app', where: '' } }).orchestrator.startChild('plain', start);
      expect(result).toMatchObject({ error: true, blocked: there('clone') });
    });

    it('passes on that an agent isn’t signed in here', async () => {
      const blocked = { code: 'sign-in' as const, about: { profile: 'prof-cop', name: 'Copilot', agent: 'GitHub Copilot CLI' } };
      const { orchestrator } = setup({
        start: async () => {
          throw new RpcError('PROVIDER_FAILED', 'Not signed in to GitHub Copilot CLI.', { blocked });
        },
      });
      expect(await orchestrator.startChild('plain', { title: 'A', prompt: 'a' })).toMatchObject({ error: true, blocked, text: expect.stringContaining('Not signed in to GitHub Copilot CLI.') });
    });
  });

  it('throws what that computer said when it refuses your @ message, and times out without an answer (#424)', async () => {
    const refusing = flaky('session.message');
    const { orchestrator } = setup({ computers: refusing.computers, localProject: refusing.localProject, agentsOut: () => ({ ...READ, level: 'message' }) });
    await expect(orchestrator.askThere('plain', 'remote:c1:nova-chat', 'go', 60_000)).rejects.toThrow('UNAVAILABLE');
    const quiet = flaky();
    const second = setup({ computers: quiet.computers, localProject: quiet.localProject, agentsOut: () => ({ ...READ, level: 'message' }) });
    const { ended } = await second.orchestrator.askThere('plain', 'remote:c1:nova-chat', 'go', 5);
    expect(await ended).toEqual({ end: 'timeout', reply: null });
    // Below Message out from here: refused before anything goes.
    const low = flaky();
    const third = setup({ computers: low.computers, localProject: low.localProject, agentsOut: () => READ });
    await expect(third.orchestrator.askThere('plain', 'remote:c1:nova-chat', 'go', 60_000)).rejects.toThrow(/may not message sessions on mystic/);
    expect(low.calls.map((c) => c.method)).not.toContain('session.message');
  });

  it('tells the sender when the computer refuses a message that waited (#419)', async () => {
    const { computers, localProject, outbox, go } = flaky('session.message');
    const { orchestrator, sent } = setup({ computers, localProject, outbox, agentsOut: () => ({ ...READ, level: 'message' }) });
    await orchestrator.startChild('plain', { title: 'Windows smoke', prompt: 'Run it.', computer: 'mystic' });
    go(false);
    await orchestrator.messageChild('plain', { session: 'remote:c1:remote-1', text: 'q' });
    go(true);
    await orchestrator.flushOutbox('c1');
    expect(outbox.pending('c1')).toEqual([]);
    expect(sent).toEqual([{ sessionId: 'plain', text: 'Seshboard (not the user): your message to "Windows smoke" on mystic could not be delivered: UNAVAILABLE' }]);
  });

  it('refuses a message there below the Message level, or to a computer too old to take it (#419)', async () => {
    const { computers, localProject } = remote({ features: ['agents', 'agents.messages'] });
    const { orchestrator } = setup({ computers, localProject, agentsOut: () => READ });
    await orchestrator.startChild('plain', { title: 'Windows smoke', prompt: 'Run it.', computer: 'mystic' });
    expect(await orchestrator.messageChild('plain', { session: 'remote:c1:remote-1', text: 'q' })).toMatchObject({ error: true, text: expect.stringContaining('Agents here may not message sessions on mystic') });
    const old = remote({ features: ['agents'] });
    const second = setup({ computers: old.computers, localProject: old.localProject, agentsOut: () => ({ ...READ, level: 'message' }) });
    await second.orchestrator.startChild('plain', { title: 'Windows smoke', prompt: 'Run it.', computer: 'mystic' });
    expect(await second.orchestrator.messageChild('plain', { session: 'remote:c1:remote-1', text: 'q' })).toMatchObject({ error: true, text: expect.stringContaining('can’t take messages from agents') });
  });

  it('refuses what this computer doesn’t allow, and a computer too old to share, before asking it (#419)', async () => {
    const { computers, calls, localProject } = remote({ features: ['agents'] });
    const { orchestrator, asks } = setup({ computers, localProject });
    expect(await orchestrator.findOn('plain', 'mystic', null, 10)).toMatchObject({ error: true, text: expect.stringMatching(/^Agents here may not find or read sessions on mystic/) });
    const off = setup({ computers, localProject, agentsOut: () => ({ ...READ, level: 'off' }) });
    expect(await off.orchestrator.startChild('plain', { title: 'A', prompt: 'a', computer: 'mystic' })).toMatchObject({ error: true, text: expect.stringContaining('Agents here may not start sessions on mystic') });
    expect([...asks, ...off.asks]).toEqual([]);
    expect(calls).toEqual([]);
    const old = remote();
    expect(await setup({ computers: old.computers, localProject: old.localProject, agentsOut: () => READ }).orchestrator.readOn('plain', 'mystic', 'r9')).toMatchObject({ error: true, text: expect.stringContaining('older Seshboard') });
  });

  it('refuses a start before the card when the other computer doesn’t let agents here start there (#419)', async () => {
    const { computers, calls, localProject } = remote({ features: ['agents'], policy: { enabled: true, level: 'off', projects: 'all', modeCap: 'none' } });
    const { orchestrator, asks } = setup({ computers, localProject });
    expect(await orchestrator.startChild('plain', { title: 'A', prompt: 'a', computer: 'mystic' })).toMatchObject({ error: true, text: expect.stringContaining('Agents may not start sessions on mystic') });
    expect(asks).toEqual([]);
    expect(calls.map((c) => c.method)).toEqual(['projects.list', 'agents.policy']);
  });

  describe('agent links across computers (#419 phase 3)', () => {
    const LINKS = ['agents', 'agents.messages', 'agents.links'];
    const MESSAGE = { ...READ, level: 'message' } as const;

    it('links with a session there both ways, and messages it by its key or its own id', async () => {
      const { computers, calls, localProject } = remote({ features: LINKS });
      const { orchestrator } = setup({ computers, localProject, agentsOut: () => MESSAGE, engineKey: () => 'KEY' });
      const link = await orchestrator.linkOn('plain', 'remote:c1:r9', 'you');
      expect(calls.find((c) => c.method === 'links.create')).toEqual({ computerId: 'c1', method: 'links.create', params: { sessionId: 'r9', peer: { sessionId: 'plain', title: 'A session', engineKey: 'KEY' } } });
      expect(link).toMatchObject({ sessionId: 'plain', peerSessionId: 'remote:c1:r9', peerTitle: 'Mac side', peerComputerId: 'c1', direction: 'both', createdBy: 'you' });
      expect((await orchestrator.linkOn('plain', 'remote:c1:r9', 'you')).id).toBe(link.id);
      expect((await orchestrator.messageChild('plain', { session: 'r9', text: 'ping' })).text).toContain('Sent to "Mac side"');
      expect(calls.at(-1)).toMatchObject({ method: 'session.message', params: { sessionId: 'r9', text: 'ping', agent: { sessionId: 'plain' } } });
      orchestrator.pauseLink(link.id, true);
      expect(calls.at(-1)).toEqual({ computerId: 'c1', method: 'links.update', params: { sessionId: 'r9', peerSessionId: 'plain', paused: true } });
      orchestrator.unlink(link.id);
      expect(calls.at(-1)).toEqual({ computerId: 'c1', method: 'links.remove', params: { sessionId: 'r9', peerSessionId: 'plain' } });
    });

    it('keeps only the way both computers allow, and refuses when neither', async () => {
      const there = remote({ features: LINKS, linked: { direction: 'in' } });
      const one = setup({ computers: there.computers, localProject: there.localProject, agentsOut: () => MESSAGE });
      expect((await one.orchestrator.linkOn('plain', 'remote:c1:r9', 'agent')).direction).toBe('out');
      expect(there.calls.find((c) => c.method === 'links.create')!.params).toMatchObject({ agent: { sessionId: 'plain' } });
      const back = remote({ features: LINKS, linked: { direction: 'both', deviceId: 'dev-here' } });
      const read = setup({ computers: back.computers, localProject: back.localProject, agentsOut: () => READ });
      expect((await read.orchestrator.linkOn('plain', 'remote:c1:r9', 'you')).direction).toBe('in');
      expect(await read.orchestrator.messageChild('plain', { session: 'remote:c1:r9', text: 'x' })).toMatchObject({ error: true, text: expect.stringContaining('only the other way') });
      const none = remote({ features: LINKS, linked: { direction: 'in' } });
      const neither = setup({ computers: none.computers, localProject: none.localProject, agentsOut: () => READ });
      await expect(neither.orchestrator.linkOn('plain', 'remote:c1:r9', 'you')).rejects.toThrow('can’t message this computer back');
      expect(none.calls.at(-1)).toMatchObject({ method: 'links.remove', params: { sessionId: 'r9', peerSessionId: 'plain' } });
      expect(neither.orchestrator.linkInfos()).toEqual([]);
    });

    it('keeps the way back only when this computer lets agents there message here (finding F)', async () => {
      const both = remote({ features: LINKS, linked: { direction: 'both', deviceId: 'dev-here' } });
      const asked: string[] = [];
      const readHere = setup({ computers: both.computers, localProject: both.localProject, agentsOut: () => MESSAGE, agentsMayFrom: (deviceId) => (asked.push(deviceId), false) });
      expect((await readHere.orchestrator.linkOn('plain', 'remote:c1:r9', 'you')).direction).toBe('out');
      expect(asked).toEqual(['dev-here']);
      // Neither way: this computer at Read for that computer, and that computer not letting agents here message there.
      const none = remote({ features: LINKS, linked: { direction: 'out', deviceId: 'dev-here' } });
      const neither = setup({ computers: none.computers, localProject: none.localProject, agentsOut: () => MESSAGE, agentsMayFrom: () => false });
      await expect(neither.orchestrator.linkOn('plain', 'remote:c1:r9', 'you')).rejects.toThrow('can’t message this computer back');
    });

    it('refuses a session of another project there, or a computer that can’t link', async () => {
      const { computers, localProject } = remote({ features: LINKS });
      const { orchestrator } = setup({ computers, localProject, agentsOut: () => MESSAGE });
      expect(await orchestrator.remotePeer('plain', 'remote:c1:r8')).toEqual({ error: 'You can only link a session of this project.' });
      expect(await orchestrator.remotePeer('plain', 'remote:c2:r1')).toEqual({ error: expect.stringContaining('Windows box is not connected') });
      const old = remote({ features: ['agents', 'agents.messages'] });
      expect(await setup({ computers: old.computers, localProject: old.localProject }).orchestrator.remotePeer('plain', 'remote:c1:r9')).toEqual({ error: expect.stringContaining('older Seshboard') });
    });

    it('offers this project’s sessions on the computers that take links', async () => {
      const { computers, localProject } = remote({ features: LINKS });
      const { orchestrator } = setup({ computers, localProject });
      expect(await orchestrator.linkCandidates('plain')).toEqual([{ id: 'remote:c1:r9', title: 'Mac side', updatedAt: 5, computer: 'mystic' }]);
    });

    it('keeps its own row of a link made there, which way it reaches back, and follows a pause or an unlink', async () => {
      const { computers, localProject } = remote({ features: LINKS });
      const { orchestrator } = setup({ computers, localProject, agentsOut: () => MESSAGE, computerByKey: (key) => (key === 'KEY' ? { ...computers.list()[0]!, deviceId: 'me-there' } : null) });
      const peer = { sessionId: 'w1', title: 'Windows side', engineKey: 'KEY' };
      expect(orchestrator.linkFromAfar({ sessionId: 'plain', deviceId: 'dev1', peer, inAllowed: true, createdBy: 'you' })).toEqual({ direction: 'both', deviceId: 'me-there' });
      expect(orchestrator.linkInfos()).toMatchObject([{ sessionId: 'plain', peerSessionId: 'remote:c1:w1', peerComputerId: 'c1', peerDeviceId: 'dev1', direction: 'both' }]);
      expect(orchestrator.linkedFromAfar('plain', 'w1', 'dev1')).toBe(true);
      expect(orchestrator.linkedFromAfar('plain', 'w1', 'dev2')).toBe(false);
      // Its agent names the session by its own id.
      expect((await orchestrator.messageChild('plain', { session: 'w1', text: 'pong' })).text).toContain('Sent to "Windows side"');
      orchestrator.linkChangedFromAfar('dev1', 'plain', 'w1', { paused: true });
      expect(orchestrator.linkedFromAfar('plain', 'w1', 'dev1')).toBe(false);
      orchestrator.linkChangedFromAfar('dev1', 'plain', 'w1', 'removed');
      expect(orchestrator.linkInfos()).toEqual([]);
      // A computer this one can't reach: only messages from there.
      expect(orchestrator.linkFromAfar({ sessionId: 'plain', deviceId: 'dev1', peer: { sessionId: 'w2', title: 'Elsewhere' }, inAllowed: true, createdBy: 'agent' })).toEqual({ direction: 'in' });
      expect(orchestrator.linkedFromAfar('plain', 'w2', 'dev1')).toBe(true);
      expect(await orchestrator.messageChild('plain', { session: 'w2', text: 'x' })).toMatchObject({ error: true, text: expect.stringContaining('only the other way') });
      expect(orchestrator.linkFromAfar({ sessionId: 'plain', deviceId: 'dev1', peer: { sessionId: 'w3', title: 'No' }, inAllowed: false, createdBy: 'you' })).toBeNull();
    });

    it('drops the links with a computer that was forgotten, or a device that was removed', async () => {
      const { computers, localProject } = remote({ features: LINKS });
      const { orchestrator, links } = setup({ computers, localProject, agentsOut: () => MESSAGE });
      await orchestrator.linkOn('plain', 'remote:c1:r9', 'you');
      orchestrator.linkFromAfar({ sessionId: 'there', deviceId: 'dev1', peer: { sessionId: 'w1', title: 'W' }, inAllowed: true, createdBy: 'you' });
      orchestrator.link('plain', 'other', 'Here', 'you');
      orchestrator.peerGone({ computerId: 'c1' });
      orchestrator.peerGone({ deviceId: 'dev1' });
      expect(links.all().map((l) => l.peerSessionId)).toEqual(['other']);
    });

    it('lets a session started from another computer message the session that started it there, and takes its messages back', async () => {
      const { computers, calls, localProject } = remote({ features: LINKS });
      const { orchestrator } = setup({ computers, localProject, agentsOut: () => MESSAGE, starterOf: (id) => (id === 'here' ? { agentSessionId: 'r9', title: 'Win side', device: 'mystic' } : null) });
      expect((await orchestrator.messageChild('here', { session: 'r9', text: 'Done, see the README.' })).text).toContain('Sent to "Win side"');
      expect(calls.at(-1)).toMatchObject({ method: 'session.message', params: { sessionId: 'r9', text: 'Done, see the README.' } });
      expect(await orchestrator.messageChild('here', { session: 'r8', text: 'x' })).toMatchObject({ error: true, text: expect.stringContaining('list_links') });
      // The starting side: its started row lets that session's messages in.
      await orchestrator.startChild('plain', { title: 'Windows smoke', prompt: 'Run it.', computer: 'mystic' });
      expect(orchestrator.linkedFromAfar('plain', 'remote-1', 'any-device')).toBe(true);
    });

    it('lists what a session can message: links, the sessions it started, and the one that started it', async () => {
      const { computers, localProject } = remote({ features: LINKS });
      const { orchestrator } = setup({ computers, localProject, agentsOut: () => MESSAGE, starterOf: (id) => (id === 'plain' ? { agentSessionId: 'w1', title: 'Win side', device: 'Neptune' } : null) });
      expect(orchestrator.linksText('nobody')).toContain('has no links');
      await orchestrator.linkOn('plain', 'remote:c1:r9', 'you');
      orchestrator.child('kid', 'plain', 'Kid task', true);
      const one = orchestrator.link('other', 'plain', 'Plain', 'you');
      orchestrator.pauseLink(one.id, true);
      const text = orchestrator.linksText('plain');
      expect(text).toContain('- remote:c1:r9 "Mac side" on mystic: linked: you can message each other.');
      expect(text).toContain('- kid "Kid task": you started it. You can message it and wait for it. It reports back to you.');
      expect(text).toContain('- other "A session": linked: you can message each other. Paused');
      expect(text).toContain('- w1 "Win side" on Neptune: it started you. You can message it.');
      expect(orchestrator.linksText('kid')).toContain('- plain "A session": it started you.');
    });

    it('needs no link between a session and one it started, here, there or from there (finding K)', async () => {
      const { computers, localProject } = remote({ features: LINKS });
      const { orchestrator, links } = setup({ computers, localProject, agentsOut: () => MESSAGE, starterOf: (id) => (id === 'here' ? { agentSessionId: 'r9', title: 'Win side', device: 'mystic' } : null) });
      await orchestrator.startChild('plain', { title: 'Windows smoke', prompt: 'Run it.', computer: 'mystic' });
      await expect(orchestrator.linkOn('plain', 'remote:c1:remote-1', 'agent')).rejects.toThrow('No link is needed');
      await expect(orchestrator.linkOn('here', 'remote:c1:r9', 'agent')).rejects.toThrow('No link is needed');
      orchestrator.child('kid', 'plain', 'Kid');
      expect(() => orchestrator.link('plain', 'kid', 'Kid', 'you')).toThrow('No link is needed');
      expect(orchestrator.startedPair('kid', 'plain')).toBe(true);
      expect(orchestrator.startedPair('here', 'r9')).toBe(true);
      // Linked from there with a session this one started: its started row stays.
      expect(orchestrator.linkFromAfar({ sessionId: 'plain', deviceId: 'dev1', peer: { sessionId: 'remote-1', title: 'W' }, inAllowed: true, createdBy: 'agent' })).toEqual({ direction: 'both' });
      expect(links.all().filter((l) => l.kind === 'link')).toEqual([]);
    });

    it('says which sessions are linked across computers, for keeping this computer awake while they work', async () => {
      const { computers, localProject } = remote({ features: LINKS });
      const { orchestrator } = setup({ computers, localProject, agentsOut: () => MESSAGE });
      orchestrator.link('plain', 'other', 'Here', 'you');
      expect(orchestrator.linkedAcross('plain')).toBe(false);
      const link = await orchestrator.linkOn('plain', 'remote:c1:r9', 'you');
      expect(orchestrator.linkedAcross('plain')).toBe(true);
      orchestrator.pauseLink(link.id, true);
      expect(orchestrator.linkedAcross('plain')).toBe(false);
      orchestrator.linkFromAfar({ sessionId: 'there', deviceId: 'dev1', peer: { sessionId: 'w1', title: 'W' }, inAllowed: true, createdBy: 'you' });
      expect(orchestrator.linkedAcross('there')).toBe(true);
    });
  });
});

describe('OrchestratorBridge', () => {
  const BASE = { command: '/app/Seshboard', args: ['orchestrator-mcp.js'], env: { ELECTRON_RUN_AS_NODE: '1' } };
  const token = (server: { env: Record<string, string> }) => server.env.SESHBOARD_ORCHESTRATOR_TOKEN!;

  it('runs a tool for the orchestrator its token belongs to, and for no other session', async () => {
    const runs: unknown[] = [];
    const bridge = new OrchestratorBridge({ run: async (sessionId, tool, args) => (runs.push({ sessionId, tool, args }), { text: 'ok' }), tool: async (_id, tool) => ({ text: `tool ${tool}` }), isOrchestrator: (id) => id === 'orc', log: () => {} });
    cleanups.push(() => bridge.close());
    const server = await bridge.serverFor(BASE, () => 'orc');
    expect(server.env).toMatchObject({ ELECTRON_RUN_AS_NODE: '1', SESHBOARD_ORCHESTRATOR_SOCKET: expect.any(String) });
    await expect(bridge.handle({ id: 1, token: token(server), tool: 'list_sessions', args: {} })).resolves.toEqual({ text: 'ok' });
    expect(runs).toEqual([{ sessionId: 'orc', tool: 'list_sessions', args: {} }]);
    const other = await bridge.serverFor(BASE, () => 'plain-session');
    await expect(bridge.handle({ id: 2, token: token(other), tool: 'start_session', args: {} })).resolves.toMatchObject({ error: true, text: expect.stringContaining('not an orchestrator') });
    await expect(bridge.handle({ id: 3, token: 'made-up', tool: 'list_sessions', args: {} })).resolves.toMatchObject({ error: true });
    await expect(bridge.handle({ id: 4, token: token(server), tool: 'delete_everything', args: {} })).resolves.toMatchObject({ error: true });
    expect(runs).toHaveLength(1);
  });

  it('gives any other session the seshboard tools, and an orchestrator its own and run_pipeline', async () => {
    const children: unknown[] = [];
    const bridge = new OrchestratorBridge({
      run: async () => ({ text: 'orchestrator' }),
      tool: async (sessionId, tool, args) => (tool === 'start_session' ? (children.push({ sessionId, args }), { text: 'asked' }) : { text: `${tool} for ${sessionId}` }),
      isOrchestrator: () => false,
      log: () => {},
    });
    cleanups.push(() => bridge.close());
    const server = await bridge.serverFor(BASE, () => 'plain', 'session');
    expect(server.env.SESHBOARD_ORCHESTRATOR_ROLE).toBe('session');
    await expect(bridge.handle({ id: 1, token: token(server), tool: 'start_session', args: { title: 'A', prompt: 'a' } })).resolves.toEqual({ text: 'asked' });
    expect(children).toEqual([{ sessionId: 'plain', args: { title: 'A', prompt: 'a' } }]);
    await expect(bridge.handle({ id: 2, token: token(server), tool: 'list_sessions', args: {} })).resolves.toMatchObject({ error: true });
    await expect(bridge.handle({ id: 3, token: token(server), tool: 'list_computers', args: {} })).resolves.toEqual({ text: 'list_computers for plain' });
    await expect(bridge.handle({ id: 4, token: token(server), tool: 'save_pipeline', args: {} })).resolves.toEqual({ text: 'save_pipeline for plain' });
    expect(children).toHaveLength(1);
    // A project that gives its sessions only the start tools: the automation is refused, and its server says so.
    const few = await bridge.serverFor(BASE, () => 'plain', 'session', 'sessions');
    expect(few.env.SESHBOARD_SESSION_TOOLS).toBe('sessions');
    await expect(bridge.handle({ id: 5, token: token(few), tool: 'save_pipeline', args: {} })).resolves.toMatchObject({ error: true });
    await expect(bridge.handle({ id: 6, token: token(few), tool: 'usage', args: {} })).resolves.toEqual({ text: 'usage for plain' });
    // An orchestrator's token can't list computers, but runs a pipeline as a task.
    const orchestratorServer = await bridge.serverFor(BASE, () => 'orc');
    await expect(bridge.handle({ id: 7, token: token(orchestratorServer), tool: 'list_computers', args: {} })).resolves.toMatchObject({ error: true });
    expect((await bridge.serverFor(BASE, () => 'orc')).env.SESHBOARD_ORCHESTRATOR_ROLE).toBeUndefined();
  });
});
