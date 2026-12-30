import { describe, expect, it } from 'vitest';
import { writeAgentMessage } from './agentMessage.ts';
import { askedWith, chatDay, chatDays, chatTime, readThreads, replyingIn, followsThread, freshReplies, mainStream, namedJobs, threadOfRequest, type ChatItem, type ThreadJob } from './companionAsks.ts';
import { questionAnswerMessage } from './companionQuestion.ts';
import { writeCompanionReply } from './companionReply.ts';
import { writeSessionUpdate } from './orchestrator.ts';
import { simpleStream, type SimpleSource } from './simpleChat.ts';

const LOGIN: ThreadJob = { id: 's-login', title: 'Fix login redirect', startedAt: 3 };
const DOCS: ThreadJob = { id: 's-docs', title: 'Update the docs', startedAt: 4 };
const GREEN: ThreadJob = { id: 's-green', title: 'Get dev green', startedAt: 12 };

let at = 0;
const you = (key: string, text = key): ChatItem => ({ key, at: ++at, as: 'message', text });
const says = (key: string, text = key): ChatItem => ({ key, at: ++at, as: 'companion', text });
const starts = (key: string, job: ThreadJob): ChatItem => ({ key, at: ++at, as: 'work', tool: { id: key, name: 'mcp__seshboard__start_session', input: { title: job.title }, result: { text: `Started "${job.title}" as session ${job.id}, in its own worktree.`, isError: false } } });
const report = (key: string, job: ThreadJob): ChatItem => you(key, writeSessionUpdate({ sessionId: job.id, title: job.title, end: 'finished', did: ['Done'], need: null, pr: null }));
const inThread = (key: string, root: string, text: string, job: ThreadJob | null = null): ChatItem => you(key, writeCompanionReply({ to: { key: root, who: 'you', job: job && { sessionId: job.id, title: job.title }, excerpt: 'x' }, text }));
const read = (items: ChatItem[], jobs: ThreadJob[]) => {
  const asks = readThreads(items, jobs);
  return { ...asks, main: mainStream(items, asks).map((item) => item.key) };
};

describe('readThreads', () => {
  it('makes one request that starts two sessions one thread, under your message', () => {
    at = 0;
    const model = read([you('ask'), starts('a', LOGIN), starts('b', DOCS), says('on it', 'Started Fix login redirect and Update the docs.'), report('r1', LOGIN), says('done', 'The redirect is fixed.'), you('hi'), says('hello')], [LOGIN, DOCS]);
    expect([...model.threads.keys()]).toEqual(['ask']);
    expect(model.threads.get('ask')).toMatchObject({ yours: true, jobs: ['s-login', 's-docs'], items: ['a', 'b', 'on it', 'r1', 'done'], replies: [{ key: 'on it', yours: false }, { key: 'done', yours: false }], elsewhere: [] });
    // Your request is all the chat keeps: what the companion says and does for it is in the thread.
    expect(model.main).toEqual(['ask', 'hi', 'hello']);
    expect(model.live).toBeNull();
  });

  it('counts the time to a steered message from the end of the step before it, not from its start', () => {
    const minutes = (n: number) => n * 60_000;
    const step = (doneAt: number | null): ChatItem => ({ key: 'w', at: minutes(1), as: 'work', doneAt });
    const model = (doneAt: number | null) => read([{ ...you('ask'), at: 0 }, { ...starts('a', LOGIN), at: 1 }, { ...says('on it'), at: 2 }, { ...you('Q'), at: 3 }, step(doneAt), { ...report('r1', LOGIN), at: minutes(9) }, { ...says('answer'), at: minutes(10) }], [LOGIN]);
    expect(model(minutes(9) - 1).threadOf.get('answer')).toBeUndefined();
    // Two calls at once, the first one the slow one.
    const both = read([{ ...you('ask'), at: 0 }, { ...starts('a', LOGIN), at: 1 }, { ...says('on it'), at: 2 }, { ...you('Q'), at: 3 }, step(minutes(9) - 1), { ...step(minutes(1) + 1), key: 'w2' }, { ...report('r1', LOGIN), at: minutes(9) }, { ...says('answer'), at: minutes(10) }], [LOGIN]);
    expect(both.threadOf.get('answer')).toBeUndefined();
    // The app quit during the step: the report came to a turn that had stopped.
    expect(model(null).threadOf.get('answer')).toBe('ask');
  });

  it('keeps a report in its own thread when your turn ended with a question to you', () => {
    at = 0;
    const question: ChatItem = { key: 'w', at: 5, as: 'work', tool: { id: 'w', name: 'mcp__seshboard__ask_user', input: { question: 'Book it?', choices: ['Yes'] }, result: { text: 'Asked.', isError: false } } };
    const model = read([you('ask'), starts('a', LOGIN), says('on it'), you('Q'), question, { ...report('r1', LOGIN), at: 6 }, { ...says('told'), at: 7 }], [LOGIN]);
    expect(model.threadOf.get('told')).toBe('ask');
  });

  it('answers you in the chat when a session’s message was steered into your turn, and starts sessions under your message', () => {
    at = 0;
    const work = (key: string): ChatItem => ({ key, at: ++at, as: 'work' });
    const before = [you('ask'), starts('a', LOGIN), says('on it')];
    const question = read([...before, you('Q'), work('w'), report('r1', LOGIN), work('w2'), says('answer', 'Two projects use Node 22.')], [LOGIN]);
    expect(question.main).toEqual(['ask', 'Q', 'w', 'w2', 'answer']);
    expect(question.threads.get('ask')!.items).toContain('r1');
    expect(question.live).toBeNull();

    at = 0;
    const second = read([you('ask'), starts('a', LOGIN), says('on it'), you('Q'), work('w'), report('r1', LOGIN), starts('b', DOCS), says('sure')], [LOGIN, DOCS]);
    expect(second.rootOf.get('s-docs')).toBe('Q');

    // Also before its first step, from any agent, several in a row, with your words to a job or a card in between.
    const peer = (key: string): ChatItem => ({ key, at: ++at, as: 'message', text: 'Hello from a terminal', peer: true });
    const agent = (key: string) => you(key, writeAgentMessage({ sessionId: LOGIN.id, title: LOGIN.title, computer: null, text: 'Which branch?' }));
    const relay = (key: string): ChatItem => ({ key, at: ++at, as: 'relay', text: 'Go on', job: LOGIN.id });
    const card = (key: string): ChatItem => ({ key, at: ++at, as: 'card' });
    for (const between of [() => [report('r1', LOGIN)], () => [work('w'), agent('m')], () => [work('w'), peer('p')], () => [work('w'), report('r1', LOGIN), agent('m')], () => [work('w'), relay('r'), agent('m')], () => [work('w'), card('c'), agent('m')]]) {
      at = 0;
      const model = read([you('ask'), starts('a', LOGIN), says('on it'), you('Q'), ...between(), work('w2'), says('answer')], [LOGIN]);
      expect(model.threadOf.get('answer')).toBeUndefined();
      expect(model.live).toBeNull();
    }

    at = 0;
    expect(read([you('Q'), work('w'), peer('p'), starts('b', DOCS), says('sure')], [DOCS]).rootOf.get('s-docs')).toBe('Q');

    // Long after the last step that turn was over (it stopped mid-step): the report begins its own, in its thread.
    at = 0;
    const late = [you('ask'), starts('a', LOGIN), says('on it'), you('Q'), work('w')];
    at += 10 * 60_000;
    expect(read([...late, report('r1', LOGIN), says('done')], [LOGIN]).threadOf.get('done')).toBe('ask');
  });

  it('hangs work the companion started by itself off its own message', () => {
    at = 0;
    const duty: ChatItem = { key: 'duty', at: ++at, as: 'message', text: 'Run your duty', peer: true };
    const model = read([you('hi'), says('hello'), duty, starts('a', LOGIN), says('found', 'dev was red, so I started Fix login redirect.'), report('r1', LOGIN), says('done', 'Fixed.')], [LOGIN]);
    expect(model.rootOf.get('s-login')).toBe('found');
    expect(model.threads.get('found')).toMatchObject({ yours: false, items: ['r1', 'done'] });
    expect(model.main).toEqual(['hi', 'hello', 'duty', 'a', 'found']);
  });

  it('adds a session started in a thread to that thread', () => {
    at = 0;
    const model = read([you('ask'), starts('a', LOGIN), says('on it'), inThread('more', 'ask', 'Also the docs'), starts('b', DOCS), says('sure', 'Started Update the docs.'), report('r2', DOCS), says('done', 'The docs are done.')], [LOGIN, DOCS]);
    expect(model.threads.get('ask')).toMatchObject({ jobs: ['s-login', 's-docs'], items: ['a', 'on it', 'more', 'b', 'sure', 'r2', 'done'] });
    expect(model.main).toEqual(['ask']);
    expect(model.live).toBe('ask');
  });

  it('puts a message about two threads in the first it names, with a link in the other', () => {
    at = 0;
    const model = read([you('one'), starts('a', LOGIN), says('on one'), you('two'), starts('b', DOCS), says('on two'), report('r1', LOGIN), says('both', 'Update the docs waits for Fix login redirect.')], [LOGIN, DOCS]);
    expect(model.threadOf.get('both')).toBe('two');
    expect(model.main).toEqual(['one', 'two']);
    expect(model.threads.get('one')!.items).toEqual(['a', 'on one', 'r1']);
    expect(model.threads.get('two')!.items).toEqual(['b', 'on two', 'both']);
    expect(model.threads.get('one')!.elsewhere).toMatchObject([{ key: 'both', root: 'two' }]);
    expect(model.threads.get('two')!.elsewhere).toEqual([]);
    expect(model.names.get('both')).toEqual(['s-docs', 's-login']);
  });

  it('answers in the chat what you ask in the chat, and links to it from the thread', () => {
    at = 0;
    const model = read([you('ask'), starts('a', LOGIN), says('on it'), you('how is it going?'), says('status', 'Fix login redirect runs its tests.')], [LOGIN]);
    expect(model.main).toEqual(['ask', 'how is it going?', 'status']);
    expect(model.threads.get('ask')!.elsewhere).toMatchObject([{ key: 'status', root: null }]);
  });

  it('keeps in the chat a turn of yours that starts nothing', () => {
    at = 0;
    const looked: ChatItem = { key: 'look', at: ++at, as: 'work', tool: { id: 'look', name: 'mcp__seshboard__find_sessions', input: {}, result: { text: '[]', isError: false } } };
    const refused: ChatItem = { key: 'no', at: ++at, as: 'work', tool: { id: 'no', name: 'mcp__seshboard__start_session', input: {}, result: { text: 'The user did not allow it.', isError: true } } };
    const model = read([you('what went out?'), looked, says('two things'), you('fix it'), refused, says('fine, I will not')], []);
    expect(model.threads.size).toBe(0);
    expect(model.main).toHaveLength(6);
    expect(model.live).toBeNull();
  });

  it('moves a question asked in the starting turn into the thread', () => {
    at = 0;
    const ask: ChatItem = { key: 'q', at: ++at, as: 'work', tool: { id: 'q', name: 'mcp__seshboard__ask_user', input: { question: 'Which evening?', choices: ['Monday', 'Friday'] }, result: { text: 'Asked.', isError: false } } };
    const items = [you('ask'), starts('a', LOGIN), ask, says('on it')];
    const model = read(items, [LOGIN]);
    expect(model.main).toEqual(['ask']);
    expect(model.threads.get('ask')!.items).toEqual(['a', 'q', 'on it']);
    // It still waits on you, and shows on the message it was asked with, in the thread.
    const open = { id: 'open-1', question: 'Which evening?', choices: ['Monday', 'Friday'], job: null, askedAt: 9, later: false };
    expect(askedWith(items, [open], []).get('on it')).toMatchObject([{ id: 'q', open: { id: 'open-1' } }]);
  });

  it('says it is replying until the thread has its first answer', () => {
    at = 0;
    const items = [you('ask'), starts('a', LOGIN), says('on it')];
    const before = readThreads(items.slice(0, 2), [LOGIN]);
    expect(replyingIn(before, true)).toBe('ask');
    expect(replyingIn(before, false)).toBeNull();
    expect(replyingIn(readThreads(items, [LOGIN]), true)).toBeNull();
    expect(replyingIn(readThreads([you('hi')], []), true)).toBeNull();
  });

  it('names the day of a message, and starts a line at the first of each', () => {
    const now = new Date(2026, 11, 21, 9, 0).getTime();
    const on = (day: number, hour = 10) => new Date(2026, 11, day, hour, 5).getTime();
    expect([chatDay(on(21, 8), now), chatDay(on(20), now), chatDay(on(12), now, 'en-GB')]).toEqual(['Today', 'Yesterday', expect.stringMatching(/Sat.* 12 Dec/)]);
    expect(chatTime(on(21, 8), now, 'en-GB')).toMatch(/^0?8:05$/);
    expect(chatTime(on(20), now, 'en-GB')).toBe('Yesterday 10:05');
    expect([...chatDays([['a', on(20)], ['b', null], ['c', on(20, 12)], ['d', on(21, 8)]] as const, ([key, at]) => ({ key, at }))]).toEqual([['a', on(20)], ['d', on(21, 8)]]);
  });

  it('hangs a loose session off the companion’s message before it, or its first words on it', () => {
    at = 0;
    const brief: ChatItem = { key: 'card', at: 11, as: 'card' };
    const items = [you('hi'), says('hello'), brief, { ...report('r', GREEN), at: 20 }, { ...says('green', 'It is green.'), at: 21 }];
    expect(read(items, [GREEN]).rootOf.get('s-green')).toBe('card');
    const before = { ...GREEN, startedAt: -5 };
    const model = read(items, [before]);
    expect(model.loose).toEqual([{ id: 's-green', at: -5, root: 'green' }]);
    expect(model.main).toEqual(['hi', 'hello', 'card', 'green']);
    expect(read([you('hi'), says('hello')], [before]).rootOf.size).toBe(0);
    // After a request that started sessions: in that request's thread, and in Simple chat under the words it came after.
    at = 0;
    const asked = read([you('ask'), starts('a', LOGIN), says('on it'), { ...you('hi'), at: 20 }], [LOGIN, { ...GREEN, startedAt: 9 }]);
    expect(asked.threads.get('ask')!.jobs).toEqual(['s-login', 's-green']);
    expect(asked.loose).toEqual([{ id: 's-green', at: 9, root: 'ask', after: 'on it' }]);
  });

  it('keeps a reply on any message in a thread of its own, and one you also sent to the chat in both', () => {
    at = 0;
    const also = you('also', writeCompanionReply({ to: { key: 'hello', who: 'companion', job: null, excerpt: 'hello' }, text: 'And this', overview: true }));
    const model = read([you('hi'), says('hello'), inThread('why', 'hello', 'Why?'), says('because'), also, says('ok')], []);
    expect(model.threads.get('hello')).toMatchObject({ jobs: [], items: ['why', 'because', 'also', 'ok'] });
    expect(model.main).toEqual(['hi', 'hello', 'also']);
    expect([...model.inChat]).toEqual(['also']);
  });

  it('puts an answer where its question was asked', () => {
    at = 0;
    const asked = (key: string, question: string): ChatItem => ({ key, at: ++at, as: 'work', tool: { id: key, name: 'mcp__seshboard__ask_user', input: { question, choices: ['Yes'] }, result: { text: 'Asked.', isError: false } } });
    const answer = (key: string, question: string, job: ThreadJob | null) => you(key, questionAnswerMessage({ question }, 'Yes', job && { sessionId: job.id, title: job.title }));
    const model = read([you('ask'), starts('a', LOGIN), asked('q1', 'Merge it too?'), says('on it'), answer('a1', 'Merge it too?', LOGIN), says('will do'), report('r', LOGIN), asked('q2', 'Merge now?'), says('ready'), answer('a2', 'Merge now?', null), says('merged')], [LOGIN]);
    expect(model.main).toEqual(['ask']);
    expect(model.threads.get('ask')!.items).toEqual(['a', 'q1', 'on it', 'a1', 'will do', 'r', 'q2', 'ready', 'a2', 'merged']);
    // Asked in the chat, answered in the chat.
    at = 0;
    expect(read([you('hi'), asked('q', 'Tea?'), says('hello'), answer('a', 'Tea?', null), says('coming')], []).main).toHaveLength(5);
  });

  it('keeps what is about no session in the chat, and a queued start by its call', () => {
    at = 0;
    const queued: ChatItem = { key: 'q', at: ++at, as: 'work', tool: { id: 'q', name: 'mcp__seshboard__start_session', input: {}, result: { text: '"Later work" waits in the queue: 5 sessions run.', isError: false } } };
    const model = read([you('ask'), queued, says('queued it'), you('thanks'), says('welcome')], []);
    expect(model.threads.get('ask')!.jobs).toEqual(['queued:q']);
    expect(model.queued.get('queued:q')?.title).toBe('Later work');
    expect(model.main).toEqual(['ask', 'thanks', 'welcome']);
    expect(model.threads.get('ask')!.items).toEqual(['q', 'queued it']);
  });

  it('gives Simple chat the same root for each session', () => {
    at = 0;
    const duty: ChatItem = { key: 'duty', at: ++at, as: 'message', text: 'x', peer: true };
    const items = [you('ask'), starts('a', LOGIN), starts('b', DOCS), says('on it'), duty, says('found'), { ...says('later'), at: 30 }];
    const asks = readThreads(items, [LOGIN, DOCS, { ...GREEN, startedAt: 7 }]);
    const sources = items.map((item): SimpleSource<string> => ({ key: item.key, at: item.at, item: item.key, as: item.as === 'message' ? (item.peer ? 'hidden' : 'you') : item.as === 'companion' ? 'companion' : 'work', starts: item.as === 'message', ...(item.tool ? { tool: item.tool } : {}) }));
    const rows = simpleStream(sources, { places: { projects: [] }, asks });
    const jobs = rows.filter((row) => row.kind === 'job');
    expect(jobs.map((row) => [row.job, row.root])).toEqual([...asks.rootOf]);
    expect(rows.map((row) => (row.kind === 'job' ? row.job : row.key))).toEqual(['ask', 'on it', 's-login', 's-docs', 'found', 's-green', 'later']);
  });

  it('counts what is new only from others, and follows what you started or wrote in', () => {
    const replies = [{ key: 'a', at: 5, yours: false }, { key: 'b', at: 6, yours: true }, { key: 'c', at: 7, yours: false }];
    expect(freshReplies({ replies }, 5)).toBe(1);
    expect(followsThread({ yours: false, replies: [] }, undefined)).toBe(false);
    expect(followsThread({ yours: false, replies }, undefined)).toBe(true);
    expect(followsThread({ yours: true, replies }, false)).toBe(false);
  });

  it('finds the sessions a text names, the longest title first', () => {
    const jobs = [{ id: 's1', title: 'Fix login', startedAt: 0 }, { id: 's2', title: 'Fix login redirect', startedAt: 0 }, { id: 's3', title: 'Fix', startedAt: 0 }];
    expect(namedJobs('Now fix login redirect, then Fix login. Fix it.', jobs).map((one) => one.id)).toEqual(['s2', 's1']);
  });

  it('puts each question at the end of the message it was asked with, and folds it once answered', () => {
    at = 0;
    const asked = (key: string, question: string, extra = {}): ChatItem => ({ key, at: ++at, as: 'work', tool: { id: key, name: 'mcp__seshboard__ask_user', input: { question, choices: ['Yes', 'No'], ...extra }, result: { text: 'Asked.', isError: false } } });
    const items = [you('hi'), asked('q1', 'Rest day?', { recommended: 1 }), says('words', 'You slept badly.'), you('a1', questionAnswerMessage({ question: 'Rest day?' }, 'Yes', null)), asked('q2', 'Which plan?'), says('plan'), you('x'), asked('q3', 'Gone?'), says('gone')];
    const open = { id: 'open-2', question: 'Which plan', choices: ['Yes', 'No'], job: null, askedAt: 5, later: true };
    const loose = { id: 'open-9', question: 'From my duty?', choices: ['Ok'], job: null, askedAt: 6, later: false };
    const asks = askedWith(items, [open, loose], [{ id: 'done-1', question: 'Rest day?', answer: 'Yes' }]);
    expect(asks.get('words')).toMatchObject([{ id: 'q1', recommended: 1, open: null, answer: 'Yes', editable: 'done-1' }]);
    expect(asks.get('plan')).toMatchObject([{ id: 'q2', open: { id: 'open-2', later: true }, editable: null }, { id: 'open-9', open: { id: 'open-9' } }]);
    expect(asks.get('gone')![0]).not.toHaveProperty('answer');
  });
});

describe('threadOfRequest', () => {
  const work = (key: string, name = 'Bash', result: string | null = 'ok'): ChatItem => ({ key, at: ++at, as: 'work', tool: { id: key, name, input: {}, result: result === null ? null : { text: result, isError: false } } });
  const place = (items: ChatItem[], request: { toolUseId?: string; subagent?: boolean; createdAt?: number } = {}) => threadOfRequest(items, readThreads(items, [LOGIN, DOCS]), { createdAt: at + 1, ...request });
  const twoThreads = () => {
    at = 0;
    return [you('ask'), starts('a', LOGIN), says('on it'), you('two'), starts('b', DOCS), says('that too')];
  };

  it('is the thread whose message the turn answers, by the call and else by the time', () => {
    const items = [...twoThreads(), inThread('reply', 'ask', 'Push it'), work('push', 'Bash', null)];
    expect(place(items, { toolUseId: 'push' })).toBe('ask');
    expect(place(items)).toBe('ask');
    // The call is not in the conversation yet.
    expect(place(items.slice(0, -1), { toolUseId: 'push' })).toBe('ask');
    // One that asked in an earlier turn stays there.
    expect(place(items, { toolUseId: 'b' })).toBe('two');
    expect(place([...twoThreads(), report('r', DOCS), work('push', 'Bash', null)])).toBe('two');
  });

  it('is the chat for a turn that belongs to no thread, and before anything is said', () => {
    const items = [...twoThreads(), you('hello'), work('look', 'Bash', null)];
    expect(place(items)).toBeNull();
    expect(place([], { createdAt: 5 })).toBeNull();
  });

  it('is the chat when one turn took in messages from several threads, and the thread when all are from the same', () => {
    const both = [...twoThreads(), inThread('one', 'ask', 'Push it'), work('w'), inThread('other', 'two', 'And this'), work('push', 'Bash', null)];
    expect(place(both, { toolUseId: 'push' })).toBeNull();
    // What it asked before the second message came was for the first.
    expect(place(both, { toolUseId: 'w' })).toBe('ask');
    const same = [...twoThreads(), inThread('one', 'ask', 'Push it'), work('w'), inThread('other', 'ask', 'Now'), work('push', 'Bash', null)];
    expect(place(same, { toolUseId: 'push' })).toBe('ask');
  });

  it('is where a subagent was started from, also one that works on after its turn', () => {
    const running = [...twoThreads(), inThread('one', 'ask', 'Look into it'), work('agent', 'Agent', 'Async agent launched successfully.'), says('started'), you('hello'), says('hi')];
    expect(place(running, { subagent: true, toolUseId: 'its-own' })).toBe('ask');
    const second = [...running, inThread('more', 'two', 'This too'), work('agent2', 'Agent', null)];
    expect(place(second, { subagent: true, toolUseId: 'its-own' })).toBeNull();
  });
});
