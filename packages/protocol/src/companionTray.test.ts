import { describe, expect, it } from 'vitest';
import type { JobFilterItem, JobFilterState } from './companionJobFilter.ts';
import { laterLabel, settledChoice, trayButtons, trayCounts, trayGroups, trayHeight, trayView, type TrayQuestion, type TrayState } from './companionTray.ts';

const job = (id: string, state: JobFilterState, since: number, startedAt = since): JobFilterItem => ({ id, title: id, project: 'acme', state, at: since, since, startedAt });
const question = (id: string, askedAt: number, later = false): TrayQuestion => ({ id, askedAt, ...(later ? { later } : {}) });
const ids = (cards: ReadonlyArray<{ kind: string; job?: { id: string }; question?: { id: string } }>) => cards.map((c) => (c.kind === 'job' ? c.job!.id : `q:${c.question!.id}`));
const counts = (partial: Partial<Record<TrayState, number>>): Record<TrayState, number> => ({ 'needs-you': 0, running: 0, review: 0, 'follow-up': 0, done: 0, ...partial });

const DAY = 1_000;

describe('trayGroups: the order per state', () => {
  const jobs = [
    job('ask-old', 'needs-you', 1_010),
    job('ask-new', 'needs-you', 1_030),
    job('run-old', 'running', 1_000, 900),
    job('run-new', 'running', 1_100, 950),
    job('rev-old', 'review', 1_005),
    job('rev-new', 'review', 1_050),
    job('fu', 'follow-up', 1_040),
    job('done-today', 'done', 1_060),
    job('done-earlier', 'done', 500),
    job('done-older', 'done', 400),
  ];

  it('puts the longest waiting on top of Needs you, questions among the jobs by when they were asked', () => {
    const groups = trayGroups(jobs, [question('q1', 1_020), question('q2', 1_005)], DAY);
    expect(ids(groups.cards['needs-you'])).toEqual(['q:q2', 'ask-old', 'q:q1', 'ask-new']);
  });

  it('keeps Working in start order, newest first, and the rest newest first', () => {
    const groups = trayGroups(jobs, [], DAY);
    expect(ids(groups.cards.running)).toEqual(['run-new', 'run-old']);
    expect(ids(groups.cards.review)).toEqual(['rev-new', 'rev-old']);
    expect(ids(groups.cards['follow-up'])).toEqual(['fu']);
  });

  it('lists today’s Done and keeps the rest for Earlier, newest first', () => {
    const groups = trayGroups(jobs, [], DAY);
    expect(ids(groups.cards.done)).toEqual(['done-today']);
    expect(groups.earlier.map((j) => j.id)).toEqual(['done-earlier', 'done-older']);
  });

  it('moves a question put off with Not now under Later', () => {
    const groups = trayGroups([], [question('q1', 10, true), question('q2', 20)], DAY);
    expect(ids(groups.cards['needs-you'])).toEqual(['q:q2']);
    expect(groups.later.map((q) => q.id)).toEqual(['q1']);
  });
});

describe('trayCounts and the row', () => {
  it('counts each state, Needs you with its questions (not the ones put off) and Done with today’s only', () => {
    const groups = trayGroups([job('a', 'needs-you', 1_100), job('b', 'running', 1_100), job('c', 'done', 1_100), job('d', 'done', 10)], [question('q', 1_200), question('l', 1_300, true)], DAY);
    expect(trayCounts(groups)).toEqual(counts({ 'needs-you': 2, running: 1, done: 1 }));
  });

  it('counts nothing for questions that are all put off, and says what their line holds', () => {
    expect(trayCounts(trayGroups([], [question('a', 1, true), question('b', 2, true)], DAY))).toEqual(counts({}));
    expect([laterLabel(1), laterLabel(3)]).toEqual(['1 question for later', '3 questions for later']);
  });

  it('hides To follow up while it is empty, and only it', () => {
    expect(trayButtons(counts({}))).toEqual(['needs-you', 'running', 'review', 'done']);
    expect(trayButtons(counts({ 'follow-up': 1 }))).toEqual(['needs-you', 'running', 'review', 'follow-up', 'done']);
  });
});

describe('trayView: the default state and folding', () => {
  it('opens on Needs you when anything needs you', () => {
    expect(trayView(null, counts({ 'needs-you': 1, running: 2 }))).toEqual({ open: true, state: 'needs-you' });
  });

  it('folds to its state row when nothing needs you, on the first state with jobs', () => {
    expect(trayView(null, counts({ running: 2, done: 1 }))).toEqual({ open: false, state: 'running' });
  });

  it('keeps what you picked', () => {
    expect(trayView({ open: false, state: 'needs-you', needsYou: 1 }, counts({ 'needs-you': 1 }))).toEqual({ open: false, state: 'needs-you' });
    expect(trayView({ open: true, state: 'review', needsYou: 1 }, counts({ 'needs-you': 1, review: 2 }))).toEqual({ open: true, state: 'review' });
  });

  it('opens on Needs you again when something new needs you', () => {
    expect(trayView({ open: false, state: 'done', needsYou: 0 }, counts({ 'needs-you': 1 }))).toEqual({ open: true, state: 'needs-you' });
  });

  it('opens for the next question after one was put off or answered', () => {
    const folded = { open: false, state: 'needs-you' as const, needsYou: 1 };
    expect(settledChoice(folded, counts({ 'needs-you': 1 }))).toBeNull();
    expect(settledChoice(null, counts({}))).toBeNull();
    const settled = settledChoice(folded, counts({}));
    expect(settled).toEqual({ ...folded, needsYou: 0 });
    expect(trayView(settled, counts({ 'needs-you': 1 }))).toEqual({ open: true, state: 'needs-you' });
  });

  it('leaves To follow up once it empties', () => {
    expect(trayView({ open: true, state: 'follow-up', needsYou: 0 }, counts({ done: 2 }))).toEqual({ open: true, state: 'done' });
  });
});

describe('trayHeight', () => {
  const ROW = 60;

  it('is one row for one card', () => {
    expect(trayHeight(counts({ 'needs-you': 1 }), ROW)).toBe(60);
  });

  it('is as tall as the biggest state, whichever is picked', () => {
    // Needs you has 1, In review 3: the same height on both, so switching never jumps.
    expect(trayHeight(counts({ 'needs-you': 1, review: 3 }), ROW)).toBe(180);
  });

  it('stops at three rows: seven cards scroll inside', () => {
    expect(trayHeight(counts({ running: 7 }), ROW)).toBe(180);
    expect(trayHeight(counts({ running: 7 }), ROW, 2)).toBe(120);
  });

  it('changes only when the counts change', () => {
    const before = trayHeight(counts({ 'needs-you': 1, running: 2 }), ROW);
    expect(before).toBe(120);
    // A job finishes: Working loses one, Done gains one; the biggest is still 1… then a new job starts.
    expect(trayHeight(counts({ 'needs-you': 1, running: 1, done: 1 }), ROW)).toBe(60);
    expect(trayHeight(counts({ 'needs-you': 1, running: 2, done: 1 }), ROW)).toBe(before);
  });

  it('is 0 when nothing has a card', () => {
    expect(trayHeight(counts({}), ROW)).toBe(0);
  });
});
