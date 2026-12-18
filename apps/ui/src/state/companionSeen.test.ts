import { describe, expect, it } from 'vitest';
import { applySeen, baselineSeen, markSeen, SEEN_DWELL_MS, seenNow, seenThrough, sinceYouLooked, trackHalf, trayNews } from './companionSeen.ts';

describe('what you have seen of a companion’s jobs', () => {
  it('marks a job seen up to a time, never back', () => {
    const seen = markSeen({}, 'a', 10);
    expect(seen).toEqual({ a: 10 });
    expect(markSeen(seen, 'a', 5)).toBe(seen);
    expect(markSeen(seen, 'a', 20)).toEqual({ a: 20 });
  });

  it('counts the open thread as seen, focused or not', () => {
    expect(seenNow({ openThread: 'a', cards: [], focused: false, now: 0 })).toEqual(['a']);
  });

  it('counts a card seen once it has been at least half in view for its glow, only while the window is focused', () => {
    const cards = [
      { job: 'half', ratio: 0.5, halfSince: 0 },
      { job: 'little', ratio: 0.3, halfSince: null },
      { job: 'just', ratio: 1, halfSince: 1_500 },
    ];
    expect(seenNow({ openThread: null, cards, focused: true, now: SEEN_DWELL_MS })).toEqual(['half']);
    expect(seenNow({ openThread: null, cards, focused: false, now: SEEN_DWELL_MS })).toEqual([]);
    expect(seenNow({ openThread: null, cards, focused: true, now: 1_500 + SEEN_DWELL_MS })).toEqual(['half', 'just']);
  });

  it('marks jobs seen up to their newest item, and a new companion’s jobs all seen at first', () => {
    const lastAt = new Map<string, number | null>([['a', 30], ['b', null]]);
    expect(applySeen({ a: 10 }, ['a', 'b'], lastAt)).toEqual({ a: 30 });
    const same = { a: 30 };
    expect(applySeen(same, ['a'], lastAt)).toBe(same);
    expect(baselineSeen(lastAt)).toEqual({ a: 30, b: 0 });
  });

  it('lists what changed since you looked: needs you first, then the newest', () => {
    const jobs = [
      { id: 'old', state: 'done' as const, lastAt: 10 },
      { id: 'asks', state: 'needs-you' as const, lastAt: 5 },
      { id: 'new', state: 'running' as const, lastAt: 40 },
      { id: 'seen', state: 'needs-you' as const, lastAt: 20 },
      { id: 'quiet', state: 'running' as const, lastAt: null },
    ];
    expect(sinceYouLooked(jobs, { seen: 20 }).map((j) => j.id)).toEqual(['asks', 'new', 'old']);
  });

  it('lists a job in review right after the ones that need you', () => {
    const jobs = [
      { id: 'newest', state: 'running' as const, lastAt: 50 },
      { id: 'review', state: 'review' as const, lastAt: 30 },
      { id: 'asks', state: 'needs-you' as const, lastAt: 25 },
    ];
    expect(sinceYouLooked(jobs, {}).map((j) => j.id)).toEqual(['asks', 'review', 'newest']);
  });
});

describe('a card in view (Nova, 10 December)', () => {
  it('starts its wait when a new message lands on it, never from an earlier look', () => {
    // In view since 0, with nothing new: the wait runs from 0.
    let half = trackHalf(undefined, true, 100, 0);
    half = trackHalf(half, true, 100, 10_000);
    expect(half).toEqual({ since: 0, at: 100 });
    // A report lands at 10s: a new wait, so it isn't seen at once.
    half = trackHalf(half, true, 200, 10_000);
    expect(half).toEqual({ since: 10_000, at: 200 });
    expect(seenNow({ openThread: null, cards: [{ job: 'a', ratio: 1, halfSince: half!.since }], focused: true, now: 10_500 })).toEqual([]);
    expect(seenNow({ openThread: null, cards: [{ job: 'a', ratio: 1, halfSince: half!.since }], focused: true, now: 10_000 + SEEN_DWELL_MS })).toEqual(['a']);
    expect(trackHalf(half, false, 200, 11_000)).toBeUndefined();
  });

  it('keeps the chip for the companion’s reply when the card was seen up to its report', () => {
    // The card shows the report (at 100); the companion's reply about it came at 105.
    const seen = applySeen({}, ['a'], new Map([['a', 100]]));
    const jobs = [{ id: 'a', state: 'done' as const, lastAt: 105 }];
    expect(sinceYouLooked(jobs, seen).map((j) => j.id)).toEqual(['a']);
    // Its thread open: seen up to the reply.
    expect(sinceYouLooked(jobs, applySeen(seen, ['a'], new Map([['a', 105]])))).toEqual([]);
  });
});

describe('the tray’s NEW dots (board 17)', () => {
  it('marks each job with something unseen, and the states that hold one', () => {
    const jobs = [
      { id: 'a', state: 'review' as const, lastAt: 30 },
      { id: 'b', state: 'running' as const, lastAt: 10 },
      { id: 'c', state: 'needs-you' as const, lastAt: null },
    ];
    const news = trayNews(jobs, { b: 10 });
    expect([...news.jobs]).toEqual(['a']);
    expect([...news.states]).toEqual(['review']);
    expect(trayNews(jobs, { a: 30, b: 10 }).jobs.size).toBe(0);
  });

  it('keeps NEW until the thread is opened (seen), the session is read anywhere, or it is Done', () => {
    const jobs = [{ id: 'a', state: 'review' as const, lastAt: 30 }];
    expect(trayNews(jobs, {}).jobs.size).toBe(1);
    // Read in the sidebar, Open full or on another computer.
    expect(trayNews(jobs, { 'read:a': 31 }).jobs.size).toBe(0);
    // Closed with Done here, or its session marked Done anywhere.
    expect(trayNews(jobs, { 'done:a': 31 }).jobs.size).toBe(0);
    expect(trayNews([{ ...jobs[0]!, state: 'done' as const, doneAt: 31 }], {}).jobs.size).toBe(0);
    // Something new after it: NEW again.
    expect(trayNews([{ ...jobs[0]!, lastAt: 40 }], { 'read:a': 31 }).jobs.size).toBe(1);
  });

  it('counts a session read anywhere as seen: all of it once finished and read, else up to when you viewed it', () => {
    const jobs = [{ id: 'a', state: 'follow-up' as const, lastAt: 30 }];
    expect(trayNews([{ ...jobs[0]!, readAt: Number.POSITIVE_INFINITY }], {}).jobs.size).toBe(0);
    expect(trayNews([{ ...jobs[0]!, state: 'running' as const, readAt: 25 }], {}).jobs.size).toBe(1);
    expect(trayNews([{ ...jobs[0]!, state: 'running' as const, readAt: 35 }], {}).jobs.size).toBe(0);
  });

  it('gives the overview a map with each job seen up to when you saw, read or closed it', () => {
    const seen = { a: 10, '*': 1 };
    const through = seenThrough(seen, [{ id: 'a', doneAt: 20 }, { id: 'b', readAt: 15 }, { id: 'c' }]);
    expect(through).toEqual({ a: 20, b: 15, '*': 1 });
    // Nothing later than the map has: the same map.
    expect(seenThrough(seen, [{ id: 'a', doneAt: 5 }])).toBe(seen);
  });
});

