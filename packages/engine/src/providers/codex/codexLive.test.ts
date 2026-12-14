import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { RawSessionMessage } from '../../claude/transcript.ts';
import { codexMessages } from './codexEvents.ts';
import { CODEX_WAIT_MCP, CODEX_WAIT_SAFETY, CodexLive, codexCardId, type CodexLiveEvents } from './codexLive.ts';
import type { ServerNotification, Turn } from './protocol.ts';

/** A made-up turn as `codex app-server` streams it (codex-cli 0.167 shapes), and the same turn read back with `thread/turns/list`. */
const LIVE = JSON.parse(readFileSync(new URL('./fixtures/liveTurn.json', import.meta.url), 'utf8')) as { threadId: string; notifications: ServerNotification[]; readBack: Turn };
const TURN = LIVE.readBack.id;

function record(threadId = LIVE.threadId, requestId?: (codexId: string | number) => string) {
  const now = () => Date.parse('2026-05-12T16:00:00.000Z');
  const seen = {
    messages: [] as RawSessionMessage[],
    kept: [] as RawSessionMessage[],
    stream: [] as Array<{ kind: string; text: string }>,
    states: [] as Array<[string, string | undefined]>,
    usage: [] as unknown[],
    models: [] as string[],
    done: [] as string[],
    limits: [] as string[],
    steps: [] as unknown[],
    retries: [] as unknown[],
    compacting: [] as boolean[],
    outputs: [] as unknown[],
    waits: [] as Array<string | null>,
  };
  const events: CodexLiveEvents = {
    stream: (delta) => seen.stream.push(delta),
    messages: (messages, options) => (options?.keep ? seen.kept : seen.messages).push(...messages),
    state: (state, error) => seen.states.push([state, error]),
    usage: (usage) => seen.usage.push(usage),
    model: (model) => seen.models.push(model),
    permissionDone: (requestId) => seen.done.push(requestId),
    // The number of states reported when it came: a limit is said before the turn's failure.
    limit: (stop) => seen.limits.push(`${seen.states.length}:${stop.message}${stop.resumes === false ? `:${stop.kind}:no resume` : ''}`),
    step: (step) => seen.steps.push(step),
    apiRetry: (retry) => seen.retries.push(retry),
    compacting: (on) => seen.compacting.push(on),
    toolOutput: (toolUseId, update) => seen.outputs.push([toolUseId, update]),
    waiting: (text) => seen.waits.push(text),
  };
  return { live: new CodexLive(threadId, events, { now, ...(requestId ? { requestId } : {}) }), seen };
}

describe('CodexLive', () => {
  it('streams a turn into the same messages the thread reads back', () => {
    const { live, seen } = record();
    for (const notification of LIVE.notifications) live.handle(notification);
    expect(seen.messages).toEqual(codexMessages([LIVE.readBack]));
    // The tool the stopped turn left running ends as the reader ends it.
    expect(seen.messages.at(-2)).toMatchObject({ uuid: `${TURN}~call_test~result`, message: { content: [{ tool_use_id: `${TURN}~call_test`, is_error: true, content: 'Interrupted' }] } });
    expect(seen.messages.at(-1)).toMatchObject({ uuid: `${TURN}~end` });
  });

  it('reports your prompt as soon as its item starts', () => {
    const { live, seen } = record();
    live.handle(LIVE.notifications[0]!);
    live.handle(LIVE.notifications[1]!);
    expect(seen.messages.map((m) => m.uuid)).toEqual([`${TURN}~item-1`]);
    live.handle(LIVE.notifications[2]!);
    expect(seen.messages).toHaveLength(1);
  });

  it('streams replies and thinking, and a tool\'s name only until its card comes', () => {
    const { live, seen } = record();
    for (const notification of LIVE.notifications) live.handle(notification);
    expect(seen.stream).toEqual([
      { kind: 'thinking', text: '**Checking the routes**' },
      { kind: 'thinking', text: '\n\n' },
      // Raw reasoning is left out once its summary streams.
      { kind: 'thinking', text: 'Then the tests' },
      { kind: 'clear', text: '' },
      // The commands' cards come when they start; the file change has no changes yet, so its name shows until it ends.
      { kind: 'tool', text: 'Edit' },
      { kind: 'clear', text: '' },
      { kind: 'text', text: 'Added ' },
      { kind: 'text', text: 'GET /health.' },
      { kind: 'clear', text: '' },
    ]);
  });

  it('reports the turn, the context, the model and answered requests, and ignores other threads', () => {
    const { live, seen } = record();
    for (const notification of LIVE.notifications) live.handle(notification);
    expect(seen.states).toEqual([
      ['running', undefined],
      ['idle', undefined],
    ]);
    expect(seen.usage).toEqual([{ contextTokens: 31000, contextMax: 258400 }]);
    expect(seen.models).toEqual(['gpt-5.5-mini']);
    expect(seen.done).toEqual(['7']);
    expect(seen.messages.some((m) => m.uuid.includes('elsewhere'))).toBe(false);
    expect(live.item('elsewhere')).toBeNull();
  });

  it('keeps the latest of each item for the permission card', () => {
    const { live } = record();
    const upTo = LIVE.notifications.findIndex((n) => n.method === 'item/fileChange/patchUpdated');
    for (const notification of LIVE.notifications.slice(0, upTo)) live.handle(notification);
    expect(live.item('call_patch')).toMatchObject({ type: 'fileChange', changes: [] });
    live.handle(LIVE.notifications[upTo]!);
    expect(live.item('call_patch')).toMatchObject({ type: 'fileChange', changes: [{ path: '/repo/src/routes.ts' }] });
    live.handle(LIVE.notifications[upTo + 1]!);
    expect(live.item('call_patch')).toBeNull();
  });

  it('fails a turn with its error, else with the last one Codex gave up on', () => {
    const { live, seen } = record();
    const t = (status: string, error: unknown) => ({ id: 't1', items: [], itemsView: 'notLoaded', status, error, startedAt: 1, completedAt: 2, durationMs: 1000 });
    live.handle({ method: 'turn/started', params: { threadId: LIVE.threadId, turn: t('inProgress', null) } });
    live.handle({ method: 'error', params: { threadId: LIVE.threadId, turnId: 't1', willRetry: true, error: { message: 'Reconnecting' } } });
    live.handle({ method: 'error', params: { threadId: LIVE.threadId, turnId: 't1', willRetry: false, error: { message: 'Usage limit reached' } } });
    live.handle({ method: 'turn/completed', params: { threadId: LIVE.threadId, turn: t('failed', null) } });
    expect(seen.states.at(-1)).toEqual(['error', 'Usage limit reached']);
    live.handle({ method: 'turn/completed', params: { threadId: LIVE.threadId, turn: t('failed', { message: 'Bad request' }) } });
    expect(seen.states.at(-1)).toEqual(['error', 'Bad request']);
    expect(seen.messages.at(-1)).toMatchObject({ type: 'system', message: { content: [{ text: 'Codex stopped with an error: Bad request' }] } });
  });

  it('says a usage limit stopped the turn, before the failure, from its error info on the turn or on the last error', () => {
    const { live, seen } = record();
    const limits = seen.limits;
    const t = (status: string, error: unknown) => ({ id: 't1', items: [], itemsView: 'notLoaded', status, error, startedAt: 1, completedAt: 2, durationMs: 1000 });
    live.handle({ method: 'turn/started', params: { threadId: LIVE.threadId, turn: t('inProgress', null) } });
    live.handle({ method: 'turn/completed', params: { threadId: LIVE.threadId, turn: t('failed', { message: 'You hit your usage limit', codexErrorInfo: 'usageLimitExceeded' }) } });
    // Said first: one state (the turn's start) had been reported when it came.
    expect(limits).toEqual(['1:You hit your usage limit']);
    expect(seen.states.at(-1)).toEqual(['error', 'You hit your usage limit']);
    // The info on the error Codex gave up on counts when the turn's own error has none.
    live.handle({ method: 'turn/started', params: { threadId: LIVE.threadId, turn: t('inProgress', null) } });
    live.handle({ method: 'error', params: { threadId: LIVE.threadId, turnId: 't1', willRetry: false, error: { message: 'Limit', codexErrorInfo: 'usageLimitExceeded' } } });
    live.handle({ method: 'turn/completed', params: { threadId: LIVE.threadId, turn: t('failed', null) } });
    expect(limits).toHaveLength(2);
    // Another failure, or a rate limit that passes, is no usage limit.
    for (const info of ['rateLimitExceeded', 'unauthorized', null]) {
      live.handle({ method: 'turn/started', params: { threadId: LIVE.threadId, turn: t('inProgress', null) } });
      live.handle({ method: 'turn/completed', params: { threadId: LIVE.threadId, turn: t('failed', { message: 'No', codexErrorInfo: info }) } });
    }
    expect(limits).toHaveLength(2);
  });

  it('says a spend limit (an API key, a project or an organization) stopped the turn as a limit that resumes nothing', () => {
    const { live, seen } = record();
    const t = (status: string, error: unknown) => ({ id: 't1', items: [], itemsView: 'notLoaded', status, error, startedAt: 1, completedAt: 2, durationMs: 1000 });
    for (const info of ['apiKeySpendLimitExceeded', 'projectSpendLimitExceeded', 'organizationSpendLimitExceeded']) {
      live.handle({ method: 'turn/started', params: { threadId: LIVE.threadId, turn: t('inProgress', null) } });
      live.handle({ method: 'turn/completed', params: { threadId: LIVE.threadId, turn: t('failed', { message: 'Over budget', codexErrorInfo: info }) } });
    }
    expect(seen.limits).toEqual(['1:Over budget:spend_limit:no resume', '3:Over budget:spend_limit:no resume', '5:Over budget:spend_limit:no resume']);
  });

  it('keeps plan steps as a to-do list and warnings as notes, which Codex does not', () => {
    const { live, seen } = record();
    live.handle({ method: 'turn/plan/updated', params: { threadId: LIVE.threadId, turnId: 't1', explanation: null, plan: [{ step: 'Add the route', status: 'completed' }, { step: 'Run the tests', status: 'inProgress' }, { step: 'Ship', status: 'pending' }] } });
    live.handle({ method: 'warning', params: { threadId: LIVE.threadId, message: 'Model metadata not found' } });
    live.handle({ method: 'warning', params: { threadId: null, message: 'For every thread' } });
    expect(seen.messages).toEqual([]);
    expect(seen.kept.map((m) => [m.type, m.timestamp])).toEqual([
      ['assistant', '2026-05-12T16:00:00.000Z'],
      ['user', '2026-05-12T16:00:00.000Z'],
      ['system', '2026-05-12T16:00:00.000Z'],
    ]);
    expect(seen.kept[0]!.message).toMatchObject({
      content: [
        {
          type: 'tool_use',
          name: 'TodoWrite',
          input: {
            todos: [
              { content: 'Add the route', status: 'completed' },
              { content: 'Run the tests', status: 'in_progress' },
              { content: 'Ship', status: 'pending' },
            ],
          },
        },
      ],
    });
    expect(new Set(seen.kept.map((m) => m.uuid)).size).toBe(3);
  });

  describe('cards when tools start', () => {
    const th = LIVE.threadId;
    const turn = { id: 'ov', items: [], itemsView: 'notLoaded', status: 'inProgress', error: null, startedAt: 1778600100, completedAt: null, durationMs: null };
    const cmd = (id: string, status: string, at: number, end = at + 500) => ({ type: 'commandExecution', id, command: `/bin/zsh -lc 'sleep ${id}'`, cwd: '/repo', status, commandActions: [], aggregatedOutput: status === 'completed' ? id : null, exitCode: status === 'completed' ? 0 : null, durationMs: null, startedAtMs: at, completedAtMs: status === 'completed' ? end : null });
    const prompt = { type: 'userMessage', id: 'u1', clientId: null, content: [{ type: 'text', text: 'Run both', text_elements: [] }], startedAtMs: null, completedAtMs: 1778600100500 };
    const steer = { type: 'userMessage', id: 'u2', clientId: null, content: [{ type: 'text', text: 'Also add a test', text_elements: [] }], startedAtMs: null, completedAtMs: 1778600103000 };
    const reply = (id: string, at: number) => ({ type: 'agentMessage', id, text: `Reply ${id}`, phase: null, memoryCitation: null, startedAtMs: at, completedAtMs: at + 100 });
    const n = (method: string, params: object) => ({ method, params: { threadId: th, turnId: 'ov', ...params } });
    const started = (item: { startedAtMs: number | null; completedAtMs: number | null }) => n('item/started', { item: { ...item, status: 'inProgress', completedAtMs: null, ...('aggregatedOutput' in item ? { aggregatedOutput: null, exitCode: null } : {}) }, startedAtMs: item.startedAtMs ?? item.completedAtMs });
    const completed = (item: { completedAtMs: number | null }) => n('item/completed', { item, completedAtMs: item.completedAtMs });
    /** Only a tool's result. */
    const isResult = (m: RawSessionMessage) => m.type === 'user' && ((m.message as { content: Array<{ type: string }> }).content ?? []).every((b) => b.type === 'tool_result');
    /** The live messages and the thread read back: the same messages, every card in the same place; a result may come later live, and the transcript puts it on its card by id. */
    const sameAsRead = (messages: RawSessionMessage[], items: object[], end: object) => {
      const read = codexMessages([{ ...turn, ...end, itemsView: 'full', items } as unknown as Turn]);
      expect(messages.filter((m) => !isResult(m))).toEqual(read.filter((m) => !isResult(m)));
      const at = new Map(read.map((m, i) => [m.uuid, i]));
      expect([...messages].sort((a, b) => at.get(a.uuid)! - at.get(b.uuid)!)).toEqual(read);
    };

    it('shows a long command\'s card at once, and what comes after it while it runs', () => {
      const { live, seen } = record();
      const long = cmd('long', 'completed', 1778600101000, 1778600109000);
      const after = cmd('quick', 'completed', 1778600102000);
      for (const notification of [n('turn/started', { turn }), started(prompt), completed(prompt), started(long)]) live.handle(notification);
      expect(seen.messages.map((m) => m.uuid)).toEqual(['ov~u1', 'ov~long']);
      expect(seen.messages[1]!.message).toMatchObject({ content: [{ type: 'tool_use', id: 'ov~long', name: 'Bash', input: { command: 'sleep long' } }] });
      for (const notification of [started(reply('r1', 1778600101500)), completed(reply('r1', 1778600101500)), started(after), completed(after)]) live.handle(notification);
      expect(seen.messages.map((m) => m.uuid)).toEqual(['ov~u1', 'ov~long', 'ov~r1', 'ov~quick', 'ov~quick~result']);
      live.handle(completed(long));
      live.handle({ method: 'turn/completed', params: { threadId: th, turn: { ...turn, status: 'completed', completedAt: 1778600110 } } });
      sameAsRead(seen.messages, [prompt, long, reply('r1', 1778600101500), after], { status: 'completed', completedAt: 1778600110 });
      // No tool name streams for a tool whose card is there.
      expect(seen.stream.filter((d) => d.kind === 'tool')).toEqual([]);
    });

    it('shows two commands side by side, and a message you steer in while they run', () => {
      const { live, seen } = record();
      const a = cmd('a', 'completed', 1778600101000, 1778600104000);
      const b = cmd('b', 'completed', 1778600102000);
      for (const notification of [n('turn/started', { turn }), started(prompt), completed(prompt), started(a), started(b), started(steer), completed(steer), completed(b)]) live.handle(notification);
      expect(seen.messages.map((m) => m.uuid)).toEqual(['ov~u1', 'ov~a', 'ov~b', 'ov~u2', 'ov~b~result']);
      live.handle(completed(a));
      live.handle({ method: 'turn/completed', params: { threadId: th, turn: { ...turn, status: 'completed', completedAt: 1778600104 } } });
      expect(seen.messages.map((m) => m.uuid)).toEqual(['ov~u1', 'ov~a', 'ov~b', 'ov~u2', 'ov~b~result', 'ov~a~result']);
      sameAsRead(seen.messages, [prompt, a, b, steer], { status: 'completed', completedAt: 1778600104 });
    });

    it('ends a tool still running when you stop the turn as the reader does', () => {
      const { live, seen } = record();
      const running = cmd('long', 'inProgress', 1778600101000);
      for (const notification of [n('turn/started', { turn }), started(prompt), completed(prompt), started(running)]) live.handle(notification);
      const end = { status: 'interrupted', completedAt: 1778600105 };
      live.handle({ method: 'turn/completed', params: { threadId: th, turn: { ...turn, ...end } } });
      expect(seen.messages.map((m) => m.uuid)).toEqual(['ov~u1', 'ov~long', 'ov~long~result', 'ov~end']);
      expect(seen.messages[2]).toMatchObject({ message: { content: [{ tool_use_id: 'ov~long', is_error: true, content: 'Interrupted' }] } });
      expect(seen.messages).toEqual(codexMessages([{ ...turn, ...end, itemsView: 'full', items: [prompt, running] } as unknown as Turn]));
    });

    it('sends a card whose input comes at the end (a web search, a patch that streams, an MCP App) when it ends, with its name streaming meanwhile', () => {
      const { live, seen } = record();
      const search = { type: 'webSearch', id: 'ws', query: 'codex app-server', action: { type: 'search', query: 'codex app-server' }, startedAtMs: 1778600101000, completedAtMs: 1778600102000 };
      const patch = { type: 'fileChange', id: 'fc', status: 'completed', changes: [{ path: '/repo/a.txt', kind: { type: 'add' }, diff: 'hi\n' }], startedAtMs: 1778600103000, completedAtMs: 1778600104000 };
      const app = { type: 'mcpToolCall', id: 'mcp', server: 'charts', tool: 'draw', status: 'completed', arguments: { data: [1] }, result: { content: [{ type: 'text', text: 'drawn' }] }, error: null, mcpAppResourceUri: 'ui://charts/draw', startedAtMs: 1778600105000, completedAtMs: 1778600106000 };
      live.handle(n('turn/started', { turn }));
      live.handle(n('item/started', { item: { ...search, query: '', action: { type: 'other' }, completedAtMs: null }, startedAtMs: search.startedAtMs }));
      live.handle(n('item/started', { item: { ...patch, status: 'inProgress', changes: [], completedAtMs: null }, startedAtMs: patch.startedAtMs }));
      live.handle(n('item/started', { item: { ...app, status: 'inProgress', result: null, completedAtMs: null }, startedAtMs: app.startedAtMs }));
      expect(seen.messages).toEqual([]);
      expect(seen.stream).toEqual([
        { kind: 'tool', text: 'WebSearch' },
        { kind: 'tool', text: 'Edit' },
        { kind: 'tool', text: 'mcp__charts__draw' },
      ]);
      for (const item of [search, patch, app]) live.handle(completed(item));
      live.handle({ method: 'turn/completed', params: { threadId: th, turn: { ...turn, status: 'completed', completedAt: 1778600107 } } });
      expect(seen.messages).toEqual(codexMessages([{ ...turn, status: 'completed', completedAt: 1778600107, itemsView: 'full', items: [search, patch, app] } as unknown as Turn]));
    });

    it('puts the prompt first when its item comes after a tool\'s card and a finished thought', () => {
      const { live, seen } = record();
      const rs = { type: 'reasoning', id: 'rs', summary: ['Looking'], content: [], startedAtMs: 1778600100100, completedAtMs: 1778600100200 };
      const early = cmd('ls', 'completed', 1778600100300);
      const late = { ...prompt, completedAtMs: 1778600100400 };
      for (const notification of [n('turn/started', { turn }), started(rs), completed(rs), started(early)]) live.handle(notification);
      // Nothing goes before the prompt.
      expect(seen.messages).toEqual([]);
      live.handle(started(late));
      expect(seen.messages.map((m) => m.uuid)).toEqual(['ov~u1', 'ov~rs', 'ov~ls']);
      live.handle(completed(late));
      live.handle(completed(early));
      live.handle({ method: 'turn/completed', params: { threadId: th, turn: { ...turn, status: 'completed', completedAt: 1778600101 } } });
      expect(seen.messages).toEqual(codexMessages([{ ...turn, status: 'completed', completedAt: 1778600101, itemsView: 'full', items: [late, rs, early] } as unknown as Turn]));
    });

    it('sends a file change\'s card at its end, as the patch it grew to, even one that started with changes', () => {
      const { live, seen } = record();
      const change = (path: string) => ({ path, kind: { type: 'add' }, diff: 'hi\n' });
      const patch = { type: 'fileChange', id: 'fc', status: 'completed', changes: [change('/repo/a.txt'), change('/repo/b.txt')], startedAtMs: 1778600101000, completedAtMs: 1778600102000 };
      for (const notification of [n('turn/started', { turn }), started(prompt), completed(prompt)]) live.handle(notification);
      live.handle(n('item/started', { item: { ...patch, status: 'inProgress', changes: [change('/repo/a.txt')], completedAtMs: null }, startedAtMs: patch.startedAtMs }));
      live.handle(n('item/fileChange/patchUpdated', { itemId: 'fc', changes: patch.changes }));
      expect(seen.messages.map((m) => m.uuid)).toEqual(['ov~u1']);
      expect(seen.stream.at(-1)).toEqual({ kind: 'tool', text: 'Write' });
      live.handle(completed(patch));
      live.handle({ method: 'turn/completed', params: { threadId: th, turn: { ...turn, status: 'completed', completedAt: 1778600103 } } });
      expect(seen.messages).toEqual(codexMessages([{ ...turn, status: 'completed', completedAt: 1778600103, itemsView: 'full', items: [prompt, patch] } as unknown as Turn]));
      // One card per file, each with its result.
      expect((seen.messages[1]!.message as { content: Array<{ id: string }> }).content.map((b) => b.id)).toEqual(['ov~fc~0', 'ov~fc~1']);
    });

    it('ends every card that went without its result when Codex\'s thread breaks', () => {
      const { live, seen } = record();
      const running = cmd('long', 'inProgress', 1778600101000);
      const reasoning = { type: 'reasoning', id: 'r2', summary: ['Thinking'], content: [], startedAtMs: 1778600101500, completedAtMs: null };
      for (const notification of [n('turn/started', { turn }), started(prompt), completed(prompt), started(running), n('item/started', { item: reasoning, startedAtMs: 1778600101500 })]) live.handle(notification);
      live.handle({ method: 'thread/status/changed', params: { threadId: th, status: { type: 'systemError' } } });
      expect(seen.messages.map((m) => m.uuid)).toEqual(['ov~u1', 'ov~long', 'ov~long~result']);
      expect(seen.messages.at(-1)).toMatchObject({ message: { content: [{ tool_use_id: 'ov~long', is_error: true, content: 'Interrupted' }] } });
      expect(seen.states.at(-1)).toEqual(['error', 'Codex stopped with an error']);
      // The next turn starts clean, and a crash's abandon has nothing left to end.
      live.abandon();
      expect(seen.messages).toHaveLength(3);
    });

    it('says what runs on the "now" line: the newest tool, until none is left', () => {
      const { live, seen } = record();
      const a = cmd('a', 'completed', 1778600101000);
      const b = cmd('b', 'completed', 1778600102000);
      for (const notification of [n('turn/started', { turn }), started(a), started(b), completed(b), completed(a), started(cmd('c', 'inProgress', 1778600103000))]) live.handle(notification);
      live.handle({ method: 'turn/completed', params: { threadId: th, turn: { ...turn, status: 'interrupted', completedAt: 1778600104 } } });
      expect(seen.steps).toEqual([{ tool: 'Bash', command: 'sleep a' }, { tool: 'Bash', command: 'sleep b' }, { tool: 'Bash', command: 'sleep a' }, null, { tool: 'Bash', command: 'sleep c' }, null]);
    });
  });

  it('adds an agent\'s report to its spawn as the thread read back does', () => {
    const { live, seen } = record();
    const th = LIVE.threadId;
    const turn = { id: 'ag', items: [], itemsView: 'notLoaded', status: 'inProgress', error: null, startedAt: 1778600200, completedAt: null, durationMs: null };
    const call = (id: string, tool: string, state: object) => ({ type: 'collabAgentToolCall', id, tool, status: 'completed', senderThreadId: th, receiverThreadIds: ['sub'], prompt: tool === 'spawnAgent' ? 'Review it' : null, model: null, reasoningEffort: null, agentsStates: { sub: state }, startedAtMs: 1778600201000, completedAtMs: 1778600202000 });
    const items = [call('spawn', 'spawnAgent', { status: 'pendingInit', message: null }), call('wait', 'wait', { status: 'completed', message: 'All good.' })];
    live.handle({ method: 'turn/started', params: { threadId: th, turn } });
    for (const item of items) {
      live.handle({ method: 'item/started', params: { threadId: th, turnId: 'ag', item, startedAtMs: 1778600201000 } });
      live.handle({ method: 'item/completed', params: { threadId: th, turnId: 'ag', item, completedAtMs: 1778600202000 } });
    }
    const done = { ...turn, status: 'completed', completedAt: 1778600203 };
    live.handle({ method: 'turn/completed', params: { threadId: th, turn: done } });
    expect(seen.messages).toEqual(codexMessages([{ ...done, itemsView: 'full', items } as unknown as Turn]));
    expect(seen.messages.at(-1)).toMatchObject({ uuid: 'ag~wait~report~sub', message: { content: [{ tool_use_id: 'ag~spawn', content: 'All good.' }] } });
  });

  it('gives notes new ids in every session run, so a note after a restart is kept too', () => {
    const first = record();
    const second = record();
    const warning = { method: 'warning', params: { threadId: LIVE.threadId, message: 'Model metadata not found' } };
    first.live.handle(warning);
    second.live.handle(warning);
    expect(first.seen.kept[0]!.uuid).not.toBe(second.seen.kept[0]!.uuid);
  });

  it('streams raw reasoning again in a later turn', () => {
    const { live, seen } = record();
    const p = (method: string, params: object) => ({ method, params: { threadId: LIVE.threadId, turnId: 't', itemId: 'rs', ...params } });
    live.handle(p('item/reasoning/summaryTextDelta', { delta: 'Summary', summaryIndex: 0 }));
    live.handle({ method: 'turn/completed', params: { threadId: LIVE.threadId, turn: { id: 't', status: 'completed', items: [], error: null, startedAt: 1, completedAt: 2 } } });
    live.handle(p('item/reasoning/textDelta', { delta: 'Raw', contentIndex: 0 }));
    expect(seen.stream.at(-1)).toEqual({ kind: 'thinking', text: 'Raw' });
  });

  it('takes a card away by the id the driver gave it', () => {
    const { live, seen } = record(LIVE.threadId, (id) => codexCardId(LIVE.threadId, id));
    live.handle({ method: 'serverRequest/resolved', params: { threadId: LIVE.threadId, requestId: 0 } });
    expect(seen.done).toEqual([`${LIVE.threadId}~0`]);
  });

  it('puts a turn\'s prompt first when its item comes late', () => {
    const { live, seen } = record();
    const th = LIVE.threadId;
    const turn = { id: 'late', items: [], itemsView: 'notLoaded', status: 'inProgress', error: null, startedAt: 1778600300, completedAt: null, durationMs: null };
    const reasoning = { type: 'reasoning', id: 'rs', summary: ['Thinking'], content: [], startedAtMs: 1778600301000, completedAtMs: null };
    const prompt = { type: 'userMessage', id: 'u', clientId: null, content: [{ type: 'text', text: 'Go', text_elements: [] }], startedAtMs: null, completedAtMs: 1778600302000 };
    const n = (method: string, params: object) => ({ method, params: { threadId: th, turnId: 'late', ...params } });
    for (const notification of [n('turn/started', { turn }), n('item/started', { item: reasoning, startedAtMs: 1778600301000 }), n('item/started', { item: prompt, startedAtMs: 1778600302000 })]) live.handle(notification);
    expect(seen.messages.map((m) => m.uuid)).toEqual(['late~u']);
    live.handle(n('item/completed', { item: { ...reasoning, completedAtMs: 1778600303000 }, completedAtMs: 1778600303000 }));
    expect(seen.messages.map((m) => m.uuid)).toEqual(['late~u', 'late~rs']);
  });

  it('makes no message, tool or card id with a `:`, which the transcript cuts ids at', () => {
    const turns = JSON.parse(readFileSync(new URL('./fixtures/turns.json', import.meta.url), 'utf8')) as Turn[];
    const { live, seen } = record();
    for (const notification of LIVE.notifications) live.handle(notification);
    live.handle({ method: 'turn/plan/updated', params: { threadId: LIVE.threadId, turnId: TURN, explanation: null, plan: [{ step: 'Ship', status: 'pending' }] } });
    live.handle({ method: 'warning', params: { threadId: LIVE.threadId, message: 'Careful' } });
    // An item id with a `:` of its own, and a duplicate, are made safe too.
    const odd = { id: 't:1', status: 'interrupted', items: [{ type: 'agentMessage', id: 'a:b', text: 'x' }, { type: 'agentMessage', id: 'a:b', text: 'y' }, { type: 'fileChange', id: 'f', status: 'completed', changes: [{ path: '/a', kind: { type: 'add' }, diff: '' }, { path: '/b', kind: { type: 'add' }, diff: '' }] }] } as unknown as Turn;
    const ids = (messages: RawSessionMessage[]) =>
      messages.flatMap((m) => [
        m.uuid,
        ...(Array.isArray((m.message as { content?: unknown }).content) ? ((m.message as { content: Array<{ id?: unknown; tool_use_id?: unknown }> }).content.flatMap((b) => [b.id, b.tool_use_id]).filter((v): v is string => typeof v === 'string')) : []),
      ]);
    const all = [...ids(codexMessages([...turns, odd])), ...ids(seen.messages), ...ids(seen.kept), codexCardId(LIVE.threadId, 0), codexCardId(LIVE.threadId, 'x:y')];
    expect(all.length).toBeGreaterThan(50);
    expect(all.filter((id) => id.includes(':'))).toEqual([]);
  });

  it('shows Codex\'s retries on the retry line until the turn goes on or ends', () => {
    const { live, seen } = record();
    const th = LIVE.threadId;
    const turn = { id: 'rt', items: [], itemsView: 'notLoaded', status: 'inProgress', error: null, startedAt: 1, completedAt: null, durationMs: null };
    const at = Date.parse('2026-05-12T16:00:00.000Z');
    const retry = (message: string, codexErrorInfo: unknown) => ({ method: 'error', params: { threadId: th, turnId: 'rt', willRetry: true, error: { message, codexErrorInfo } } });
    live.handle({ method: 'turn/started', params: { threadId: th, turn } });
    live.handle(retry('Reconnecting... 2/5', { responseStreamDisconnected: { httpStatusCode: null } }));
    live.handle(retry('Reconnecting', 'serverOverloaded'));
    // A command that runs meanwhile prints: the model's call still retries.
    live.handle({ method: 'item/commandExecution/outputDelta', params: { threadId: th, turnId: 'rt', itemId: 'c', delta: 'tick' } });
    live.handle({ method: 'item/mcpToolCall/progress', params: { threadId: th, turnId: 'rt', itemId: 'm', message: 'Indexing' } });
    expect(seen.retries.at(-1)).not.toBeNull();
    live.handle({ method: 'item/agentMessage/delta', params: { threadId: th, turnId: 'rt', itemId: 'm', delta: 'Hi' } });
    live.handle(retry('Server error', { responseStreamConnectionFailed: { httpStatusCode: 502 } }));
    live.handle({ method: 'turn/completed', params: { threadId: th, turn: { ...turn, status: 'completed', completedAt: 2 } } });
    expect(seen.retries).toEqual([
      { attempt: 2, maxRetries: 5, delayMs: 0, status: null, noResponse: true, at },
      { attempt: 3, maxRetries: 0, delayMs: 0, status: 529, at },
      null,
      { attempt: 1, maxRetries: 0, delayMs: 0, status: 502, at },
      null,
    ]);
    // A retry isn't the turn's error.
    expect(seen.states).toEqual([
      ['running', undefined],
      ['idle', undefined],
    ]);
  });

  it('says it compacts while its compaction item runs, and stops saying so when the turn ends', () => {
    const { live, seen } = record();
    const th = LIVE.threadId;
    const item = { type: 'contextCompaction', id: 'cc' };
    const turn = { id: 'cp', items: [], itemsView: 'notLoaded', status: 'inProgress', error: null, startedAt: 1, completedAt: null, durationMs: null };
    live.handle({ method: 'turn/started', params: { threadId: th, turn } });
    live.handle({ method: 'item/started', params: { threadId: th, turnId: 'cp', item, startedAtMs: 1000 } });
    expect(seen.compacting).toEqual([true]);
    live.handle({ method: 'item/completed', params: { threadId: th, turnId: 'cp', item, completedAtMs: 2000 } });
    expect(seen.compacting).toEqual([true, false]);
    // Stopped while it compacts: the turn's end takes it down.
    live.handle({ method: 'item/started', params: { threadId: th, turnId: 'cp', item: { ...item, id: 'cc2' }, startedAtMs: 3000 } });
    live.handle({ method: 'turn/completed', params: { threadId: th, turn: { ...turn, status: 'interrupted', completedAt: 4 } } });
    expect(seen.compacting).toEqual([true, false, true, false]);
    // A compaction's turn has no prompt: its notice goes at the turn's end.
    expect(seen.messages.map((m) => m.uuid)).toEqual(['cp~cc', 'cp~cc2', 'cp~end']);
    expect(seen.messages[0]).toMatchObject({ message: { subtype: 'compact_boundary' } });
  });

  it('sends the end of a command that outlived its turn at once, with nothing left waiting for a prompt', () => {
    const { live, seen } = record();
    const th = LIVE.threadId;
    const cmd = { type: 'commandExecution', id: 'c1', command: 'sleep 99', cwd: '/w', processId: null, source: 'agent', status: 'inProgress', commandActions: [], aggregatedOutput: null, exitCode: null, durationMs: null };
    live.handle({ method: 'turn/started', params: { threadId: th, turn: { id: 'ot', items: [], status: 'inProgress' } } });
    live.handle({ method: 'item/started', params: { threadId: th, turnId: 'ot', item: { type: 'userMessage', id: 'u', content: [{ type: 'text', text: 'go', text_elements: [] }] }, startedAtMs: 1 } });
    live.handle({ method: 'item/started', params: { threadId: th, turnId: 'ot', item: cmd, startedAtMs: 2 } });
    live.handle({ method: 'turn/completed', params: { threadId: th, turn: { id: 'ot', items: [], status: 'interrupted' } } });
    const before = seen.messages.length;
    live.handle({ method: 'item/completed', params: { threadId: th, turnId: 'ot', item: { ...cmd, status: 'completed', aggregatedOutput: 'done', exitCode: 0, durationMs: 5 }, completedAtMs: 9 } });
    expect(seen.messages.slice(before).map((m) => m.uuid)).toContain('ot~c1~result');
    expect((live as unknown as { early: Map<string, unknown> }).early.size).toBe(0);
  });

  it("sends a review's or a compaction's cards at once when the driver says its turn has no prompt", () => {
    const { live, seen } = record();
    const th = LIVE.threadId;
    const turn = { id: 'rv', items: [], itemsView: 'notLoaded', status: 'inProgress', error: null, startedAt: 1, completedAt: null, durationMs: null };
    live.handle({ method: 'turn/started', params: { threadId: th, turn } });
    // Something came before the driver knew the turn's id: it goes then.
    live.handle({ method: 'item/started', params: { threadId: th, turnId: 'rv', item: { type: 'commandExecution', id: 'c1', command: 'git diff', cwd: '/w', processId: null, source: 'agent', status: 'inProgress', commandActions: [], aggregatedOutput: null, exitCode: null, durationMs: null }, startedAtMs: 1000 } });
    expect(seen.messages).toEqual([]);
    live.withoutPrompt('rv');
    expect(seen.messages.map((m) => m.uuid)).toEqual(['rv~c1']);
    // What comes after goes as it starts, not at the turn's end.
    live.handle({ method: 'item/started', params: { threadId: th, turnId: 'rv', item: { type: 'commandExecution', id: 'c2', command: 'git log', cwd: '/w', processId: null, source: 'agent', status: 'inProgress', commandActions: [], aggregatedOutput: null, exitCode: null, durationMs: null }, startedAtMs: 2000 } });
    expect(seen.messages.map((m) => m.uuid)).toEqual(['rv~c1', 'rv~c2']);
  });

  it('keeps Codex\'s guardian warnings as notes, and shows its config and deprecation warnings, which name no thread', () => {
    const { live, seen } = record();
    live.handle({ method: 'guardianWarning', params: { threadId: LIVE.threadId, message: 'Auto-review is off' } });
    live.handle({ method: 'configWarning', params: { summary: 'Unknown key `foo`', details: 'Remove it from config.toml', path: '/home/me/.codex/config.toml', range: null } });
    live.handle({ method: 'deprecationNotice', params: { summary: 'tools.web_search is deprecated', details: null } });
    live.handle({ method: 'guardianWarning', params: { threadId: 'other', message: 'Not this one' } });
    live.handle({ method: 'configWarning', params: { threadId: 'other', summary: 'Not this one either' } });
    const text = (m: RawSessionMessage) => (m.message as { content: Array<{ text: string }> }).content[0]!.text;
    expect(seen.kept.map(text)).toEqual(['Auto-review is off', 'Unknown key `foo`\n\nRemove it from config.toml\n\n/home/me/.codex/config.toml', 'tools.web_search is deprecated']);
    // Those that name no thread have an id of their own per session and warning: said again in Codex's next process, it is the same note.
    live.handle({ method: 'deprecationNotice', params: { summary: 'tools.web_search is deprecated', details: null } });
    expect(seen.kept[3]!.uuid).toBe(seen.kept[2]!.uuid);
    expect(seen.kept[2]!.uuid).toMatch(new RegExp(`^${LIVE.threadId}~note~deprecationNotice-[0-9a-f]{16}~0$`));
    expect(seen.kept[1]!.uuid).not.toBe(seen.kept[2]!.uuid);
  });

  it('fails when Codex says the thread broke', () => {
    const { live, seen } = record();
    const th = LIVE.threadId;
    live.handle({ method: 'turn/started', params: { threadId: th, turn: { id: 'se', items: [], status: 'inProgress' } } });
    live.handle({ method: 'item/started', params: { threadId: th, turnId: 'se', item: { type: 'commandExecution', id: 'c', command: 'ls', status: 'inProgress', commandActions: [] }, startedAtMs: 1 } });
    live.handle({ method: 'thread/status/changed', params: { threadId: th, status: { type: 'active', activeFlags: [] } } });
    live.handle({ method: 'thread/status/changed', params: { threadId: th, status: { type: 'systemError' } } });
    expect(seen.states.at(-1)).toEqual(['error', 'Codex stopped with an error']);
    expect(seen.steps.at(-1)).toBeNull();
  });

  it('shows what a command prints and an MCP call\'s progress on its card while it runs, and ends it after the result', () => {
    const { live, seen } = record();
    const th = LIVE.threadId;
    const n = (method: string, params: object) => ({ method, params: { threadId: th, turnId: 'lo', ...params } });
    const cmd = { type: 'commandExecution', id: 'c', command: 'npm test', cwd: '/repo', status: 'inProgress', commandActions: [], aggregatedOutput: null, exitCode: null, startedAtMs: 1000, completedAtMs: null };
    const mcp = { type: 'mcpToolCall', id: 'm', server: 'docs', tool: 'index', status: 'inProgress', arguments: {}, result: null, error: null, startedAtMs: 1000, completedAtMs: null };
    live.handle(n('turn/started', { turn: { id: 'lo', items: [], status: 'inProgress' } }));
    live.handle(n('item/started', { item: { type: 'userMessage', id: 'u', content: [{ type: 'text', text: 'Test it' }] }, startedAtMs: 900 }));
    live.handle(n('item/started', { item: cmd, startedAtMs: 1000 }));
    live.handle(n('item/started', { item: mcp, startedAtMs: 1000 }));
    live.handle(n('item/commandExecution/outputDelta', { itemId: 'c', delta: 'PASS a.test.ts\n' }));
    live.handle(n('item/mcpToolCall/progress', { itemId: 'm', message: ' Indexing 2 of 9 ' }));
    expect(seen.outputs).toEqual([
      ['lo~c', { append: 'PASS a.test.ts\n' }],
      ['lo~m', { progress: 'Indexing 2 of 9' }],
    ]);
    const before = seen.messages.length;
    live.handle(n('item/completed', { item: { ...cmd, status: 'completed', aggregatedOutput: 'PASS a.test.ts\n', exitCode: 0, completedAtMs: 2000 }, completedAtMs: 2000 }));
    // The result came first, then the live output ended.
    expect(seen.messages.slice(before).map((m) => m.uuid)).toEqual(['lo~c~result']);
    expect(seen.outputs.at(-1)).toEqual(['lo~c', null]);
    // The turn's end ends what is left.
    live.handle({ method: 'turn/completed', params: { threadId: th, turn: { id: 'lo', items: [], status: 'interrupted' } } });
    expect(seen.outputs.at(-1)).toEqual(['lo~m', null]);
    expect(seen.outputs).toHaveLength(4);
    // Still running after its turn: what it prints has no card to go on.
    live.handle(n('item/mcpToolCall/progress', { itemId: 'm', message: 'Indexing 3 of 9' }));
    live.handle(n('item/commandExecution/outputDelta', { itemId: 'c', delta: 'late\n' }));
    expect(seen.outputs).toHaveLength(4);
  });

  it('ends live output when Codex\'s thread breaks', () => {
    const { live, seen } = record();
    const th = LIVE.threadId;
    const n = (method: string, params: object) => ({ method, params: { threadId: th, turnId: 'br', ...params } });
    live.handle(n('turn/started', { turn: { id: 'br', items: [], status: 'inProgress' } }));
    live.handle(n('item/started', { item: { type: 'commandExecution', id: 'c', command: 'npm run build', status: 'inProgress', commandActions: [] }, startedAtMs: 1 }));
    live.handle(n('item/commandExecution/outputDelta', { itemId: 'c', delta: 'building\n' }));
    live.handle({ method: 'thread/status/changed', params: { threadId: th, status: { type: 'systemError' } } });
    expect(seen.outputs.at(-1)).toEqual(['br~c', null]);
  });

  it('says on the working line when Codex starts its MCP servers before the first item, or checks its reply', () => {
    const { live, seen } = record();
    const th = LIVE.threadId;
    const server = (name: string, status: string) => ({ method: 'mcpServer/startupStatus/updated', params: { threadId: th, name, status, environmentId: null, durationMs: null, error: null, failureReason: null } });
    const n = (method: string, params: object) => ({ method, params: { threadId: th, turnId: 'wt', ...params } });
    // As Codex sends them: the servers start with the thread, before its first turn.
    live.handle(server('docs', 'starting'));
    live.handle(server('apps', 'starting'));
    live.handle(n('turn/started', { turn: { id: 'wt', items: [], status: 'inProgress' } }));
    live.handle(server('docs', 'ready'));
    expect(seen.waits).toEqual([CODEX_WAIT_MCP]);
    live.handle(server('apps', 'failed'));
    expect(seen.waits).toEqual([CODEX_WAIT_MCP, null]);
    // The first item ends the wait too, even while a server still starts.
    live.handle(server('slow', 'starting'));
    live.handle(n('item/started', { item: { type: 'userMessage', id: 'u', content: [{ type: 'text', text: 'Go' }] }, startedAtMs: 1 }));
    live.handle(server('other', 'starting'));
    expect(seen.waits).toEqual([CODEX_WAIT_MCP, null, CODEX_WAIT_MCP, null]);
    live.handle(n('model/safetyBuffering/updated', { model: 'gpt', reasons: [], useCases: [], showBufferingUi: true }));
    live.handle(n('model/safetyBuffering/updated', { model: 'gpt', reasons: [], useCases: [], showBufferingUi: false }));
    live.handle(n('model/safetyBuffering/updated', { model: 'gpt', reasons: [], useCases: [], showBufferingUi: true }));
    expect(seen.waits.slice(4)).toEqual([CODEX_WAIT_SAFETY, null, CODEX_WAIT_SAFETY]);
    live.handle({ method: 'turn/completed', params: { threadId: th, turn: { id: 'wt', items: [], status: 'completed' } } });
    expect(seen.waits.at(-1)).toBeNull();
  });

  it('never throws on data it does not expect', () => {
    const { live } = record();
    const odd = [null, 3, {}, { method: 'item/completed' }, { method: 'item/completed', params: { threadId: LIVE.threadId, turnId: 't', item: null } }, { method: 'turn/completed', params: { threadId: LIVE.threadId, turn: 'x' } }, { method: 'thread/tokenUsage/updated', params: { threadId: LIVE.threadId, tokenUsage: { last: null } } }];
    for (const notification of odd) expect(() => live.handle(notification as unknown as ServerNotification)).not.toThrow();
  });
});
