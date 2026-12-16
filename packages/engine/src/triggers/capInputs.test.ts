import { describe, expect, it } from 'vitest';
import { queueReadiness, scheduleRunsOf } from './capInputs.ts';

describe('schedule runs against the cap', () => {
  it('counts the busy sessions schedules started, by the queue too, and the runs on their way; lists the held items in queue order', () => {
    const result = scheduleRunsOf({
      queue: [{ id: 'q-other' }, { id: 'q2' }, { id: 'q1' }],
      // q3 was queued by a schedule and started from the queue as s-queue.
      startedLinks: [{ itemId: 'q3', sessionId: 's-queue' }],
      scheduleSessions: ['s-own'],
      schedules: [
        { lastRun: { sessionId: 's-run', itemId: null }, runs: [{ itemId: 'q1' }, { itemId: 'q3' }] },
        { lastRun: null, runs: [{ itemId: 'q2' }, { sessionId: 's-idle' }] },
      ],
      busy: (id) => ['s-own', 's-run', 's-queue', 's-elsewhere'].includes(id),
      launching: 2,
    });
    // s-own, s-run and s-queue are busy and the schedules'; s-idle isn't busy, s-elsewhere isn't a schedule's.
    expect(result).toEqual({ busy: 3 + 2, held: ['q2', 'q1'] });
  });

  it('counts a session from the queue only through the queue’s link', () => {
    const base = { queue: [], scheduleSessions: [], schedules: [{ lastRun: null, runs: [{ itemId: 'q3' }] }], busy: () => true, launching: 0 };
    expect(scheduleRunsOf({ ...base, startedLinks: [] }).busy).toBe(0);
    expect(scheduleRunsOf({ ...base, startedLinks: [{ itemId: 'q3', sessionId: 's' }] }).busy).toBe(1);
  });
});

describe('the queue’s items against the cap', () => {
  it('lets through only as many as the focus limit has free slots, in the queue’s order', () => {
    const items = [
      { id: 'a', autoStart: true },
      { id: 'off', autoStart: false },
      { id: 'limited', autoStart: true },
      { id: 'b', autoStart: true },
      { id: 'c', autoStart: true },
    ];
    const ready = (limit: number | null, count: number) => queueReadiness(items, { limit, count }, (id) => id === 'limited').filter((i) => i.ready).map((i) => i.id);
    expect(ready(null, 0)).toEqual(['a', 'b', 'c']);
    expect(ready(4, 2)).toEqual(['a', 'b']);
    expect(ready(3, 3)).toEqual([]);
  });

  it('gives no focus slot to an item that can\'t start anyway: one that waits on a session, or one its trigger holds', () => {
    // A focus limit of 3 with 2 busy: one slot. Your prompt waits for S to finish; T, a High trigger's item, comes next.
    const items = [
      { id: 'after-s', autoStart: true },
      { id: 'paused', autoStart: true },
      { id: 't', autoStart: true },
    ];
    const result = queueReadiness(items, { limit: 3, count: 2 }, () => false, (id) => id === 'after-s' || id === 'paused');
    expect(result.filter((i) => i.ready).map((i) => i.id)).toEqual(['t']);
  });
});
