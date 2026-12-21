import { describe, expect, it } from 'vitest';
import { laterChoices, laterCount, laterTime, waitingCount, waitingList, waitingRows, type WaitingInput } from './companionWaiting.ts';

const NOW = new Date(2026, 11, 21, 10, 0).getTime();
const HOUR = 3_600_000;
const input = (over: Partial<WaitingInput> = {}): WaitingInput => ({
  questions: [{ id: 'q1', job: null, question: 'Ship it?', askedAt: NOW - 2 * HOUR, state: 'open' }],
  jobs: [
    { id: 'a', title: 'Get dev green', state: 'needs-you', at: NOW, ask: { id: 'r1', text: 'npm test', want: 'Wants to run', at: NOW - 3 * HOUR } },
    { id: 'b', title: 'Write the notes', state: 'review', status: 'unread', at: NOW - HOUR },
    { id: 'c', title: 'Fix the login', state: 'follow-up', at: NOW - 2 * HOUR, pending: { label: 'Not pushed' } },
    { id: 'd', title: 'Runs', state: 'running', at: NOW },
  ],
  ...over,
});
const titles = (items: readonly { title: string }[]) => items.map((item) => item.title);

describe('waitingList', () => {
  it('puts what needs an answer under your call, longest waiting first, and what needs a read under your look', () => {
    const list = waitingList(input({ cards: [{ id: 'k', title: 'A new duty', at: NOW - 30 * 60_000 }] }), NOW);
    expect(titles(list.call)).toEqual(['npm test', 'Ship it?', 'A new duty']);
    expect(list.look.map((item) => [item.title, item.want])).toEqual([['Write the notes', 'Done · unread'], ['Fix the login', 'Not pushed']]);
    expect(waitingCount(list)).toBe(3);
    // The tab counts every row it lists; the badges only what needs an answer.
    expect(waitingRows(list)).toBe(5);
  });

  it('keeps what you put off out of the count until its time, then on top', () => {
    const put = (until: number | null) => waitingList(input({ questions: [{ id: 'q1', job: null, question: 'Ship it?', askedAt: NOW, state: until !== null && until <= NOW ? 'open' : 'later', laterUntil: until }], later: [{ item: 'a:r1', until: NOW + HOUR }, { item: 'b:review', until: null }] }), NOW);
    const early = put(NOW + 2 * HOUR);
    expect(early.call).toEqual([]);
    expect(titles(early.later.upcoming)).toEqual(['npm test', 'Ship it?']);
    expect(titles(early.later.aside)).toEqual(['Write the notes']);
    expect(laterCount(early)).toBe(3);
    const due = put(NOW - 1);
    expect(titles(due.call)).toEqual(['Ship it?']);
    expect(titles(due.later.overdue)).toEqual(['Ship it?']);
  });

  it('asks again when a session you put off has a new question', () => {
    const later = [{ item: 'a:r1', until: null }];
    expect(titles(waitingList(input({ questions: [], later }), NOW).call)).toEqual([]);
    const next = input({ questions: [], later });
    expect(titles(waitingList({ ...next, jobs: [{ ...next.jobs[0]!, ask: { id: 'r2', text: 'Which port?', want: 'Asked you', at: NOW } }] }, NOW).call)).toEqual(['Which port?']);
  });

  it('knows a session of another computer by the name it has there', () => {
    const list = waitingList({ questions: [], jobs: [{ id: 'remote:x:a', key: 'a', title: 'There', state: 'review', status: 'unread', at: NOW }], later: [{ item: 'a:review', until: null }] }, NOW);
    expect(titles(list.later.aside)).toEqual(['There']);
  });
});

describe('Later’s times', () => {
  it('offers this evening while it is still to come', () => {
    expect(laterChoices(NOW).map((c) => c.id)).toEqual(['hour', 'evening', 'morning']);
    expect(laterChoices(new Date(2026, 11, 21, 19, 0).getTime()).map((c) => c.id)).toEqual(['hour', 'morning']);
    expect(new Date(laterChoices(NOW)[2]!.until).getHours()).toBe(9);
  });

  it('says the day when it is not today', () => {
    expect(laterTime(NOW + HOUR, NOW)).not.toMatch(/Tomorrow/);
    expect(laterTime(NOW + 24 * HOUR, NOW)).toMatch(/^Tomorrow /);
  });
});
