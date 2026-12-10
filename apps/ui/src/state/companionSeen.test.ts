import { describe, expect, it } from 'vitest';
import { sanitizeCompanionSeen } from '@seshboard/protocol/bridge';
import { applySeen, baselineSeen, markSeen, SEEN_DWELL_MS, seenNow, sinceYouLooked } from './companionSeen.ts';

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

  it('stores only sound entries', () => {
    expect(sanitizeCompanionSeen({ c1: { a: 1, b: 'x', '': 3, c: -1 }, c2: [1], c3: null })).toEqual({ c1: { a: 1 } });
    expect(sanitizeCompanionSeen('x')).toEqual({});
  });
});
