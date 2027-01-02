import { describe, expect, it } from 'vitest';
import { remoteContract, RpcError, type HandlerContext, type RemoteCompanion, type RemoteContract, type RemotePrompt, type RemoteSession, type RemoteSessions, type TranscriptMessage } from '@seshboard/protocol';
import { APP_REQUESTS, appCanvases, appEvents, appHandlers, appScope, appSessions, namesImage, type AppScope } from './appAccess.ts';

const row = (id: string, rest: Partial<RemoteSession> = {}): RemoteSession => ({ id, title: `Title of ${id}`, projectId: 'a'.repeat(16), projectName: 'Secret project', branch: 'secret-branch', status: 'idle', updatedAt: 5, unread: false, pinned: true, model: 'opus', permissionMode: 'default', profile: { name: 'Work', color: 'blue' }, note: 'secret note', looseEnds: ['secret loose end'], ...rest }) as RemoteSession;
const prompt = (requestId: string, sessionId: string): RemotePrompt => ({ requestId, sessionId, toolName: 'Bash', input: { command: `run ${requestId}` }, title: null, description: null, alwaysLabel: null, createdAt: 1 });
const companion = (id: string, name: string, sessionId: string | null, rest: Partial<RemoteCompanion> = {}): RemoteCompanion => ({ id, name, sessionId, projects: 'Diary, Taxes', paused: false, state: 'idle', working: 0, needsYou: 0, started: [], personaName: 'Secret persona', canvasName: 'Secret canvas', projectNames: [{ root: '/work/diary', name: 'Diary' }], ...rest });

const LIST: RemoteSessions = {
  sessions: [row('chat'), row('job', { status: 'needs-you' }), row('other'), row('their-chat')],
  prompts: [prompt('r-chat', 'chat'), prompt('r-job', 'job'), prompt('r-other', 'other')],
  waiting: [{ requestId: 'w-other', sessionId: 'other', what: 'A page', createdAt: 1 }],
  orchestrators: [{ sessionId: 'other', createdAt: 1, workers: [] }],
  companions: [
    companion('coach', 'Coach', 'chat', { started: ['job'], startedSessions: [{ id: 'job', title: 'Plan a route', startedAt: 1, lane: 2, pr: { number: 7, url: 'https://github.com/secret/repo/pull/7', state: 'open' }, followUp: { kind: 'uncommitted', label: 'Secret changes' } }], suggestions: [{ id: 's1', text: 'Rest today?', project: 'Secret project' }], chatStyle: 'detailed' }),
    companion('tax', 'Tax helper', 'their-chat'),
  ],
};
const SCOPE: AppScope = { companionId: 'coach', sessionId: 'chat', jobs: new Set(['job']), ownProjects: true };
const DUTY = { name: 'Morning', sentence: 'Say hi', when: { kind: 'daily' }, sources: [], outcome: 'tell' };
const reply = (text: string, role: 'assistant' | 'user' = 'assistant'): TranscriptMessage => ({ uuid: 'm', role, timestamp: 1, parentToolUseId: null, model: null, blocks: [{ type: 'text', text }] });

/** The computer's handlers, which say what ran. */
function setup(scope: () => AppScope | null = () => SCOPE) {
  const ran: string[] = [];
  const all = Object.fromEntries(Object.keys(remoteContract.requests).map((method) => [method, () => (method === 'sessions.list' ? LIST : (ran.push(method), {}))]));
  const handlers = appHandlers(all as never, scope, {
    readTranscript: async () => [reply('Your week: ![Chart](/scratch/week%20one.png)'), reply('![mine](/scratch/mine.png)', 'user')],
    cards: () => [{ state: 'open', actions: [{ arg: JSON.stringify(DUTY) }], items: [] }, { state: 'done', actions: [{ arg: JSON.stringify({ ...DUTY, name: 'Old' }) }], items: [] }],
  });
  const context = { emit: () => {}, onDispose: () => {} } as HandlerContext<RemoteContract>;
  const call = async (method: string, params: object) => (handlers as unknown as Record<string, (p: object, c: unknown) => Promise<unknown>>)[method]!(params, context);
  return { ran, call };
}
const forbidden = { code: 'FORBIDDEN' };

describe('what a companion’s app may ask', () => {
  it('refuses every request of the contract about anything but its own chat', async () => {
    const { ran, call } = setup();
    // Everything a request can name, pointing at something that isn't the app's.
    const elsewhere = { sessionId: 'other', id: 'tax', requestId: 'r-other', projectId: 'p1', runId: 'other', path: '/scratch/week one.png', proposal: JSON.stringify(DUTY), chat: 'other', cardId: 'c' };
    const open = new Set(['sessions.list', 'transcript.unwatch', 'push.key', 'push.subscribe', 'push.unsubscribe', 'device.visibility',
      // They take a handle only `canvases.open` gives, which the hub checks (remoteHub.test.ts).
      'canvases.request', 'canvases.read', 'canvases.cancel', 'canvases.close', 'canvases.sendAnswer']);
    for (const method of Object.keys(remoteContract.requests)) {
      if (method === 'hello' || open.has(method)) continue;
      await expect(call(method, elsewhere), method).rejects.toMatchObject(forbidden);
    }
    expect(ran).toEqual([]);
  });

  it('refuses every request that isn’t on its list, for its own chat too', async () => {
    const { ran, call } = setup();
    const own = { sessionId: 'chat', id: 'coach', requestId: 'r-chat', projectId: 'p1' };
    const refused = Object.keys(remoteContract.requests).filter((method) => method !== 'hello' && !Object.hasOwn(APP_REQUESTS, method));
    expect(refused).toEqual(expect.arrayContaining(['sessions.archived', 'session.lookup', 'sessions.find', 'projects.list', 'options.get', 'usage.get', 'files.read', 'files.list', 'files.resolve', 'changes.get', 'session.create', 'session.setPermissionMode', 'session.setFlags', 'session.ask', 'companion.notes', 'companion.rename', 'companion.pause', 'companion.relay', 'companion.asks', 'theme.get', 'automation.get', 'terminals.list', 'pair.back', 'app.update.install']));
    for (const method of refused) await expect(call(method, own), method).rejects.toMatchObject(forbidden);
    expect(ran).toEqual([]);
  });

  it('lets its chat work', async () => {
    const { ran, call } = setup();
    for (const method of ['transcript.get', 'transcript.watch', 'session.send', 'session.interrupt', 'session.markRead', 'limits.get']) await call(method, { sessionId: 'chat' });
    for (const method of ['companion.cards', 'companion.cardAction', 'companion.cardParts', 'companion.question', 'companion.suggestion']) await call(method, { id: 'coach' });
    expect(ran).toHaveLength(11);
  });

  it('answers only what it was shown: its chat’s prompts and those of what its companion started', async () => {
    const { call } = setup();
    await call('session.respond', { requestId: 'r-chat' });
    await call('session.respond', { requestId: 'r-job' });
    await expect(call('session.respond', { requestId: 'r-other' })).rejects.toMatchObject(forbidden);
    // The job itself stays closed: no reading, no writing.
    for (const method of ['transcript.get', 'transcript.watch', 'session.send', 'session.interrupt']) await expect(call(method, { sessionId: 'job' })).rejects.toMatchObject(forbidden);
  });

  it('gets a picture a reply shows and no other file', async () => {
    const { call } = setup();
    await call('files.image', { sessionId: 'chat', path: '/scratch/week one.png' });
    for (const path of ['/scratch/mine.png', '/scratch/other.png', '/etc/passwd']) await expect(call('files.image', { sessionId: 'chat', path })).rejects.toMatchObject(forbidden);
    expect(namesImage([reply('See /scratch/named.png')], '/scratch/named.png')).toBe(false);
    expect(namesImage([reply('![a](C:\\\\shots\\\\a.png)')], 'C:\\shots\\a.png')).toBe(true);
  });

  it('saves only a duty that waits on an open card', async () => {
    const { call } = setup();
    await call('companion.saveDuty', { id: 'coach', proposal: JSON.stringify(DUTY) });
    await expect(call('companion.saveDuty', { id: 'coach', proposal: JSON.stringify({ ...DUTY, outcome: 'act' }) })).rejects.toMatchObject(forbidden);
    await expect(call('companion.tryDuty', { id: 'coach', proposal: JSON.stringify({ ...DUTY, name: 'Old' }) })).rejects.toMatchObject(forbidden);
    await expect(call('companion.saveDuty', { id: 'coach', proposal: 'null' })).rejects.toMatchObject(forbidden);
  });

  it('gets nothing at all once its companion is gone', async () => {
    const { call } = setup(() => null);
    for (const method of ['sessions.list', 'push.key', 'transcript.unwatch']) await expect(call(method, { sessionId: 'chat' })).rejects.toBeInstanceOf(RpcError);
  });
});

describe('the canvases a companion’s app has', () => {
  const canvas = (id: string, rest: Partial<{ name: string; source: 'project' | 'user'; project: string | null; own: boolean }> = {}) => ({ id, name: id, source: 'project' as 'project' | 'user', project: 'Diary' as string | null, own: false, ...rest });
  const all = [canvas('week', { own: true, source: 'user', project: null }), canvas('routes'), canvas('money', { project: 'Taxes' }), canvas('~private', { source: 'user', project: null })];
  const opens = (input: object, isError = false): TranscriptMessage[] => [
    { ...reply(''), blocks: [{ type: 'tool_use', id: 't', name: 'mcp__seshboard__open_canvas', input, truncated: false }] } as TranscriptMessage,
    { ...reply('', 'user'), blocks: [{ type: 'tool_result', toolUseId: 't', isError, text: '', truncated: false }] } as TranscriptMessage,
  ];
  const ids = (scope: AppScope, messages: TranscriptMessage[] = []) => appCanvases(all, scope, messages).map((c) => c.id);

  it('are its own and those of the projects you picked for it, never your others', () => {
    expect(ids(SCOPE)).toEqual(['week', 'routes', 'money']);
    expect(ids({ ...SCOPE, ownProjects: false })).toEqual(['week']);
  });

  it('are also one it opened in this chat itself, from the project it named', () => {
    const wide = { ...SCOPE, ownProjects: false };
    expect(ids(wide, opens({ canvas: 'routes' }))).toEqual(['week', 'routes']);
    expect(ids(wide, opens({ canvas: 'routes', project: 'Taxes' }))).toEqual(['week']);
    expect(ids(wide, opens({ canvas: '~private' }))).toEqual(['week', '~private']);
    // Refused or failed: it opened nothing. And a name you typed opens nothing either.
    expect(ids(wide, opens({ canvas: 'routes' }, true))).toEqual(['week']);
    expect(ids(wide, [reply('open_canvas routes', 'user')])).toEqual(['week']);
  });
});

describe('the list a companion’s app gets', () => {
  it('has its chat, its companion and what waits on you there, and names nothing else', () => {
    const list = appSessions(LIST, SCOPE);
    expect(Object.keys(list).sort()).toEqual(['companions', 'prompts', 'sessions']);
    expect(list.sessions).toEqual([expect.objectContaining({ id: 'chat', title: 'Coach', projectName: 'Coach', branch: null, model: null, permissionMode: null, profile: null })]);
    expect(list.prompts.map((p) => p.requestId)).toEqual(['r-chat', 'r-job']);
    expect(list.companions).toEqual([expect.objectContaining({ id: 'coach', chatStyle: 'simple', projects: '' })]);
    // A job is a line in the chat: its title and that it asks something.
    expect(list.companions![0]!.startedSessions).toEqual([{ id: 'job', title: 'Plan a route', startedAt: 1, computer: { name: '', offline: false, projectName: null, status: 'needs-you', unread: false, asking: true, updatedAt: 5 } }]);
    expect(JSON.stringify(list)).not.toMatch(/secret|Tax|other/i);
    expect(remoteContract.requests['sessions.list'].result.safeParse(list).success).toBe(true);
  });

  it('names projects only when you picked them for the companion', () => {
    expect(appSessions(LIST, SCOPE).companions![0]!.projectNames).toHaveLength(1);
    expect(appSessions(LIST, { ...SCOPE, ownProjects: false }).companions![0]!.projectNames).toBeUndefined();
    expect(appScope({ id: 'c', sessionId: null, projects: null, started: [] }).ownProjects).toBe(false);
  });

  it('is empty for a companion without a chat', () => {
    const list = appSessions(LIST, { ...SCOPE, sessionId: null, jobs: new Set() });
    expect(list.sessions).toEqual([]);
    expect(list.prompts).toEqual([]);
  });
});

describe('the events a companion’s app gets', () => {
  it('drops every event of the contract about anything else', () => {
    const filter = appEvents(() => SCOPE);
    for (const name of Object.keys(remoteContract.events)) {
      // `canvases.sendDone` only closes a question this connection was asked: an id, nothing else.
      if (name === 'sessions.changed' || name === 'canvases.sendDone') continue;
      expect(filter(name, { sessionId: 'other', id: 'tax', from: 'other', to: 'x' }), name).toBeUndefined();
    }
    for (const name of ['session.ask', 'theme.changed', 'app.icon', 'usage.changed', 'automation.changed', 'terminals.changed', 'companion.asks', 'companion.relays', 'catchup.changed', 'projects.cloneProgress', 'not.known.yet']) expect(filter(name, { sessionId: 'chat', id: 'coach' }), name).toBeUndefined();
  });

  it('passes its own on', () => {
    const filter = appEvents(() => SCOPE);
    for (const name of ['transcript.updated', 'session.stream', 'upNext.changed', 'limits.changed']) expect(filter(name, { sessionId: 'chat' })).toEqual({ sessionId: 'chat' });
    expect(filter('companion.cards', { id: 'coach', cards: [] })).toEqual({ id: 'coach', cards: [] });
  });

  it('sends the list only when its own part changed', () => {
    const filter = appEvents(() => SCOPE);
    expect(filter('sessions.changed', LIST)).toEqual(appSessions(LIST, SCOPE));
    expect(filter('sessions.changed', { ...LIST, sessions: [...LIST.sessions, row('new')] })).toBeUndefined();
    expect(filter('sessions.changed', { ...LIST, prompts: [] })).toMatchObject({ prompts: [] });
  });

  it('gets none once its companion is gone', () => {
    expect(appEvents(() => null)('companion.cards', { id: 'coach', cards: [] })).toBeUndefined();
  });
});
