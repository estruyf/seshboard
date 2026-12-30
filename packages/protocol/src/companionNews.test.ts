import { describe, expect, it } from 'vitest';
import { readThreads, type ChatItem, type ThreadJob } from './companionAsks.ts';
import { askedInThreads, chatNews, newsLabel, newsMarks, newsOutside, newsSide, newsSince, newsWords, pillPlaces, nextNews, placeOfWaiting, type ChatNews, type ChatNewsInput } from './companionNews.ts';
import type { WaitingItem } from './companionWaiting.ts';

const JOBS: ThreadJob[] = ['a', 'b', 'c'].map((id, i) => ({ id, sessionId: `session-${id}`, title: `Session ${id.toUpperCase()}`, startedAt: i * 100 + 11 }));
/** A request that starts a session, its first answer, and what the companion says of it later. */
const request = (n: number, job: string): ChatItem[] => [
  { key: `you-${n}`, at: n * 100, as: 'message', text: `Request ${n}` },
  { key: `start-${n}`, at: n * 100 + 10, as: 'work', tool: { id: `start-${n}`, name: 'mcp__seshboard__start_session', input: {}, result: { text: `Started session-${job}`, isError: false } } },
  { key: `answer-${n}`, at: n * 100 + 20, as: 'companion', text: 'On it.' },
];
const report = (n: number, job: string, at: number): ChatItem[] => [
  { key: `update-${n}`, at, as: 'message', peer: true, text: 'Go on.' },
  { key: `report-${n}`, at: at + 1, as: 'companion', text: `Session ${job.toUpperCase()} is ready.` },
];
const ITEMS: ChatItem[] = [...request(0, 'a'), ...request(1, 'b'), ...request(2, 'c'), ...report(0, 'a', 1_000), ...report(1, 'b', 2_000), { key: 'hello', at: 3_000, as: 'message', text: 'Hello?' }, { key: 'plain', at: 3_010, as: 'companion', text: 'Hi.' }];

const call = (over: Partial<WaitingItem>): WaitingItem => ({ key: `${over.job ?? over.id}:x`, kind: 'request', id: 'r', job: null, title: 'npm test', want: 'Wants to run', at: 500, ...over });

function input(over: Partial<ChatNewsInput> & { items?: ChatItem[]; seen?: Record<string, number> } = {}): ChatNewsInput {
  const items = over.items ?? ITEMS;
  const asks = readThreads(items, JOBS);
  const main = items.filter((item) => !asks.threadOf.has(item.key)).map(({ key }) => ({ key }));
  return { asks, main, rowOf: new Map(items.map((item) => [item.key, item.key])), asked: new Map(), waiting: { call: [] }, seenAt: (root) => over.seen?.[root] ?? 900, complete: true, ...over };
}
const keys = (news: readonly ChatNews[]) => news.map((one) => one.key);

describe('chatNews', () => {
  it('has the threads with replies you have not seen, from the newest message up', () => {
    const news = chatNews(input());
    expect(news.map((one) => [one.key, one.row, one.thread, one.fresh, one.needs, one.at])).toEqual([
      ['you-1', 'you-1', 'you-1', 1, 0, 2_001],
      ['you-0', 'you-0', 'you-0', 1, 0, 1_001],
    ]);
  });

  it('drops a thread once it is read, and one you do not follow', () => {
    expect(keys(chatNews(input({ seen: { 'you-1': 2_001 } })))).toEqual(['you-0']);
    expect(keys(chatNews(input({ seen: { 'you-0': Infinity, 'you-1': Infinity } })))).toEqual([]);
  });

  it('puts what needs your answer first, once per thread, with everything that waits in it', () => {
    const news = chatNews(input({ waiting: { call: [call({ job: 'a', id: 'r1', key: 'a:r1' }), call({ job: 'a', id: 'r2', key: 'a:r2', at: 5_000 })] } }));
    expect(news.map((one) => [one.key, one.needs, one.fresh])).toEqual([['you-0', 2, 1], ['you-1', 0, 1]]);
    expect(news[0]).toMatchObject({ at: 5_000, waits: { id: 'r1' } });
  });

  it('has a question in the chat itself, and one in a thread under its request', () => {
    const asked = new Map([['plain', [{ open: { id: 'q1', later: false } }]], ['report-0', [{ open: { id: 'q2', later: false } }]]]);
    const waiting = { call: [call({ kind: 'question', id: 'q1', key: 'question:q1' }), call({ kind: 'question', id: 'q2', key: 'question:q2' })] };
    const news = chatNews(input({ asked, waiting, seen: { 'you-0': 9_999, 'you-1': 9_999 } }));
    expect(news.map((one) => [one.key, one.thread])).toEqual([['plain', null], ['you-0', 'you-0']]);
  });

  it('finds the thread of a question on a run of steps, which is one row', () => {
    const at = input({ asked: new Map([['activity:x', [{ open: { id: 'q', later: false } }]]]) });
    const model = { ...at, rowOf: new Map([...at.rowOf, ['activity:x', 'activity:x'], ['report-0', 'activity:x']]) };
    expect(placeOfWaiting(model, call({ kind: 'question', id: 'q' }))).toEqual({ key: 'activity:x', thread: 'you-0' });
  });

  it('leaves out what is always over the message box, and what has no message in a whole conversation', () => {
    const waiting = { call: [call({ kind: 'own', id: 'p' }), call({ job: 'gone', id: 'r9' })] };
    expect(keys(chatNews(input({ waiting, seen: { 'you-0': 9_999, 'you-1': 9_999 } })))).toEqual([]);
  });

  it('counts what waits in the part that is not loaded yet, above everything', () => {
    const news = chatNews(input({ complete: false, waiting: { call: [call({ job: 'gone', id: 'r9', key: 'gone:r9' })] }, seen: { 'you-0': 9_999, 'you-1': 9_999 } }));
    expect(news).toMatchObject([{ key: 'waiting:gone:r9', row: null, needs: 1, waits: { job: 'gone' } }]);
    expect(newsSide(news[0]!, null, 500)).toBe('above');
  });
});

describe('newsSide', () => {
  const thread = { row: 'x', thread: 'x' };
  it('goes by the end of the message, where its thread’s line is', () => {
    expect(newsSide(thread, { top: -300, end: 10 }, 500)).toBe('above');
    expect(newsSide(thread, { top: -300, end: 60 }, 500)).toBeNull();
    expect(newsSide(thread, { top: 420, end: 500 }, 500)).toBeNull();
    // A long message that fills the view, with its line still under it.
    expect(newsSide(thread, { top: -50, end: 900 }, 500)).toBe('below');
  });
  it('has a question’s card in sight as soon as some of it shows', () => {
    expect(newsSide({ row: 'x', thread: null }, { top: 300, end: 590 }, 500)).toBeNull();
    expect(newsSide({ row: 'x', thread: null }, { top: 495, end: 700 }, 500)).toBe('below');
  });
  it('says nothing of a row whose place is not known', () => expect(newsSide(thread, null, 500)).toBeNull());
});

describe('the pills', () => {
  const one = (key: string, row: string | null = key): ChatNews => ({ key, row, thread: key, needs: 0, fresh: 1, at: 1, waits: null });
  it('counts only what is out of sight, on its own side; a message that is not loaded is above', () => {
    const places: Record<string, { top: number; end: number }> = { up: { top: -300, end: -100 }, here: { top: 100, end: 200 }, down: { top: 700, end: 900 } };
    const { above, below } = newsOutside([one('down'), one('here'), one('up'), one('later', null), one('gone')], (it) => places[it.row] ?? null, 500);
    expect(above.map((it) => it.key)).toEqual(['up', 'later']);
    expect(below.map((it) => it.key)).toEqual(['down']);
  });
  it('stays clear of the line where the new messages begin', () => {
    const rest = { top: 8, bottom: 48 };
    expect(pillPlaces(null, 500, rest, 34)).toEqual(rest);
    expect(pillPlaces({ top: 200, bottom: 216 }, 500, rest, 34)).toEqual(rest);
    expect(pillPlaces({ top: 20, bottom: 36 }, 500, rest, 34)).toEqual({ top: 42, bottom: 48 });
    expect(pillPlaces({ top: 425, bottom: 441 }, 500, rest, 34)).toEqual({ top: 8, bottom: 81 });
  });
});

describe('going through them', () => {
  const news = chatNews(input({ waiting: { call: [call({ job: 'c' })] } }));
  it('goes to each once, and starts again after the last', () => {
    const order: string[] = [];
    let been = {};
    for (let i = 0; i < 4; i++) {
      const step = nextNews(news, been)!;
      order.push(step.next.key);
      been = step.been;
    }
    expect(order).toEqual(['you-2', 'you-1', 'you-0', 'you-2']);
    // Something newer in one you have been to: that one again.
    expect(nextNews(news.map((one) => (one.key === 'you-0' ? { ...one, at: 9_000 } : one)), newsMarks(news))?.next.key).toBe('you-0');
    expect(nextNews([], {})).toBeNull();
  });
  it('stays hidden until something newer comes in', () => {
    const hidden = newsMarks(news);
    expect(news.some((one) => newsSince(one, hidden))).toBe(false);
    expect(newsSince({ ...news[1]!, at: news[1]!.at + 1 }, hidden)).toBe(true);
    expect(newsSince({ ...news[1]!, needs: 1 }, hidden)).toBe(true);
    // Reading part of it, or an answer, brings nothing back.
    expect(newsSince({ ...news[0]!, needs: 0 }, hidden)).toBe(false);
  });
});

describe('newsLabel', () => {
  const one = (over: Partial<ChatNews>): ChatNews => ({ key: 'k', row: 'k', thread: 'k', needs: 0, fresh: 0, at: 1, waits: null, ...over });
  it('says what needs you apart from the threads with new replies', () => {
    expect(newsLabel([one({ fresh: 3 })])).toEqual({ needs: null, fresh: '1 thread with new replies' });
    expect(newsLabel([one({ needs: 1, fresh: 2 }), one({ fresh: 1 }), one({ fresh: 1 })])).toEqual({ needs: '1 needs you', fresh: '2 threads with new replies' });
    expect(newsWords([one({ needs: 2 }), one({ fresh: 1 })], 'above')).toBe('2 need you, 1 thread with new replies, above');
  });
});

describe('a request of its own chat', () => {
  const own = (id: string) => call({ kind: 'own', id, key: `own:${id}` });
  const quiet = { seen: { 'you-0': 9_999, 'you-1': 9_999 } };

  it('points to its thread once, and to nothing when it belongs to none', () => {
    const requests = new Map([['r1', 'you-1']]);
    expect(placeOfWaiting(input({ requests }), own('r1'))).toEqual({ key: 'you-1', thread: 'you-1' });
    expect(placeOfWaiting(input({ requests }), own('r2'))).toBeNull();
    const news = chatNews(input({ ...quiet, requests, waiting: { call: [own('r1'), own('r2')] } }));
    expect(news.map((one) => [one.key, one.thread, one.needs])).toEqual([['you-1', 'you-1', 1]]);
  });

  it('has the questions that wait in a thread, not those put off, answered or in the chat', () => {
    const ask = (id: string, later = false) => ({ open: { id, later } });
    const asked = new Map([['plain', [ask('chat')]], ['report-0', [ask('thread'), ask('later', true), { open: null }]]]);
    expect(askedInThreads({ ...input(), asked }).map((one) => [one.asked.open?.id, one.root, one.key])).toEqual([['thread', 'you-0', 'report-0']]);
  });
});
