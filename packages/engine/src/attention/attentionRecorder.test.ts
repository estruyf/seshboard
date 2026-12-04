import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SessionAttention } from '@seshboard/protocol';
import { openCacheDatabase, type CacheDatabase } from '../db/database.ts';
import { AttentionRecorder } from './attentionRecorder.ts';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

describe('AttentionRecorder', () => {
  let dir: string;
  let cache: CacheDatabase;
  let now: number;
  const clock = () => now;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'attention-'));
    cache = openCacheDatabase(join(dir, 'cache.sqlite'));
    now = 1_000 * DAY;
  });
  afterEach(() => {
    cache.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const waits = (entries: Array<[string, SessionAttention]>) => new Map(entries);

  it('starts a wait when a session waits and ends it when it stops, or waits another way', () => {
    const recorder = new AttentionRecorder(cache.db, clock);
    expect(recorder.update(waits([['a', { state: 'question', since: now - 5 * MIN }]]))).toBe(true);
    // The same state again changes nothing.
    now += MIN;
    expect(recorder.update(waits([['a', { state: 'question', since: now - 6 * MIN }]]))).toBe(false);
    // Answered, then an error.
    now += MIN;
    recorder.update(waits([['a', { state: 'error', since: now }]]));
    now += MIN;
    recorder.update(new Map());
    const { waits: list } = recorder.range(0, now + 1, (id) => `Title ${id}`);
    expect(list.map((w) => ({ state: w.state, startedAt: w.startedAt, endedAt: w.endedAt, title: w.title }))).toEqual([
      { state: 'question', startedAt: 1_000 * DAY - 5 * MIN, endedAt: 1_000 * DAY + 2 * MIN, title: 'Title a' },
      { state: 'error', startedAt: 1_000 * DAY + 2 * MIN, endedAt: 1_000 * DAY + 3 * MIN, title: 'Title a' },
    ]);
  });

  it('keeps a wait going over a restart when the session still waits the same way, and ends the others', () => {
    const first = new AttentionRecorder(cache.db, clock);
    first.update(waits([['a', { state: 'review', since: now }], ['b', { state: 'permission', since: now }]]));
    now += 10 * MIN;
    const second = new AttentionRecorder(cache.db, clock);
    expect(second.waitingState('a')).toBe('review');
    second.update(waits([['a', { state: 'review', since: now - 10 * MIN }]]));
    const list = second.range(0, now + 1, () => null).waits;
    expect(list.find((w) => w.sessionId === 'a')?.endedAt).toBeNull();
    expect(list.find((w) => w.sessionId === 'b')?.endedAt).toBe(now);
  });

  it('counts a check-in once in five minutes, and keeps the last', () => {
    const recorder = new AttentionRecorder(cache.db, clock);
    expect(recorder.lastCheckIn()).toBeNull();
    expect(recorder.checkIn()).toBe(now);
    now += 4 * MIN;
    expect(recorder.checkIn()).toBeNull();
    now += MIN;
    expect(recorder.checkIn()).toBe(now);
    expect(new AttentionRecorder(cache.db, clock).lastCheckIn()).toBe(now);
    expect(recorder.range(now - 10 * MIN, now + 1, () => null).checkIns).toHaveLength(2);
  });

  it('drops waits and check-ins older than 90 days on start', () => {
    const recorder = new AttentionRecorder(cache.db, clock);
    recorder.smokeSeed([{ sessionId: 'old', state: 'error', startedAt: now - 100 * DAY, endedAt: now - 95 * DAY }, { sessionId: 'new', state: 'error', startedAt: now - 10 * DAY, endedAt: now - 9 * DAY }], [now - 91 * DAY, now - DAY]);
    const later = new AttentionRecorder(cache.db, clock);
    const { waits: list, checkIns } = later.range(0, now + 1, () => null);
    expect(list.map((w) => w.sessionId)).toEqual(['new']);
    expect(checkIns).toEqual([now - DAY]);
  });

  it('returns the waits that overlap the range, and the smoke seed takes away only its own', () => {
    const recorder = new AttentionRecorder(cache.db, clock);
    recorder.update(waits([['real', { state: 'question', since: now - MIN }]]));
    const clear = recorder.smokeSeed([{ sessionId: 's', state: 'review', startedAt: now - 3 * 60 * MIN, endedAt: now - 2 * 60 * MIN }], [now - 2 * 60 * MIN]);
    expect(recorder.range(now - 150 * MIN, now - 100 * MIN, () => null).waits.map((w) => w.sessionId)).toEqual(['s']);
    expect(recorder.range(now - 90 * MIN, now + 1, () => null).waits.map((w) => w.sessionId)).toEqual(['real']);
    clear();
    expect(recorder.range(0, now + 1, () => null)).toEqual({ waits: [expect.objectContaining({ sessionId: 'real' })], checkIns: [] });
  });
});
