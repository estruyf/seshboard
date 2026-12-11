import { describe, expect, it } from 'vitest';
import { fitFilterChips, jobFilterRow, liveFilterJobs, type JobFilterItem, type JobFilterState } from './companionJobFilter.ts';
import { compareInGroup, compareJobStart, enteredGroup, inJobOrder, type GroupEntries } from './companionJobOrder.ts';
import { companionPanel, type PanelStatus } from './companionPanel.ts';

/*
 * A companion's jobs keep their order while they work: Running by start, Needs you and To review by when the job
 * entered the group (oldest first), Done today newest finished first. The panel's groups, the job bar's chips and its
 * "+N" agree.
 */

const now = new Date(2026, 11, 10, 15, 0).getTime();
const t = (minutes: number) => new Date(2026, 11, 10, 9, 0).getTime() + minutes * 60_000;

/** Three jobs started a minute apart. */
const started = [
  { sessionId: 'a', title: 'Reply to jobs from overview', projectRoot: '/p', startedAt: t(1) },
  { sessionId: 'b', title: 'Answer session questions', projectRoot: '/p', startedAt: t(2) },
  { sessionId: 'c', title: 'Companion overview: queued jobs', projectRoot: '/p', startedAt: t(3) },
];

const stateOf = (st: PanelStatus | undefined, pending = false): JobFilterState =>
  st === 'needs-you' || st === 'error' ? 'needs-you' : st === 'running' || st === 'background' ? 'running' : st === 'unread' ? 'review' : pending ? 'follow-up' : 'done';

/** The panel and the chips for these states and last activities, as the app builds them, sharing `entries`. `pending`: read jobs with work still pending. */
function world(status: Record<string, PanelStatus>, activity: Record<string, number>, entries: GroupEntries = new Map(), list = started, pending: ReadonlySet<string> = new Set()) {
  const panelEntries = new Map(entries);
  const panel = companionPanel({ sessionId: 'chat', started: list }, (id) => status[id], (id) => activity[id] ?? null, [], now, (id) => (pending.has(id) ? 'follow-up' : null), panelEntries);
  const jobs: JobFilterItem[] = list.map((s) => {
    const state = stateOf(status[s.sessionId], pending.has(s.sessionId));
    const at = activity[s.sessionId] ?? s.startedAt;
    return { id: s.sessionId, title: s.title, project: 'p', state, at, startedAt: s.startedAt, since: enteredGroup(entries, s.sessionId, state, at) };
  });
  return { panel, chips: liveFilterJobs(jobs).map((j) => j.id), jobs };
}

const ids = (list: ReadonlyArray<{ sessionId: string }>) => list.map((s) => s.sessionId);
const running: Record<string, PanelStatus> = { a: 'running', b: 'running', c: 'running' };

describe('the jobs’ order', () => {
  it('runs by start, newest first, and the same start by id', () => {
    expect([{ id: 'x', startedAt: 1 }, { id: 'z', startedAt: 2 }, { id: 'y', startedAt: 2 }].sort(compareJobStart).map((j) => j.id)).toEqual(['y', 'z', 'x']);
    expect(inJobOrder(started, (s) => ({ id: s.sessionId, startedAt: s.startedAt })).map((s) => s.sessionId)).toEqual(['c', 'b', 'a']);
  });

  it('queues Needs you and To review oldest first, and puts the newest finished first in Done', () => {
    const one = { id: 'one', startedAt: 9, since: 1 };
    const two = { id: 'two', startedAt: 1, since: 2 };
    expect(compareInGroup('needs-you', one, two)).toBeLessThan(0);
    expect(compareInGroup('review', one, two)).toBeLessThan(0);
    expect(compareInGroup('done', one, two)).toBeGreaterThan(0);
    expect(compareInGroup('running', one, two)).toBeLessThan(0);
  });

  it('keeps a running job in place when it gets new activity', () => {
    const before = world(running, { a: t(10), b: t(11), c: t(12) });
    // New output on the last row (started first): by its last activity it would jump to the top.
    const after = world(running, { a: t(30), b: t(11), c: t(12) });
    expect(ids(before.panel.running)).toEqual(['c', 'b', 'a']);
    expect(ids(after.panel.running)).toEqual(ids(before.panel.running));
    expect(after.chips).toEqual(before.chips);
  });

  it('pins when a job entered To review, so later activity there does not move it', () => {
    const entries: GroupEntries = new Map();
    const review: Record<string, PanelStatus> = { a: 'unread', b: 'unread', c: 'unread' };
    const first = world(review, { a: t(20), b: t(10), c: t(30) }, entries);
    expect(ids(first.panel.toReview)).toEqual(['b', 'a', 'c']);
    // b changes (it is read and marked unread again, a late write): it keeps its place.
    const later = world(review, { a: t(20), b: t(40), c: t(30) }, entries);
    expect(ids(later.panel.toReview)).toEqual(['b', 'a', 'c']);
    expect(later.chips).toEqual(['b', 'a', 'c']);
  });

  it('puts a new running job first, and a new waiting one last in its queue', () => {
    const entries: GroupEntries = new Map();
    world({ a: 'needs-you', b: 'running', c: 'running' }, { a: t(10) }, entries);
    const more = [...started, { sessionId: 'd', title: 'To review step', projectRoot: '/p', startedAt: t(4) }, { sessionId: 'e', title: 'Late question', projectRoot: '/p', startedAt: t(0) }];
    const { panel } = world({ a: 'needs-you', b: 'running', c: 'running', d: 'running', e: 'needs-you' }, { a: t(10), e: t(50) }, entries, more);
    expect(ids(panel.running)).toEqual(['d', 'c', 'b']);
    expect(ids(panel.needs)).toEqual(['a', 'e']);
  });

  it('moves a job only when it changes group, to its place there', () => {
    const entries: GroupEntries = new Map();
    world(running, { a: t(10), b: t(11), c: t(12) }, entries);
    // c asks, then a finishes: each enters its group when it moves, at its activity then.
    const moved = world({ a: 'unread', b: 'running', c: 'needs-you' }, { a: t(50), b: t(11), c: t(40) }, entries);
    expect(ids(moved.panel.needs)).toEqual(['c']);
    expect(ids(moved.panel.toReview)).toEqual(['a']);
    expect(ids(moved.panel.running)).toEqual(['b']);
    expect(moved.chips).toEqual(['c', 'a', 'b']);
    // Done today: the newest finished first.
    const done = world({ a: 'idle', b: 'idle', c: 'idle' }, { a: t(90), b: t(60), c: t(70) }, entries);
    expect(ids(done.panel.doneToday)).toEqual(['a', 'c', 'b']);
  });

  it('gives the chips the panel’s order: Needs you, To review, then Working', () => {
    const { panel, chips } = world({ a: 'running', b: 'needs-you', c: 'unread' }, { a: t(99), b: t(5), c: t(6) });
    expect(chips).toEqual([...ids(panel.needs), ...ids(panel.toReview), ...ids(panel.running)]);
    expect(chips).toEqual(['b', 'c', 'a']);
  });

  it('gives the chips the panel’s order with To follow up: Needs you, To review, To follow up, then Working', () => {
    const { panel, chips } = world({ a: 'idle', b: 'running', c: 'unread' }, { a: t(5), b: t(99), c: t(6) }, new Map(), started, new Set(['a']));
    expect(ids(panel.toFollowUp)).toEqual(['a']);
    expect(chips).toEqual([...ids(panel.needs), ...ids(panel.toReview), ...ids(panel.toFollowUp), ...ids(panel.running)]);
    expect(chips).toEqual(['c', 'a', 'b']);
  });

  it('queues To follow up oldest first, pinned when each job entered it', () => {
    const entries: GroupEntries = new Map();
    const pending = new Set(['a', 'b', 'c']);
    const first = world({ a: 'idle', b: 'idle', c: 'idle' }, { a: t(20), b: t(10), c: t(30) }, entries, started, pending);
    expect(ids(first.panel.toFollowUp)).toEqual(['b', 'a', 'c']);
    // A commit in b later doesn't move it while it stays there.
    const later = world({ a: 'idle', b: 'idle', c: 'idle' }, { a: t(20), b: t(40), c: t(30) }, entries, started, pending);
    expect(ids(later.panel.toFollowUp)).toEqual(['b', 'a', 'c']);
  });

  it('keeps the same jobs in "+N" while they work', () => {
    const layout = { width: 300, gap: 4, all: 40, more: 36 };
    const widths = [200, 200, 200];
    const before = world(running, { a: t(10), b: t(11), c: t(12) });
    const after = world(running, { a: t(40), b: t(11), c: t(12) });
    const fits = fitFilterChips(widths, layout);
    const rowBefore = jobFilterRow(before.jobs, null, fits);
    const rowAfter = jobFilterRow(after.jobs, null, fits);
    expect(rowBefore.more).toBe(1);
    expect(rowAfter.chips.map((j) => j.id)).toEqual(rowBefore.chips.map((j) => j.id));
    expect(rowAfter.chips.map((j) => j.id)).toEqual(['c', 'b']);
    expect(rowAfter.more).toBe(rowBefore.more);
  });
});
