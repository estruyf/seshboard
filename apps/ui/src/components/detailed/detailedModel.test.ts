import { describe, expect, it } from 'vitest';
import { parseCompanionReply, questionAnswerMessage, writeCompanionReply, writeSessionUpdate, type ThreadJob } from '@seshboard/protocol/client';
import { groupActivity, type DisplayItem, type RenderItem } from '../transcript/displayItems.ts';
import { detailedModel, firstLineOf, latestAbout, newFrom, newInChat, saidOf, threadEntries, threadReply, threadSeen } from './detailedModel.ts';

const LOGIN: ThreadJob = { id: 'job-a', title: 'Fix login redirect', startedAt: 2 };
const DOCS: ThreadJob = { id: 'job-b', title: 'Update the docs', startedAt: 3 };

let at = 0;
const user = (key: string, text = key): DisplayItem => ({ kind: 'user', key, text, images: [], at: ++at, subagent: false });
const says = (key: string, text = key): DisplayItem => ({ kind: 'text', key, text, at: ++at, subagent: false });
const tool = (key: string, name = 'Read', input: unknown = {}, text = 'ok'): DisplayItem => ({ kind: 'tool', key, at: ++at, id: key, name, input, inputTruncated: false, result: { text, isError: false, truncated: false, images: [], at }, subagent: false });
const starts = (key: string, job: ThreadJob) => tool(key, 'mcp__seshboard__start_session', { title: job.title }, `Started "${job.title}" as session ${job.id}, in its own worktree.`);
const report = (key: string, job: ThreadJob) => user(key, writeSessionUpdate({ sessionId: job.id, title: job.title, end: 'finished', did: ['Opened PR #212'], need: null, pr: null }));
const model = (items: DisplayItem[], jobs: ThreadJob[] = [LOGIN, DOCS], more: Partial<Parameters<typeof detailedModel>[0]> = {}) => detailedModel({ rows: groupActivity(items), flow: items, jobs, questions: [], handled: [], now: 1_000, ...more });
const ask = { id: 'q1', companionId: 'nova', job: null, question: 'Set up the trigger?', choices: ['Set it up', 'Keep waiting'], state: 'open' as const, askedAt: 100 };

describe('Detailed’s rows', () => {
  const items = () => {
    at = 0;
    return [user('ask', 'Fix the login and the docs'), tool('t1'), starts('a', LOGIN), starts('b', DOCS), says('on it', 'On it.'), report('r1', LOGIN), tool('t2'), says('done', 'Fix login redirect is ready.'), user('hi'), says('hello')];
  };

  it('keeps the request in the chat, and all that is said and done for it in its thread', () => {
    const made = model(items());
    expect(made.main.map((row) => row.key)).toEqual(['ask', 'hi', 'hello']);
    expect(made.inThread('ask').map((row) => row.key)).toEqual(['on it', 'r1', 'done']);
    expect(made.replies.get('ask')).toBe(2);
    expect(made.live).toBeNull();
    expect(made.rootRow('ask')?.key).toBe('ask');
  });

  it('shows the work of a turn only where that turn is', () => {
    const made = model(items());
    expect(made.work.get('on it')).toEqual(['activity:t1']);
    expect(made.work.get('done')).toEqual(['activity:t2']);
    expect(made.work.get('hello')).toBeUndefined();
  });

  it('puts the steps of a turn under the words that follow them, and leaves a run without words a row', () => {
    const made = model(items());
    expect([...made.under].map(([key, runs]) => [key, runs.map((run) => run.key)])).toEqual([['on it', ['activity:t1']], ['done', ['activity:t2']]]);
    at = 0;
    const working = model([user('ask'), says('first'), tool('t9')], []);
    expect(working.main.map((row) => row.key)).toEqual(['ask', 'first', 'activity:t9']);
    expect(working.under.size).toBe(0);
  });

  it('goes on in the thread when Claude Code compacts in the middle of a turn', () => {
    const compacted: DisplayItem = { kind: 'notice', key: 'compacted', at: 100, text: 'Conversation compacted', summary: 'The summary.' };
    const made = model([...items().slice(0, 6), compacted, says('after', 'It is ready.')]);
    expect(made.inThread('ask').map((row) => row.key)).toContain('after');
    expect(made.main.map((row) => row.key)).not.toContain('after');
    // No message: nothing to reply to, copy or go back to.
    expect(saidOf(compacted)).toBeUndefined();
  });

  it('keeps a reply to a summary, from when it showed as a message, in the chat', () => {
    at = 0;
    const reply = user('reply', writeCompanionReply({ to: { key: 'summary', who: 'you', job: null, excerpt: 'This session is being continued' }, text: 'And now?' }));
    const made = model([user('ask'), says('first'), { kind: 'notice', key: 'compacted', at: ++at, text: 'Conversation compacted', summary: 'The summary.' }, reply, says('answer')], []);
    expect(made.main.map((row) => row.key)).toEqual(['ask', 'first', 'compacted', 'reply', 'answer']);
  });

  it('streams in the thread the last turn is in', () => {
    expect(model(items().slice(0, 6)).live).toBe('ask');
  });

  it('finds the last thing said about a session, and the row of a step inside a run', () => {
    const made = model(items());
    expect(latestAbout(made, 'ask', 'job-a')).toBe('done');
    expect(latestAbout(made, 'ask', 'job-b')).toBe('ask');
    // Its steps are under the words they led to.
    expect(made.rowOf.get('a')).toBe('on it');
  });

  it('marks what came after you looked, in the thread and in the chat', () => {
    const made = model(items());
    const thread = made.asks.threads.get('ask')!;
    expect(newFrom(made, thread, 7)).toEqual({ key: 'done', count: 1 });
    expect(newFrom(made, thread, 8)).toBeNull();
    expect(newInChat(made, 9)).toEqual({ key: 'hello', count: 1 });
    expect(newInChat(made, 10)).toBeNull();
    expect(threadSeen({ root: 'ask' }, { 'thread:*': 3, 'thread:ask': 5 })).toBe(5);
  });
});

describe('a question', () => {
  it('shows at the end of the message it was asked with, in place of its call, and your answer is not said twice', () => {
    at = 0;
    const items = [says('hello', 'Good morning.'), tool('call', 'mcp__seshboard__ask_user', { question: ask.question, choices: ask.choices }, 'Asked.'), user('answer', questionAnswerMessage(ask, 'Set it up', null)), says('ok', 'Done.')];
    const open = model(items.slice(0, 2), [], { questions: [{ ...ask, askedAt: 1 }] });
    expect(open.asked.get('hello')?.[0]).toMatchObject({ open: { id: 'q1', later: false } });
    expect(open.main.map((row) => row.key)).toEqual(['hello']);
    const answered = model(items, [], { handled: [{ id: 'q1', question: ask.question, answer: 'Set it up' }], questions: [] });
    expect(answered.asked.get('hello')?.[0]).toMatchObject({ answer: 'Set it up', open: null, editable: 'q1' });
    expect(answered.main.map((row) => row.key)).toEqual(['hello', 'ok']);
  });
});

describe('a thread’s pane', () => {
  it('links to a message about its session that is in another thread, by time', () => {
    at = 0;
    const items = [user('one', 'Login'), starts('a', LOGIN), says('s1'), user('two', 'Docs'), starts('b', DOCS), says('s2'), report('r1', LOGIN), says('both', 'Fix login redirect and Update the docs are ready.')];
    const made = model(items);
    expect(made.inThread('one').map((row) => row.key)).toEqual(['s1', 'r1', 'both']);
    expect(threadEntries(made, made.asks.threads.get('two')!).map((entry) => entry.key)).toEqual(['s2', 'link:both']);
  });

  it('has the place of a request, and what you answered for it on a line in the thread and the chat', () => {
    at = 0;
    const items = [user('one', 'Login'), starts('a', LOGIN), says('s1')];
    const call = { toolUseId: 'a', createdAt: 2 };
    const answered = { kind: 'companion-question', key: 'answered', at: 9, answered: { call } } as unknown as RenderItem;
    const made = detailedModel({ rows: [...groupActivity(items), answered], flow: items, jobs: [LOGIN], questions: [], handled: [], now: 1_000 });
    expect(made.placeRequest(call)).toBe('one');
    expect(made.inThread('one').map((row) => row.key)).toContain('answered');
    expect(made.main.map((row) => row.key)).toContain('answered');
  });

  it('sends the companion a reply to its root, also one nobody wrote in yet', () => {
    at = 0;
    const made = model([says('hello', '## Good morning\nAll quiet.')]);
    const sent = parseCompanionReply(threadReply(made, 'hello', null, 'And the build?', true));
    expect(sent).toMatchObject({ to: { key: 'hello', who: 'companion', job: null, excerpt: 'Good morning' }, text: 'And the build?', overview: true });
    expect(threadReply(made, 'hello', null, '/compact', false)).toBe('/compact');
  });
});

describe('what a message says', () => {
  it('gives its first line, and only messages a toolbar', () => {
    at = 0;
    expect(firstLineOf(says('a', '- **Fixed** the redirect\nMore'))).toBe('Fixed the redirect');
    expect(firstLineOf(user('r', writeCompanionReply({ to: { key: 'x', who: 'you', job: null, excerpt: 'x' }, text: 'Go on' })))).toBe('Go on');
    expect(saidOf(says('a', 'Hi'))).toEqual({ text: 'Hi', own: false });
    expect(saidOf(user('u', 'Hi'))).toMatchObject({ own: true });
    expect(saidOf(tool('t'))).toBeUndefined();
  });
});
