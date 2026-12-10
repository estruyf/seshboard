import { describe, expect, it } from 'vitest';
import { writeCompanionReply, writeSessionUpdate } from '@seshboard/protocol/client';
import type { DisplayItem, RenderItem } from '../transcript/displayItems.ts';
import { chatLayout, overviewRows, reportLine, threadBeside, threadBesideWidth, threadRoomOf, toolSummary, type OverviewRow } from './companionChatLayout.ts';
import { threadMessage } from './companionReplyState.ts';
import { parseCompanionReply } from '@seshboard/protocol/client';
import { jobStarts, jobTags, queuedStarts, QUEUED_JOB } from './companionJobs.ts';

const started = [{ sessionId: 'job-a' }, { sessionId: 'job-b' }, { sessionId: 'job-c' }];

const user = (key: string, text: string, at: number | null = null): DisplayItem => ({ kind: 'user', key, at, text, images: [], subagent: false });
const text = (key: string, value = 'Noted.', at: number | null = null): DisplayItem => ({ kind: 'text', key, at, text: value, subagent: false });
const startCall = (key: string, sessionId: string, at: number | null = null): DisplayItem => ({
  kind: 'tool',
  key,
  at,
  id: `t-${key}`,
  name: 'mcp__seshboard__start_session',
  input: { title: sessionId },
  inputTruncated: false,
  result: { text: `Started "${sessionId}" in acme as session ${sessionId}, in its own worktree.`, isError: false, truncated: false, images: [], at: null },
  subagent: false,
});
const update = (key: string, sessionId: string, did: string, at: number) => user(key, writeSessionUpdate({ sessionId, title: sessionId, end: 'finished', did: [did], need: null, pr: null }), at);

/** The rows in short: `item:<key>`, `card:<job>` or `echo:<job>`. */
const shape = (rows: OverviewRow[]) => rows.map((r) => (r.kind === 'item' ? `item:${r.item.key}${r.job ? `@${r.job}` : ''}` : r.kind === 'job-card' ? `card:${r.job}` : `echo:${r.job}`));

function rowsOf(items: RenderItem[], seen: Record<string, number> = {}, now = 1_000) {
  const tags = jobTags(items as DisplayItem[], started);
  return overviewRows(items, tags, jobStarts(items as DisplayItem[], tags), seen, now);
}

describe('overviewRows', () => {
  it('stacks one card per job under the message that started several at once', () => {
    const items = [user('p1', 'Do these three', 10), startCall('t1', 'job-a', 11), startCall('t2', 'job-b', 12), startCall('t3', 'job-c', 13), text('a1', 'Started three.', 14)];
    expect(shape(rowsOf(items))).toEqual(['item:p1', 'card:job-a', 'card:job-b', 'card:job-c', 'item:a1']);
  });

  it('shows a job with no reports yet as a card with no messages, no line and nothing new', () => {
    const rows = rowsOf([user('p1', 'Fix it', 10), startCall('t1', 'job-a', 11)]);
    expect(rows[1]).toMatchObject({ kind: 'job-card', job: 'job-a', count: 0, latest: null, lastAt: null, fresh: false });
    expect(shape(rows)).toEqual(['item:p1', 'card:job-a']);
  });

  it('updates the card in place on a new report and puts an echo at the bottom while you haven’t seen it', () => {
    const items = [user('p1', 'Fix it', 10), startCall('t1', 'job-a', 11), text('a1', 'On it.', 12), user('p2', 'Unrelated question', 20), text('a2', 'Answer.', 21), update('u1', 'job-a', 'Opened PR #212', 30), text('a3', 'It finished.', 31)];
    const rows = rowsOf(items, {}, 90);
    expect(shape(rows)).toEqual(['item:p1', 'card:job-a', 'item:a1', 'item:p2', 'item:a2', 'echo:job-a']);
    expect(rows[1]).toMatchObject({ count: 2, latest: 'Opened PR #212', lastAt: 31, fresh: true });
    expect(rows.at(-1)).toMatchObject({ kind: 'job-echo', line: 'It finished.', at: 31, age: 59 });
    // Seen up to it: the echo goes and the card is no longer new, where it is.
    const seen = rowsOf(items, { 'job-a': 31 });
    expect(shape(seen)).toEqual(['item:p1', 'card:job-a', 'item:a1', 'item:p2', 'item:a2']);
    expect(seen[1]).toMatchObject({ fresh: false, count: 2 });
  });

  it('keeps only the latest echo of a job, at the time it came', () => {
    const items = [user('p1', 'Two jobs', 10), startCall('t1', 'job-a', 11), startCall('t2', 'job-b', 12), update('u1', 'job-a', 'First', 20), update('u2', 'job-b', 'B done', 30), update('u3', 'job-a', 'Second', 40), user('p3', 'Later, unrelated', 50)];
    const rows = rowsOf(items);
    expect(shape(rows)).toEqual(['item:p1', 'card:job-a', 'card:job-b', 'echo:job-b', 'echo:job-a', 'item:p3']);
    expect(rows.find((r) => r.kind === 'job-echo' && r.job === 'job-a')).toMatchObject({ line: 'Second', at: 40 });
  });

  it('keeps untagged items, and a message also posted from a thread with its job', () => {
    const job = { sessionId: 'job-a', title: 'job-a' };
    const items = [user('p1', 'Fix it', 10), startCall('t1', 'job-a', 11), user('r1', writeCompanionReply({ to: { key: null, who: 'you', job, excerpt: '' }, text: 'Only in the thread' }), 20), text('a1', 'Will do.', 21), user('r2', writeCompanionReply({ to: { key: null, who: 'you', job, excerpt: '' }, text: 'Here too', overview: true }), 30), user('p2', 'Anything else?', 40)];
    expect(shape(rowsOf(items, { 'job-a': 99 }))).toEqual(['item:p1', 'card:job-a', 'item:r2@job-a', 'item:p2']);
  });

  it('gives each job its card when its start_session calls are folded into one run of steps', () => {
    const run: RenderItem = { kind: 'activity', key: 'activity:t1', items: [startCall('t1', 'job-a', 11), startCall('t2', 'job-b', 12), startCall('t3', 'job-c', 13)] };
    const items: RenderItem[] = [user('p1', 'Do these three', 10), run, text('a1', 'Started three.', 14)];
    const starts = new Map([['job-a', 'p1'], ['job-b', 'p1'], ['job-c', 'p1']]);
    expect(shape(overviewRows(items, [null, ['job-a', 'job-b', 'job-c'], null], starts, {}, 0))).toEqual(['item:p1', 'card:job-a', 'card:job-b', 'card:job-c', 'item:a1']);
  });

  it('puts a card where the job’s first item was when its start isn’t in the chat', () => {
    const items = [user('p0', 'Hello', 5), update('u1', 'job-a', 'Done', 10), text('a1', 'It is done.', 11)];
    expect(shape(rowsOf(items, { 'job-a': 11 }))).toEqual(['item:p0', 'card:job-a']);
  });
});

describe('a report the companion passes on (Nova, 10 December)', () => {
  const messageCall = (key: string, sessionId: string, at: number): DisplayItem => ({
    kind: 'tool',
    key,
    at,
    id: `t-${key}`,
    name: 'mcp__seshboard__message_session',
    input: { session: sessionId, text: 'Reply in short', wait: true },
    inputTruncated: false,
    result: { text: 'It finished its turn.', isError: false, truncated: false, images: [], at: null },
    subagent: false,
  });
  const items = [user('p1', 'Fix it', 10), startCall('t1', 'job-a', 11), text('a0', 'Started.', 12), update('u1', 'job-a', 'Saved', 100), messageCall('t2', 'job-a', 101), text('a1', 'Editing a schedule now saves it, and nothing starts.\nMore.', 105)];

  it('moves the update, the message_session call and the reply to the thread, and echoes the reply at the bottom', () => {
    const rows = rowsOf(items, { 'job-a': 12 });
    expect(shape(rows)).toEqual(['item:p1', 'card:job-a', 'item:a0', 'echo:job-a']);
    const echo = rows.at(-1) as Extract<OverviewRow, { kind: 'job-echo' }>;
    expect(echo.line).toBe('Editing a schedule now saves it, and nothing starts.');
    const card = rows[1] as Extract<OverviewRow, { kind: 'job-card' }>;
    expect(card).toMatchObject({ fresh: true, lastAt: 105, cardAt: 100, latest: 'Saved' });
  });

  it('keeps the echo when the card was seen in view up to its report, until the reply is seen', () => {
    // A card in view marks the job seen up to `cardAt` (the report it shows), never the companion’s reply.
    expect(shape(rowsOf(items, { 'job-a': 100 })).at(-1)).toBe('echo:job-a');
    expect(shape(rowsOf(items, { 'job-a': 105 })).at(-1)).toBe('item:a0');
  });
});

describe('the thread’s layout', () => {
  it('puts yours on the right, reports as cards and the companion on the left with its head once per run, without job tags', () => {
    const items = [user('p1', 'Go'), update('u1', 'job-a', 'Done', 1), text('a1'), text('a2'), user('p2', 'Thanks')];
    const rows = chatLayout(items, () => 'job-a', true);
    expect(rows.map((r) => r.side)).toEqual(['you', 'update', 'companion', 'companion', 'you']);
    expect(rows.map((r) => r.head)).toEqual([false, false, true, false, false]);
    expect(rows.every((r) => r.job === null)).toBe(true);
    expect(chatLayout(items, () => 'job-a', false)[2]!.job).toBe('job-a');
  });

  it('says a report’s first line and a run of tools in short', () => {
    expect(reportLine(update('u1', 'job-a', 'Opened PR #212', 1))).toBe('Opened PR #212');
    expect(reportLine(user('p', 'Hi'))).toBeNull();
    expect(toolSummary(['mcp__seshboard__start_session'])).toBe('start_session');
    expect(toolSummary(['Read', 'Edit'])).toBe('2 tools');
  });
});

describe('a job’s thread', () => {
  it('opens beside the overview with room for both, and in its place under 1000px', () => {
    expect(threadBeside(1280)).toBe(true);
    expect(threadBeside(1000)).toBe(true);
    expect(threadBeside(999)).toBe(false);
    expect(threadBeside(null)).toBe(true);
  });

  it('counts a panel the rail of tools opened, and only what sits beside the chat', () => {
    // A 1280px window, the sidebar open: a body of about 1060px beside the rail, with and without a 420px panel.
    expect(threadBeside(threadRoomOf(1060, threadBesideWidth([])))).toBe(true);
    expect(threadBeside(threadRoomOf(1060, threadBesideWidth([420])))).toBe(false);
    expect(threadRoomOf(null, 420)).toBeNull();
    expect(threadRoomOf(300, 420)).toBe(0);
  });

  it('sends a message about its job, quoting nothing, so the chat tags it with the job', () => {
    const job = { sessionId: 'job-a', title: 'job-a' };
    const prompt = threadMessage('Cover the expired token too', job);
    expect(parseCompanionReply(prompt)).toEqual({ to: { key: null, who: 'you', job, excerpt: '' }, text: 'Cover the expired token too' });
    const items = [user('p1', 'Fix it', 10), startCall('t1', 'job-a', 11), user('r1', prompt, 20), text('a1', 'Will do.', 21)];
    expect(jobTags(items as DisplayItem[], started)).toEqual([null, 'job-a', 'job-a', 'job-a']);
    expect(shape(rowsOf(items, { 'job-a': 21 }))).toEqual(['item:p1', 'card:job-a']);
    expect(threadMessage('/compact', job)).toBe('/compact');
  });

  it('with Also post, one message that shows in the thread and in the overview', () => {
    const job = { sessionId: 'job-a', title: 'job-a' };
    const prompt = threadMessage('Ship it', job, true);
    const items = [user('p1', 'Fix it', 10), startCall('t1', 'job-a', 11), user('r1', prompt, 20)];
    const tags = jobTags(items as DisplayItem[], started);
    expect(tags[2]).toBe('job-a');
    // One item (sent once): in the overview with its job's tag, and in the thread as one of the job's items.
    expect(shape(rowsOf(items, { 'job-a': 20 }))).toEqual(['item:p1', 'card:job-a', 'item:r1@job-a']);
    expect(items.filter((_, i) => tags[i] === 'job-a').map((i) => i.key)).toEqual(['t1', 'r1']);
  });
});

describe('a start that waits in the queue', () => {
  it('shows a Queued card in place of its call until it starts, with nothing new and no echo', () => {
    const call = { ...(startCall('t1', 'x', 11) as Extract<DisplayItem, { kind: 'tool' }>), result: { text: 'The user allowed it. "Fold the section" waits in the queue: You\'re at your focus limit (3 of 3).', isError: false, truncated: false, images: [], at: null } };
    const items = [user('p1', 'Fold it', 10), call, text('a1', 'Queued.', 12)];
    expect([...queuedStarts(items, started)]).toEqual([['t1', 'Fold the section']]);
    const tags = items.map((item) => (item.key === 't1' ? `${QUEUED_JOB}t1` : null));
    const rows = overviewRows(items, tags, new Map(), {}, 1_000, new Map([[`${QUEUED_JOB}t1`, 'Fold the section']]));
    expect(shape(rows)).toEqual(['item:p1', `card:${QUEUED_JOB}t1`, 'item:a1']);
    expect(rows[1]).toMatchObject({ queued: 'Fold the section', fresh: false, lastAt: null });
    // Once it started, the job's own card.
    expect(queuedStarts(items, [...started, { sessionId: 'job-q', title: 'Fold the section', startedAt: 20 }]).size).toBe(0);
  });
});
