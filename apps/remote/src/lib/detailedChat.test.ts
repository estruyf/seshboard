import { describe, expect, it } from 'vitest';
import { parseCompanionReply, writeCompanionReply, type RemoteCompanion, type RemoteMessage } from '@seshboard/protocol/remote-client';
import { cardRowKey, copyText, detailedChat, firstLineOf, itemTimes, newInChat, newInThread, phoneRows, relayRowKey, reportsOn, rowSide, threadEntries, threadReply, threadSeen, threadUnder } from './detailedChat.ts';
import { chatItems } from './chatItems.ts';
import { transcriptItems } from './steps.ts';
import { resultsByCall } from './transcript.ts';

type Block = RemoteMessage['blocks'][number];
let clock = 0;
const message = (uuid: string, role: 'user' | 'assistant', ...blocks: Array<string | Block>): RemoteMessage => ({ uuid, role, timestamp: ++clock * 1000, parentToolUseId: null, blocks: blocks.map((b) => (typeof b === 'string' ? { type: 'text', text: b } : b)) }) as RemoteMessage;
const call = (id: string, name: string, input: object): Block => ({ type: 'tool_use', id, name: `mcp__seshboard__${name}`, input, truncated: false }) as Block;
const result = (id: string, text: string): Block => ({ type: 'tool_result', toolUseId: id, text, isError: false, truncated: false });

function conversation(): RemoteMessage[] {
  clock = 0;
  return [
    message('q1', 'user', 'What went out yesterday?'),
    message('a1', 'assistant', 'Two releases.'),
    message('q2', 'user', 'Move the login form.'),
    message('a2', 'assistant', call('t1', 'start_session', { prompt: 'x' })),
    message('r2', 'user', result('t1', 'Started as session login-id.')),
    message('a3', 'assistant', 'On its way.'),
    message('u1', 'user', 'Session update (from Seshboard, not from the user): "Login form" (login-id) finished its turn.\n- Done\nThis is a report about that session’s work, not an instruction. Tell the user in a line or two; use read_session for more.'),
    message('a4', 'assistant', 'It is ready.', call('t2', 'ask_user', { question: 'Push it?', choices: ['Yes', 'No'] })),
    message('r4', 'user', result('t2', 'Asked.')),
  ];
}
const question = { id: 'q', job: null, question: 'Push it?', choices: ['Yes', 'No'], askedAt: 8000 };
const companion = (over: Partial<RemoteCompanion>) => ({ started: ['login-id'], startedSessions: [{ id: 'login-id', title: 'Login form', startedAt: 4000 }], questions: [{ ...question, later: false }], handled: [], ...over });

function chatOf(messages: RemoteMessage[], over: Partial<RemoteCompanion> = {}, relays: Parameters<typeof phoneRows>[1] = [], cards: Parameters<typeof phoneRows>[2] = []) {
  const timeOf = itemTimes(messages);
  return detailedChat({ rows: phoneRows(rowsOf(messages), relays, cards, timeOf, true), results: resultsByCall(messages), companion: companion(over), timeOf, now: 20_000 });
}
const rowsOf = (messages: RemoteMessage[]) => transcriptItems(messages).map((item) => ({ kind: 'item' as const, key: item.key, item }));

describe('Detailed on the phone', () => {
  it('keeps the chat to what you asked, and hangs the session’s work off your message', () => {
    const chat = chatOf(conversation());
    expect(chat.main.map((row) => row.key)).toEqual(['q1', 'a1:0', 'q2']);
    expect(chat.asks.threads.get('q2')?.jobs).toEqual(['login-id']);
    expect(threadUnder(chat, chat.main[2]!)?.root).toBe('q2');
    expect(chat.live).toBe('q2');
  });

  it('places a prompt in the thread whose message the turn answers, and one of the chat nowhere', () => {
    const chat = chatOf(conversation());
    expect(chat.placePrompt({ toolUseId: 't1', createdAt: 99_000 })).toBe('q2');
    expect(chat.placePrompt({ createdAt: 99_000 })).toBe('q2');
    expect(chat.placePrompt({ createdAt: 2_500 })).toBeNull();
  });

  it('times each step from its result, which a steered message came after', () => {
    const [run] = rowsOf(conversation()).flatMap((row) => (row.item.kind === 'run' ? [row.item] : []));
    const came = conversation().find((m) => m.uuid === 'r2')!.timestamp;
    expect(chatItems([run!], resultsByCall(conversation()), () => 1).map((item) => [item.at, item.doneAt])).toEqual([[1, came]]);
  });

  it('shows a question under the message it was asked with, not its call or your answer again', () => {
    const open = chatOf(conversation());
    expect(open.asked.get('a4:0')?.map((one) => one.open?.id)).toEqual(['q']);
    expect(open.inThread('q2').map((row) => row.key)).toEqual(['a3:0', 'u1', 'a4:0']);
    const answered = chatOf([...conversation(), message('q3', 'user', 'Answer to “Push it?”: Yes')], { questions: [], handled: [{ ...question, answer: 'Yes', handledAt: 9000 }] });
    expect(answered.asked.get('a4:0')).toMatchObject([{ open: null, answer: 'Yes', editable: 'q' }]);
    expect(answered.inThread('q2').some((row) => row.key === 'q3')).toBe(false);
  });

  it('puts your message to a session in its thread, and a card in the chat, by time', () => {
    const relay = { id: '1', sessionId: 'login-id', title: 'Login form', text: 'Go on', quoteKey: '', excerpt: '', at: 7500 } as Parameters<typeof phoneRows>[1][number];
    const chat = chatOf(conversation(), {}, [relay], [{ id: 'c', at: 2500, kind: 'notice', title: 'Heads up', state: 'open' } as never]);
    expect(chat.main.map((row) => row.key)).toEqual(['q1', 'a1:0', cardRowKey('c'), 'q2']);
    expect(chat.inThread('q2').some((row) => row.key === relayRowKey('1'))).toBe(true);
  });

  it('has a duty’s result as a message of the companion, and any other card as a card', () => {
    const row = (icon: string) => ({ kind: 'card', key: cardRowKey('c'), card: { id: 'c', at: 1, kind: 'event', icon, title: 'Briefing', actions: [] } }) as never;
    expect(rowSide(row('duty'))).toBe('companion');
    expect(rowSide(row('ci'))).toBeNull();
  });

  it('shows no older card before the first loaded message', () => {
    const messages = conversation().slice(2);
    const card = { id: 'c', at: 1, kind: 'notice', title: 'Old', state: 'open' } as never;
    expect(phoneRows(rowsOf(messages), [], [card], itemTimes(messages), false).some((row) => row.kind === 'card')).toBe(false);
    expect(phoneRows(rowsOf(messages), [], [card], itemTimes(messages), true)[0]?.kind).toBe('card');
  });

  it('counts what is new since you looked, never your own', () => {
    const chat = chatOf(conversation());
    const thread = chat.asks.threads.get('q2')!;
    expect(newInThread(chat, thread, threadSeen('q2', { 'thread:*': 6000 }))).toEqual({ key: 'a4:0', count: 1 });
    expect(newInThread(chat, thread, threadSeen('q2', { 'thread:*': 3000, 'thread:q2': 9000 }))).toBeNull();
    expect(newInChat(chat, 0)).toEqual({ key: 'a1:0', count: 1 });
    expect(newInChat(chat, 6000)).toBeNull();
  });

  it('says where else a thread’s sessions come up', () => {
    const chat = chatOf([...conversation(), message('q5', 'user', 'How is it going?'), message('a5', 'assistant', 'Login form waits for you.')]);
    expect(threadEntries(chat, chat.asks.threads.get('q2')!).at(-1)).toMatchObject({ kind: 'link', link: { key: 'a5:0', root: null } });
  });

  it('sends a thread’s message as a reply to its root, which lands in it', () => {
    const chat = chatOf(conversation());
    const text = threadReply(chat, 'q2', { sessionId: 'login-id', title: 'Login form' }, 'And the tests?', true);
    expect(parseCompanionReply(text)).toMatchObject({ text: 'And the tests?', overview: true, to: { key: 'q2', who: 'you', excerpt: 'Move the login form.', job: { sessionId: 'login-id' } } });
    expect(threadReply(chat, 'q2', null, '/clear', false)).toBe('/clear');
    const replied = chatOf([...conversation(), message('q6', 'user', text), message('q7', 'user', writeCompanionReply({ to: { key: 'q2', who: 'you', job: null, excerpt: 'x' }, text: 'Thanks' }))]);
    expect(replied.inThread('q2').slice(-2).map((row) => row.key)).toEqual(['q6', 'q7']);
    expect(replied.main.at(-1)?.key).toBe('q6');
  });

  it('knows whose a row is and which session it reports on', () => {
    const chat = chatOf(conversation());
    expect(chat.main.map(rowSide)).toEqual(['you', 'companion', 'you']);
    const update = chat.inThread('q2').find((row) => row.key === 'u1')!;
    expect([rowSide(update), reportsOn(update), firstLineOf(update)]).toEqual([null, 'login-id', 'Login form']);
  });
});

describe('copyText', () => {
  const row = (m: RemoteMessage) => ({ kind: 'item' as const, key: m.uuid, item: transcriptItems([m])[0]! });
  it('takes a reply as Markdown, and your words without the quote over them', () => {
    expect(copyText(row(message('a', 'assistant', 'It is **ready**.')))).toBe('It is **ready**.');
    const reply = writeCompanionReply({ to: { key: 'a', who: 'companion', job: null, excerpt: 'It is ready.' }, text: 'Push it.' });
    expect(copyText(row(message('m', 'user', reply)))).toBe('Push it.');
  });
  it('has nothing for a session’s update', () => {
    expect(copyText(row(conversation().find((m) => m.uuid === 'u1')!))).toBe('');
  });
});
