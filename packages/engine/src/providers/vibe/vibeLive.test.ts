import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { StreamDelta } from '@seshboard/protocol';
import type { RawSessionMessage } from '../../claude/transcript.ts';
import { vibeMessages } from './vibeEvents.ts';
import { VibeLive, applyPatch, sessionCost } from './vibeLive.ts';

function live() {
  const messages: RawSessionMessage[][] = [];
  const deltas: StreamDelta[] = [];
  const states: string[] = [];
  const usages: Array<{ contextTokens?: number; contextMax?: number; spent?: { amount: number; unit: string } }> = [];
  const models: string[] = [];
  const limits: string[] = [];
  const events = {
    stream: (delta: Omit<StreamDelta, 'sessionId'>) => void deltas.push({ ...delta, sessionId: 's1' }),
    messages: (m: RawSessionMessage[]) => void messages.push(m),
    state: (state: 'running' | 'idle' | 'error', error?: string) => void states.push(error ? `${state}: ${error}` : state),
    usage: (usage: { contextTokens?: number; contextMax?: number; spent?: { amount: number; unit: string } }) => void usages.push(usage),
    model: (model: string) => void models.push(model),
    limit: (stop: { message: string | null; resumes?: boolean }) => void limits.push(`${states.length}:${stop.message}:${stop.resumes}`),
  };
  return { events, messages, deltas, states, usages, models, limits };
}

const entry = (extra: Record<string, unknown> = {}) => ({
  id: 'e1',
  sessionId: 's1',
  turnId: 't1',
  createdAt: 1000,
  type: 'message',
  role: 'assistant',
  content: [{ type: 'text', text: 'Hello' }],
  ...extra,
});

describe('applyPatch', () => {
  it('applies add, replace, remove and append (a string grows, an array gains at the end)', () => {
    const value: Record<string, unknown> = { text: 'Hel', items: ['a'] };
    applyPatch(value, [
      { op: 'append', path: '/text', value: 'lo' },
      { op: 'append', path: '/items', value: 'b' },
      { op: 'add', path: '/extra', value: 5 },
      { op: 'replace', path: '/items/0', value: 'A' },
      { op: 'test', path: '/extra', value: 5 },
    ]);
    expect(value).toEqual({ text: 'Hello', items: ['A', 'b'], extra: 5 });
    applyPatch(value, [{ op: 'remove', path: '/extra' }]);
    expect(value).toEqual({ text: 'Hello', items: ['A', 'b'] });
  });

  it('creates the objects a path goes through, so a patch sent early still applies', () => {
    const value: Record<string, unknown> = { id: 'e1' };
    applyPatch(value, [{ op: 'add', path: '/state/outputText', value: 'done' }]);
    expect(value).toEqual({ id: 'e1', state: { outputText: 'done' } });
  });

  it('replaces the whole entry for the empty path, and leaves a path into a scalar alone', () => {
    const value: Record<string, unknown> = { id: 'e1', text: 'a' };
    applyPatch(value, [{ op: 'replace', path: '', value: { id: 'e1', text: 'b' } }]);
    expect(value).toEqual({ id: 'e1', text: 'b' });
    // A replacement drops the keys the new value doesn't have.
    applyPatch(value, [{ op: 'replace', path: '', value: { id: 'e1' } }]);
    expect(value).toEqual({ id: 'e1' });
    value.text = 'b';
    applyPatch(value, [{ op: 'replace', path: '/text/deep', value: 1 }]);
    expect(value).toEqual({ id: 'e1', text: 'b' });
  });

  it('inserts with add at an array index, as RFC 6902 says, and overwrites with replace', () => {
    const value: Record<string, unknown> = { content: ['first', 'third'] };
    applyPatch(value, [{ op: 'add', path: '/content/1', value: 'second' }]);
    expect(value.content).toEqual(['first', 'second', 'third']);
    // A move, as jsonpatch spells it: a remove, then an add.
    applyPatch(value, [{ op: 'remove', path: '/content/0' }, { op: 'add', path: '/content/2', value: 'first' }]);
    expect(value.content).toEqual(['second', 'third', 'first']);
    applyPatch(value, [{ op: 'replace', path: '/content/0', value: 'two' }]);
    expect(value.content).toEqual(['two', 'third', 'first']);
  });
});

describe('VibeLive', () => {
  it('turns an added entry into the message a read would give, with the same ids', () => {
    const v = live();
    const session = new VibeLive(v.events, 'mistral-large-latest');
    session.handle({ method: 'history/entryAdded', params: { sessionId: 's1', entry: entry() } });
    expect(v.messages).toHaveLength(1);
    expect(v.messages[0]![0]).toMatchObject({ uuid: 't1~e1' });
    expect(v.messages[0]!.some((m) => JSON.stringify(m.message).includes('Hello'))).toBe(true);
  });

  it('streams a reply as its text grows and clears it when the complete message arrives', () => {
    const v = live();
    const session = new VibeLive(v.events);
    session.handle({ method: 'history/entryAdded', params: { sessionId: 's1', entry: entry({ generationStatus: 'in_progress', content: [{ type: 'text', text: 'Hel' }] }) } });
    session.handle({ method: 'history/entryUpdated', params: { sessionId: 's1', entryId: 'e1', patch: [{ op: 'append', path: '/content/0/text', value: 'lo' }] } });
    expect(v.deltas.map((d) => `${d.kind}:${d.text}`)).toEqual(['text:Hel', 'text:lo']);
    // No complete message yet: the streamed text stands until the entry finishes.
    expect(v.messages).toHaveLength(0);
    session.handle({ method: 'history/entryUpdated', params: { sessionId: 's1', entryId: 'e1', patch: [{ op: 'replace', path: '/generationStatus', value: 'completed' }] } });
    expect(v.deltas.at(-1)).toMatchObject({ kind: 'clear' });
    expect(v.messages).toHaveLength(1);
  });

  it('streams thinking as it grows, then the complete thinking message', () => {
    const v = live();
    const session = new VibeLive(v.events);
    const reasoning = (text: string, generationStatus: string) => ({ id: 'r1', sessionId: 's1', turnId: 't1', createdAt: 1000, type: 'reasoning', text, summary: [], generationStatus });
    session.handle({ method: 'history/entryAdded', params: { entry: reasoning('Let me', 'in_progress') } });
    session.handle({ method: 'history/entryUpdated', params: { entryId: 'r1', patch: [{ op: 'append', path: '/text', value: ' think' }] } });
    expect(v.deltas.map((d) => [d.kind, d.text])).toEqual([['thinking', 'Let me'], ['thinking', ' think']]);
    session.handle({ method: 'history/entryUpdated', params: { entryId: 'r1', patch: [{ op: 'replace', path: '/generationStatus', value: 'completed' }] } });
    expect(v.deltas.at(-1)).toMatchObject({ kind: 'clear' });
    expect(v.messages.at(-1)![0]).toMatchObject({ uuid: 't1~r1', message: { content: [{ type: 'thinking', thinking: 'Let me think' }] } });
  });

  it("sends a subagent's report to the card that spawned it, as it arrives", () => {
    const v = live();
    const session = new VibeLive(v.events);
    session.handle({ method: 'history/entryAdded', params: { entry: { id: 'a1', turnId: 't1', createdAt: 1, type: 'effect', generationStatus: 'completed', detail: { toolName: 'agents.spawn', kind: 'subagent', input: { task: 'x', agent: 'generic' }, childSessionId: 'c1' }, state: { status: 'completed' } } } });
    session.handle({ method: 'history/entryAdded', params: { entry: { id: 'r1', turnId: 't1', createdAt: 2, type: 'agent_result', generationStatus: 'completed', agentPath: '/root/x', childSessionId: 'c1', outcome: 'completed', output: 'done' } } });
    const report = v.messages.at(-1)![0]!;
    expect(report.message).toMatchObject({ content: [{ type: 'tool_result', tool_use_id: 't1~a1', content: 'done' }] });
  });

  it("finds the card of a subagent that was spawned before a resume, from the history the resume answered with", () => {
    const v = live();
    const session = new VibeLive(v.events);
    const spawn = { id: 'a1', turnId: 't1', createdAt: 1, type: 'effect', detail: { toolName: 'agents.spawn', kind: 'subagent', input: { task: 'x', agent: 'generic' }, childSessionId: 'c1' }, state: { status: 'completed' } };
    session.setSession({ id: 's1', model: 'm' }, [spawn as never]);
    session.handle({ method: 'history/entryAdded', params: { entry: { id: 'r1', turnId: 't2', createdAt: 2, type: 'agent_result', generationStatus: 'completed', agentPath: '/root/x', childSessionId: 'c1', outcome: 'completed', output: 'done' } } });
    // On the spawn's card (t1~a1), not as a note of its own.
    expect(v.messages.at(-1)![0]!.message).toMatchObject({ content: [{ type: 'tool_result', tool_use_id: 't1~a1', content: 'done' }] });
  });

  it('says the turn is running and idle, and fails with Vibe\'s message', () => {
    const v = live();
    const session = new VibeLive(v.events);
    session.handle({ method: 'turn/started', params: { sessionId: 's1', turn: { id: 't1' } } });
    session.handle({ method: 'turn/completed', params: { sessionId: 's1', turn: { id: 't1', status: 'completed' } } });
    session.handle({ method: 'turn/completed', params: { sessionId: 's1', turn: { id: 't2', status: 'failed', error: { message: 'No key' } } } });
    expect(v.states).toEqual(['running', 'idle', 'error: No key']);
  });

  it('says an account out of allowance stopped the turn, before the failure, and nothing for other errors', () => {
    const v = live();
    const session = new VibeLive(v.events);
    const fail = (id: string, code: string | null) => session.handle({ method: 'turn/completed', params: { sessionId: 's1', turn: { id, status: 'failed', error: { message: `Failed ${code}`, code } } } });
    fail('t1', 'usage_limit');
    fail('t2', 'model_billing_denied');
    fail('t3', 'rate_limit');
    fail('t4', 'invalid_api_key');
    fail('t5', null);
    // The limit comes first: no state had been reported when it did.
    expect(v.limits).toEqual(['0:Failed usage_limit:false', '1:Failed model_billing_denied:false']);
  });

  it('flushes a finished turn\'s entries in order, so the transcript is what a later read gives', () => {
    const v = live();
    const session = new VibeLive(v.events);
    session.handle({ method: 'history/entryAdded', params: { sessionId: 's1', entry: entry({ id: 'e0', role: 'user', content: [{ type: 'text', text: 'hi' }] }) } });
    session.handle({ method: 'history/entryAdded', params: { sessionId: 's1', entry: entry() } });
    v.messages.length = 0;
    session.handle({ method: 'turn/completed', params: { sessionId: 's1', turn: { id: 't1', status: 'completed' } } });
    expect(v.messages).toHaveLength(1);
    expect(v.messages[0]!.map((m) => m.uuid)).toEqual(['t1~e0', 't1~e1']);
  });

  it('reports the context meter and the session\'s own model', () => {
    const v = live();
    const session = new VibeLive(v.events);
    session.setSession({ id: 's1', model: 'mistral-large-latest' });
    session.handle({ method: 'session/statsUpdated', params: { sessionId: 's1', stats: { contextTokens: 1200 }, contextWindow: 128_000 } });
    expect(v.usages).toEqual([{ contextTokens: 1200, contextMax: 128_000 }]);
    expect(v.models).toEqual(['mistral-large-latest']);
  });

  it('reports what the session has cost in dollars as Vibe counts it, and nothing for a free model', () => {
    const v = live();
    const session = new VibeLive(v.events);
    // 1,000,000 prompt tokens of which 400,000 cached at 0.1, 100,000 completion tokens: 0.6 * 1 + 0.4 * 0.1 + 0.1 * 2.
    const priced = { sessionPromptTokens: 1_000_000, sessionCachedTokens: 400_000, sessionCompletionTokens: 100_000, inputPricePerMillion: 1, outputPricePerMillion: 2, cachedInputPricePerMillion: 0.1 };
    expect(sessionCost(priced)).toBeCloseTo(0.84);
    // No cached price: cached tokens cost the input price.
    expect(sessionCost({ ...priced, cachedInputPricePerMillion: null })).toBeCloseTo(1.2);
    expect(sessionCost({ contextTokens: 5 })).toBeNull();
    session.handle({ method: 'session/statsUpdated', params: { stats: { ...priced, contextTokens: 5000 }, contextWindow: 128_000 } });
    expect(v.usages[0]!.spent!.amount).toBeCloseTo(0.84);
    expect(v.usages[0]).toMatchObject({ contextTokens: 5000, contextMax: 128_000, spent: { unit: 'USD' } });
    session.handle({ method: 'session/statsUpdated', params: { stats: { ...priced, inputPricePerMillion: 0, outputPricePerMillion: 0, cachedInputPricePerMillion: null }, contextWindow: 128_000 } });
    expect(v.usages).toHaveLength(1);
  });

  it('follows the session\'s model when a patch changes it', () => {
    const v = live();
    const session = new VibeLive(v.events);
    session.setSession({ id: 's1', model: 'mistral-large-latest' });
    session.handle({ method: 'session/updated', params: { sessionId: 's1', patch: [{ op: 'replace', path: '/model', value: 'devstral-medium' }] } });
    expect(v.models).toEqual(['mistral-large-latest', 'devstral-medium']);
  });

  it('never throws on a notification of a shape it does not know', () => {
    const session = new VibeLive(live().events);
    expect(() => session.handle({ method: 'future/event', params: { anything: { deep: [1, 2] } } })).not.toThrow();
    expect(() => session.handle({ method: 'history/entryAdded' })).not.toThrow();
  });

  it("gives a real turn's messages the ids a later read gives (recorded live: a prompt, a shell call, a streamed reply)", () => {
    // The notifications as Vibe sent them, and `session/history/list`'s items for the same session afterwards.
    const { notes, items } = JSON.parse(readFileSync(new URL('./fixtures/liveTurn.json', import.meta.url), 'utf8'));
    const v = live();
    const session = new VibeLive(v.events);
    for (const note of notes) session.handle(note);
    const read = vibeMessages(items, null);
    const sent = v.messages.flat();
    // The turn's end sends the whole turn once more, so an id comes twice. The transcript keeps the first of each (it
    // ignores an id it has), so that list, in that order, is what must be the read's.
    const kept = new Map<string, RawSessionMessage>();
    for (const m of sent) if (!kept.has(m.uuid)) kept.set(m.uuid, m);
    expect([...kept.keys()]).toEqual(read.map((m) => m.uuid));
    expect([...kept.values()].map((m) => m.message)).toEqual(read.map((m) => m.message));
    expect(sent.length).toBeGreaterThan(read.length);
    expect(sent.slice(-read.length).map((m) => m.uuid)).toEqual(read.map((m) => m.uuid));
  });
});
