import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Options, Query, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { openCacheDatabase } from '../db/database.ts';
import { canGetReply, MidTurnReplies, midTurnReplyOf, MidTurnReplyStore, REPLIES_KEPT, REPLIES_TO_HELD, REPLIES_TO_SENT, type HeldMessage, type MidTurnChange } from './midTurnReplies.ts';
import { InputQueue } from './inputQueue.ts';
import { SessionHost, type HostConfig } from './sessionHost.ts';
import type { StoredUpNext } from './upNextStore.ts';

describe('which messages get an answer, and what Claude Code sends', () => {
  it('leaves out slash commands and messages without words', () => {
    expect(canGetReply('How is it going?')).toBe(true);
    expect(canGetReply('and/or')).toBe(true);
    for (const text of ['/compact', '  /review the diff', '', ' \n']) expect(canGetReply(text), text).toBe(false);
  });

  it('reads an answer, and takes nothing from a malformed one', () => {
    expect(midTurnReplyOf({ subtype: 'quick_reply', message_uuid: 'm1', text: ' Still running. ' })).toEqual({ messageUuid: 'm1', text: 'Still running.' });
    for (const message of [{ subtype: 'quick_reply' }, { subtype: 'quick_reply', message_uuid: 'm1' }, { subtype: 'quick_reply', message_uuid: 'm1', text: ' ' }, { subtype: 'quick_reply', message_uuid: 7, text: 'x' }, { subtype: 'status', message_uuid: 'm1', text: 'x' }]) expect(midTurnReplyOf(message)).toBeNull();
  });
});

const dirs: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
});

describe('the answers kept per session', () => {
  const open = () => {
    const dir = mkdtempSync(join(tmpdir(), 'seshboard-midturn-'));
    dirs.push(dir);
    const path = join(dir, 'cache.sqlite');
    const cache = openCacheDatabase(path);
    const heard: Array<{ sessionId: string; texts: Array<string | null> }> = [];
    const store = new MidTurnReplyStore(cache.db);
    const replies = new MidTurnReplies(store, (sessionId, list) => heard.push({ sessionId, texts: list.map((r) => r.text) }), 1_000);
    return { path, cache, store, replies, heard };
  };

  it('says Claude is answering, then keeps the answer across a reopen; a second answer replaces the first', () => {
    const t = open();
    t.replies.apply('s1', { kind: 'asked', messageUuid: 'm1' });
    t.replies.apply('s1', { kind: 'answered', messageUuid: 'm1', text: 'Still running.' });
    t.replies.apply('s1', { kind: 'answered', messageUuid: 'm1', text: 'Nearly done.' });
    expect(t.heard.map((h) => h.texts)).toEqual([[null], ['Still running.'], ['Nearly done.']]);
    t.cache.close();
    const again = openCacheDatabase(t.path);
    expect(new MidTurnReplyStore(again.db).list('s1')).toMatchObject([{ messageUuid: 'm1', text: 'Nearly done.' }]);
    again.close();
  });

  it('stops saying so when no answer comes: the turn ended, or it took too long', () => {
    vi.useFakeTimers();
    const t = open();
    t.replies.apply('s1', { kind: 'asked', messageUuid: 'm1' });
    t.replies.apply('s1', { kind: 'settled' });
    expect(t.replies.list('s1')).toEqual([]);
    t.replies.apply('s1', { kind: 'asked', messageUuid: 'm2' });
    vi.advanceTimersByTime(1_000);
    expect(t.heard.map((h) => h.texts)).toEqual([[null], [], [null], []]);
    t.cache.close();
  });

  it('says it no more in a session that never answers (a UserPromptSubmit hook), until it does', () => {
    vi.useFakeTimers();
    const t = open();
    t.replies.apply('s1', { kind: 'asked', messageUuid: 'm1' });
    vi.advanceTimersByTime(1_000);
    t.replies.apply('s1', { kind: 'asked', messageUuid: 'm2' });
    expect(t.replies.list('s1')).toEqual([]);
    // Another session still says it, and so does this one once an answer came, however slow a later one is.
    t.replies.apply('s2', { kind: 'asked', messageUuid: 'm3' });
    expect(t.replies.list('s2')).toMatchObject([{ messageUuid: 'm3', text: null }]);
    t.replies.apply('s1', { kind: 'answered', messageUuid: 'm2', text: 'Here.' });
    t.replies.apply('s1', { kind: 'asked', messageUuid: 'm4' });
    vi.advanceTimersByTime(1_000);
    t.replies.apply('s1', { kind: 'asked', messageUuid: 'm5' });
    expect(t.replies.list('s1').map((r) => r.text)).toEqual(['Here.', null]);
    t.replies.forget('s1');
    t.replies.forget('s2');
    t.cache.close();
  });

  it('drops the answer of a message taken back, moves one with its message, and forgets a deleted session', () => {
    const t = open();
    for (const id of ['a', 'b', 'c']) t.replies.apply('s1', { kind: 'answered', messageUuid: id, text: id });
    t.replies.apply('s1', { kind: 'dropped', messageUuid: 'a' });
    t.replies.move('s1', 's2', ['b']);
    expect([t.replies.list('s1'), t.replies.list('s2')].map((l) => l.map((r) => r.text))).toEqual([['c'], ['b']]);
    t.replies.forget('s1');
    expect(t.replies.list('s1')).toEqual([]);
    // Nothing to take back: nobody hears of it.
    const before = t.heard.length;
    t.replies.apply('s1', { kind: 'dropped', messageUuid: 'a' });
    expect(t.heard).toHaveLength(before);
    t.cache.close();
  });

  it('keeps only the newest answers of a session', () => {
    const t = open();
    for (let i = 0; i < REPLIES_KEPT + 3; i++) t.store.save('s1', `m${i}`, 'x', i);
    expect(t.store.list('s1')).toHaveLength(REPLIES_KEPT);
    expect(t.store.list('s1')[0]!.messageUuid).toBe('m3');
    t.cache.close();
  });
});

/** Claude Code as far as these tests need it: what it got, and a turn that runs until the test ends it. */
class FakeClaude {
  readonly out = new InputQueue<unknown>();
  readonly received: Array<SDKUserMessage & { quick_reply?: boolean }> = [];
  readonly lists: HeldMessage[][] = [];
  refuses = false;
  constructor(
    prompt: AsyncIterable<SDKUserMessage>,
    private readonly capabilities: string[],
  ) {
    void (async () => {
      for await (const message of prompt) {
        this.received.push(message);
        // Each turn's own init doesn't list them (Claude Code 2.1.352).
        this.say({ type: 'system', subtype: 'init', session_id: 's1', model: 'm', capabilities: ['interrupt_receipt_v1'] });
        this.state('running');
      }
    })();
  }
  say(message: unknown) {
    this.out.push(message);
  }
  state(state: string) {
    this.say({ type: 'system', subtype: 'session_state_changed', state });
  }
  reply(message_uuid: string, text: string) {
    this.say({ type: 'system', subtype: 'quick_reply', message_uuid, text });
  }
  endTurn() {
    this.say({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0 });
    this.state('idle');
  }
  query(): Query {
    return {
      [Symbol.asyncIterator]: () => this.out[Symbol.asyncIterator](),
      initializationResult: async () => ({ capabilities: this.capabilities }),
      request: async (request: { subtype: string; messages: HeldMessage[] }) => {
        if (this.refuses) throw new Error(`Unsupported control request subtype: ${request.subtype}`);
        this.lists.push(request.messages);
        return {};
      },
      supportedCommands: async () => [],
      supportedModels: async () => [],
      getContextUsage: async () => null,
      interrupt: async () => {},
      close: () => {},
    } as unknown as Query;
  }
}

describe('a session’s host', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
  const working = async ({ capabilities = [REPLIES_TO_SENT, REPLIES_TO_HELD], on = true }: { capabilities?: string[]; on?: boolean } = {}) => {
    let claude!: FakeClaude;
    const changes: MidTurnChange[] = [];
    const queues: StoredUpNext[][] = [];
    const config = { sessionId: 's1', cwd: '/w', profileId: 'default', mode: 'new', model: null, permissionMode: 'default', effort: null, worktree: null, env: {}, claudePath: undefined, canUseTool: async () => ({ behavior: 'deny', message: '' }), midTurnReplies: on } as HostConfig;
    const host = new SessionHost(
      config,
      { info: () => {}, stream: () => {}, messages: () => {}, log: () => {}, midTurn: (_id, change) => changes.push(change), queue: (_id, messages) => queues.push(messages) },
      ({ prompt }: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => (claude = new FakeClaude(prompt, capabilities)).query(),
    );
    host.start();
    host.send('Run the tests', [], undefined, undefined, true);
    await settle();
    return { host, claude, changes, queues };
  };
  const flags = (claude: FakeClaude) => claude.received.map((m) => m.quick_reply ?? false);

  it('asks for an answer to what you steer, and not to what starts a turn, a command, an agent’s message or Send now', async () => {
    const { host, claude, changes } = await working();
    const steered = host.send('How is it going?', [], undefined, undefined, true);
    host.send('/compact', [], undefined, undefined, true);
    host.send('From an agent');
    await host.sendNow('Stop and do this');
    await settle();
    expect(flags(claude)).toEqual([false, true, false, false, false]);
    expect(claude.received.every((m) => !('priority' in m))).toBe(true);
    expect(changes[0]).toEqual({ kind: 'asked', messageUuid: steered });
    host.close();
  });

  it('reports the answer, and lets a malformed or unknown one pass', async () => {
    const { host, claude, changes } = await working();
    const id = host.send('How is it going?', [], undefined, undefined, true);
    claude.say({ type: 'system', subtype: 'quick_reply' });
    claude.reply('someone-else', 'Hm');
    claude.reply(id, 'Still running.');
    await settle();
    expect(changes).toEqual([{ kind: 'asked', messageUuid: id }, { kind: 'answered', messageUuid: id, text: 'Still running.' }]);
    claude.endTurn();
    await settle();
    // Answered already: the end of the turn has nothing to settle.
    expect(changes).toHaveLength(2);
    host.close();
  });

  it('stops waiting for an answer at the end of the turn', async () => {
    const { host, claude, changes } = await working();
    host.send('How is it going?', [], undefined, undefined, true);
    claude.endTurn();
    await settle();
    expect(changes.at(-1)).toEqual({ kind: 'settled' });
    host.close();
  });

  it('lists what waits in Up next while a turn runs, under the uuid each gets later, and again for the next turn', async () => {
    const { host, claude, changes } = await working();
    const a = host.enqueue('Then lint', [], true);
    host.enqueue('From a pipeline');
    host.enqueue('/review', [], true);
    const b = host.enqueue('And the docs', [], true);
    await settle();
    expect(claude.lists).toEqual([[{ uuid: a, text: 'Then lint', image_count: 0 }], [{ uuid: a, text: 'Then lint', image_count: 0 }, { uuid: b, text: 'And the docs', image_count: 0 }]]);
    claude.reply(a, 'After this I lint.');
    claude.endTurn();
    await settle();
    expect(claude.received.map((m) => m.message.content)).toMatchObject([[{ text: 'Run the tests' }], [{ text: 'Then lint' }]]);
    expect(claude.received[1]).toMatchObject({ uuid: a, quick_reply: true });
    // What still waits is listed for the new turn, and says it is being answered again; the answered one is not touched.
    expect(claude.lists.at(-1)).toEqual([{ uuid: b, text: 'And the docs', image_count: 0 }]);
    expect(changes).toEqual([{ kind: 'asked', messageUuid: a }, { kind: 'asked', messageUuid: b }, { kind: 'answered', messageUuid: a, text: 'After this I lint.' }, { kind: 'settled' }, { kind: 'asked', messageUuid: b }]);
    host.close();
  });

  it('drops the answer of a queued message you take back, also one that still comes; Send now keeps its uuid and its answer', async () => {
    const { host, claude, changes } = await working();
    const a = host.enqueue('Then lint', [], true);
    const b = host.enqueue('And the docs', [], true);
    await settle();
    host.dequeue(a);
    await settle();
    expect(claude.lists.at(-1)?.map((m) => m.uuid)).toEqual([b]);
    claude.reply(a, 'Too late');
    claude.reply(b, 'Docs next.');
    await settle();
    await host.sendQueuedNow(b);
    await settle();
    expect(claude.received.at(-1)).toMatchObject({ uuid: b });
    expect(claude.received.at(-1)).not.toHaveProperty('quick_reply');
    expect(changes.filter((c) => c.kind === 'dropped')).toEqual([{ kind: 'dropped', messageUuid: a }]);
    expect(changes.filter((c) => c.kind === 'answered')).toEqual([{ kind: 'answered', messageUuid: b, text: 'Docs next.' }]);
    host.close();
  });

  it('does nothing new without the capability, or with the setting off', async () => {
    for (const options of [{ capabilities: [] }, { on: false }]) {
      const { host, claude, changes } = await working(options);
      host.send('How is it going?', [], undefined, undefined, true);
      const id = host.enqueue('Then lint', [], true);
      await settle();
      claude.endTurn();
      await settle();
      expect(flags(claude)).toEqual([false, false, false]);
      expect(claude.received.at(-1)!.uuid).toBe(id);
      expect(claude.lists).toEqual([]);
      expect(changes).toEqual([]);
      host.close();
    }
  });

  it('stops the answers still coming to held messages when you turn it off', async () => {
    const { host, claude } = await working();
    host.enqueue('Then lint', [], true);
    await settle();
    host.setMidTurnReplies(false);
    await settle();
    expect(claude.lists.at(-1)).toEqual([]);
    host.close();
  });

  it('still sends what is queued when Claude Code refuses the list, and does not ask again', async () => {
    const { host, claude, changes } = await working();
    claude.refuses = true;
    host.enqueue('Then lint', [], true);
    await settle();
    expect(changes.map((c) => c.kind)).toEqual(['asked', 'settled']);
    claude.refuses = false;
    host.enqueue('And the docs', [], true);
    await settle();
    expect(claude.lists).toEqual([]);
    claude.endTurn();
    await settle();
    expect(claude.received.at(-1)!.message.content).toMatchObject([{ text: 'Then lint' }]);
    host.close();
  });
});
