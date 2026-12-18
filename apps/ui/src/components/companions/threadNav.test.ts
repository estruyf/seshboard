import { describe, expect, it } from 'vitest';
import type { JobFilterItem, JobFilterState } from '@seshboard/protocol/client';
import { moveOn, navIds, navPlace, startNav, trayIds } from './threadNav.ts';

const DAY_START = 1_000_000;
const job = (id: string, state: JobFilterState, since: number, startedAt = 0): JobFilterItem => ({ id, title: id, project: 'p', state, at: since, since, startedAt });

describe('trayIds', () => {
  const jobs = [job('r-old', 'review', DAY_START + 10), job('r-new', 'review', DAY_START + 30), job('n-old', 'needs-you', DAY_START + 5), job('n-new', 'needs-you', DAY_START + 50), job('w1', 'running', DAY_START, 1), job('w2', 'running', DAY_START, 2), job('d-today', 'done', DAY_START + 1), job('d-before', 'done', DAY_START - 1)];

  it("lists a state's jobs in the tray's own order", () => {
    // To review: newest first, as the tray shows it; Needs you: longest waiting first; Working: newest started first.
    expect(trayIds(jobs, 'review', DAY_START)).toEqual(['r-new', 'r-old']);
    expect(trayIds(jobs, 'needs-you', DAY_START)).toEqual(['n-old', 'n-new']);
    expect(trayIds(jobs, 'running', DAY_START)).toEqual(['w2', 'w1']);
    expect(trayIds(jobs, 'follow-up', DAY_START)).toEqual([]);
  });

  it("lists Done's earlier jobs after today's, as its fold does", () => {
    expect(trayIds(jobs, 'done', DAY_START)).toEqual(['d-today', 'd-before']);
  });
});

describe('previous and next', () => {
  const nav = startNav('review', ['a', 'b', 'c'], 'b');

  it('says "2 of 3" and the jobs either side', () => {
    expect(navPlace(navIds(nav, ['a', 'b', 'c']), 'b')).toEqual({ index: 2, total: 3, previous: 'a', next: 'c' });
  });

  it('stops at the ends, without wrapping around', () => {
    const ids = navIds(nav, ['a', 'b', 'c']);
    expect(navPlace(ids, 'a')).toMatchObject({ index: 1, previous: null, next: 'b' });
    expect(navPlace(ids, 'c')).toMatchObject({ index: 3, previous: 'b', next: null });
    expect(navPlace(navIds(startNav('review', ['a'], 'a'), ['a']), 'a')).toEqual({ index: 1, total: 1, previous: null, next: null });
  });

  it('keeps a job you read and left one step back, though it left the state', () => {
    // You read a and went on to b: a moved to Done today, and is still Previous.
    expect(navPlace(navIds(nav, ['b', 'c']), 'b')).toEqual({ index: 2, total: 3, previous: 'a', next: 'c' });
  });

  it("puts a job that came in meanwhile at its place in the tray's order", () => {
    // Newest first: a new job to review goes first; one between two the run holds goes between them.
    expect(navIds(nav, ['new', 'a', 'b', 'c'])).toEqual(['new', 'a', 'b', 'c']);
    expect(navIds(nav, ['a', 'mid', 'b', 'c'])).toEqual(['a', 'mid', 'b', 'c']);
    // Oldest first (Needs you): it goes last.
    expect(navIds(startNav('needs-you', ['a', 'b'], 'a'), ['a', 'b', 'later'])).toEqual(['a', 'b', 'later']);
  });

  it('drops a job that is gone', () => {
    expect(navIds(nav, ['a', 'c'], (id) => id !== 'b')).toEqual(['a', 'c']);
  });

  it('holds the opened job even when the tray does not list it', () => {
    expect(startNav('done', ['x'], 'old').ids).toEqual(['x', 'old']);
  });
});

describe('Done moves on', () => {
  it('opens the next job in that state, and sets the done one aside', () => {
    const { nav, open } = moveOn(startNav('review', ['a', 'b', 'c'], 'a'), 'a', ['a', 'b', 'c']);
    expect(open).toBe('b');
    expect(nav.ids).toEqual(['b', 'c']);
    // Still unread (Review later), it doesn't come back into the run.
    expect(navIds(nav, ['a', 'b', 'c'])).toEqual(['b', 'c']);
  });

  it('goes through them one by one, then closes when none is left', () => {
    let nav = startNav('review', ['a', 'b'], 'a');
    let step = moveOn(nav, 'a', ['a', 'b']);
    expect(step.open).toBe('b');
    nav = step.nav;
    step = moveOn(nav, 'b', ['b']);
    expect(step.open).toBeNull();
    expect(step.nav.ids).toEqual([]);
  });

  it('opens the nearest one before when it was the last', () => {
    expect(moveOn(startNav('follow-up', ['a', 'b', 'c'], 'c'), 'c', ['a', 'b', 'c']).open).toBe('b');
  });

  it('skips a job that already left the state, and never skips one that came in meanwhile', () => {
    // a was read and left To review; c came in after you opened b (newest first, so before a).
    const nav = startNav('review', ['a', 'b'], 'a');
    expect(moveOn(nav, 'b', ['c', 'b']).open).toBe('c');
    expect(moveOn(startNav('review', ['b', 'a'], 'b'), 'b', ['b']).open).toBeNull();
    // Oldest first: the newcomer is after it, so it is next.
    expect(moveOn(startNav('needs-you', ['a'], 'a'), 'a', ['a', 'new']).open).toBe('new');
  });
});
