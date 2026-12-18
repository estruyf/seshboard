import { describe, expect, it } from 'vitest';
import { writeCompanionReply, writeSessionUpdate } from '@seshboard/protocol/client';
import type { DisplayItem, RenderItem } from '../transcript/displayItems.ts';
import { chatLayout, headerChips, messageHeaders, overviewRows, reportLine, threadBeside, threadBesideWidth, threadRoomOf, toolSummary, type OverviewRow } from './companionChatLayout.ts';
import { threadMessage } from './companionReplyState.ts';
import { parseCompanionReply } from '@seshboard/protocol/client';
import { aboutJobs, jobsMentioned, jobStarts, jobTags, queuedStarts, QUEUED_JOB } from './companionJobs.ts';
import { seenThrough, trayNews } from '../../state/companionSeen.ts';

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

/** The rows in short: `item:<key>` or `card:<job>`. */
const shape = (rows: OverviewRow[]) => rows.map((r) => (r.kind === 'item' ? `item:${r.item.key}${r.about.length ? `@${r.about.join(',')}` : ''}` : `card:${r.job}`));

function rowsOf(items: RenderItem[], seen: Record<string, number> = {}) {
  const tags = jobTags(items as DisplayItem[], started);
  return overviewRows(items, tags, jobStarts(items as DisplayItem[], tags), seen, new Map(), aboutJobs(items as DisplayItem[], tags, started));
}

describe('overviewRows', () => {
  it('shows no stack when you ask something after seven old jobs, all Done in the sidebar (Nova, 18 December)', () => {
    const HOUR = 3_600_000;
    const now = 10 * 24 * HOUR;
    const old = ['j1', 'j2', 'j3', 'j4', 'j5', 'j6', 'j7'];
    const all = [...old, 'j8'].map((sessionId) => ({ sessionId }));
    // Each old job started days ago and reported back, and you never opened its thread here.
    const items: RenderItem[] = old.flatMap((job, i) => {
      const at = now - (7 - i) * 20 * HOUR;
      return [user(`p-${job}`, `Do ${job}`, at), startCall(`t-${job}`, job, at + 1), update(`u-${job}`, job, `Finished ${job}`, at + HOUR)];
    });
    // Now you ask something, and the companion starts a new job for it.
    items.push(user('ask', 'Can you look at the login page?', now - 1_000), startCall('t-j8', 'j8', now - 900), text('reply', 'Started j8 for it. j1 and j2 are done.', now - 800));
    const tags = jobTags(items as DisplayItem[], all);
    // All seven marked Done in the sidebar after they finished: seen up to then, though the seen map never had them.
    const doneAt = now - 2 * HOUR;
    const seen = seenThrough({ '*': 1 }, old.map((id) => ({ id, doneAt })));
    const rows = overviewRows(items, tags, jobStarts(items as DisplayItem[], tags), seen, new Map(), aboutJobs(items as DisplayItem[], tags, all));
    // The bottom is your message, the new job's card and the companion's answer: nothing about the old jobs.
    expect(shape(rows).slice(-3)).toEqual(['item:ask', 'card:j8', expect.stringMatching(/^item:reply/)]);
    expect(rows.filter((r) => r.kind === 'job-card').map((r) => r.job)).toEqual([...old, 'j8']);
    expect(rows.some((r) => r.kind === 'job-card' && r.fresh)).toBe(false);
    // The tray has nothing new either: the companion's words about j1 and j2 are no news.
    const cards = rows.flatMap((r) => (r.kind === 'job-card' ? [r] : []));
    const looked = cards.map((c) => ({ id: c.job, state: c.job === 'j8' ? ('running' as const) : ('done' as const), lastAt: c.newsAt, doneAt: c.job === 'j8' ? null : doneAt }));
    expect(trayNews(looked, seen).jobs.size).toBe(0);
    // Without the Done, each old job's report would still be news: that is what the stack showed.
    expect(trayNews(looked.map((j) => ({ ...j, doneAt: null })), { '*': 1 }).jobs.size).toBe(7);
  });

  it('counts only a job’s reports as its news, never the companion’s words or yours about it', () => {
    const items = [user('p1', 'Do it', 10), startCall('t1', 'job-a', 11), update('u1', 'job-a', 'Fixed it', 20), text('a1', 'job-a is done.', 30), user('r1', writeCompanionReply({ to: { key: null, who: 'you', job: { sessionId: 'job-a', title: 'job-a' }, excerpt: '' }, text: 'Thanks', overview: true }), 40)];
    const card = rowsOf(items).find((r) => r.kind === 'job-card');
    expect(card).toMatchObject({ newsAt: 20, fresh: true });
    expect(rowsOf(items, { 'job-a': 20 }).find((r) => r.kind === 'job-card')).toMatchObject({ newsAt: 20, fresh: false });
  });

  it('stacks one card per job under the message that started several at once', () => {
    const items = [user('p1', 'Do these three', 10), startCall('t1', 'job-a', 11), startCall('t2', 'job-b', 12), startCall('t3', 'job-c', 13), text('a1', 'Started three.', 14)];
    expect(shape(rowsOf(items))).toEqual(['item:p1', 'card:job-a', 'card:job-b', 'card:job-c', 'item:a1']);
  });

  it('shows a job with no reports yet as a card with no messages, no line and nothing new', () => {
    const rows = rowsOf([user('p1', 'Fix it', 10), startCall('t1', 'job-a', 11)]);
    expect(rows[1]).toMatchObject({ kind: 'job-card', job: 'job-a', count: 0, lastAt: null, fresh: false });
    expect(shape(rows)).toEqual(['item:p1', 'card:job-a']);
  });

  it('updates the card in place on a new report, with NEW while you haven’t seen it, and puts no row in between', () => {
    const items = [user('p1', 'Fix it', 10), startCall('t1', 'job-a', 11), text('a1', 'On it.', 12), user('p2', 'Unrelated question', 20), text('a2', 'Answer.', 21), update('u1', 'job-a', 'Opened PR #212', 30), text('a3', 'It finished.', 31)];
    const rows = rowsOf(items);
    // The report leaves for the card and the job tray; the companion's words about it stay, with the job's chip.
    expect(shape(rows)).toEqual(['item:p1', 'card:job-a', 'item:a1', 'item:p2', 'item:a2', 'item:a3@job-a']);
    expect(rows[1]).toMatchObject({ count: 2, lastAt: 31, fresh: true });
    // Seen up to it: the card is no longer new, where it is.
    const seen = rowsOf(items, { 'job-a': 30 });
    expect(shape(seen)).toEqual(shape(rows));
    expect(seen[1]).toMatchObject({ fresh: false, count: 2 });
  });

  it('shows the progress of several jobs only on their cards, never as lines at the bottom', () => {
    const items = [user('p1', 'Two jobs', 10), startCall('t1', 'job-a', 11), startCall('t2', 'job-b', 12), update('u1', 'job-a', 'First', 20), update('u2', 'job-b', 'B done', 30), update('u3', 'job-a', 'Second', 40), user('p3', 'Later, unrelated', 50)];
    const rows = rowsOf(items);
    expect(shape(rows)).toEqual(['item:p1', 'card:job-a', 'card:job-b', 'item:p3']);
    expect(rows.filter((r) => r.kind === 'job-card').map((r) => [r.job, r.lastAt, r.fresh])).toEqual([
      ['job-a', 40, true],
      ['job-b', 30, true],
    ]);
  });

  it('keeps what you ask the companion about a job, and its answer, in the overview with the job’s chip', () => {
    const job = { sessionId: 'job-a', title: 'job-a' };
    const items = [user('p1', 'Fix it', 10), startCall('t1', 'job-a', 11), user('r1', writeCompanionReply({ to: { key: null, who: 'you', job, excerpt: '' }, text: 'Is this right?' }), 20), text('a1', 'Will do.', 21), user('p2', 'Anything else?', 40)];
    expect(shape(rowsOf(items, { 'job-a': 99 }))).toEqual(['item:p1', 'card:job-a', 'item:r1@job-a', 'item:a1@job-a', 'item:p2']);
  });

  it('gives each job its card when its start_session calls are folded into one run of steps', () => {
    const run: RenderItem = { kind: 'activity', key: 'activity:t1', items: [startCall('t1', 'job-a', 11), startCall('t2', 'job-b', 12), startCall('t3', 'job-c', 13)] };
    const items: RenderItem[] = [user('p1', 'Do these three', 10), run, text('a1', 'Started three.', 14)];
    const starts = new Map([['job-a', 'p1'], ['job-b', 'p1'], ['job-c', 'p1']]);
    expect(shape(overviewRows(items, [null, ['job-a', 'job-b', 'job-c'], null], starts, {}))).toEqual(['item:p1', 'card:job-a', 'card:job-b', 'card:job-c', 'item:a1']);
  });

  it('puts a card where the job’s first item was when its start isn’t in the chat', () => {
    const items = [user('p0', 'Hello', 5), update('u1', 'job-a', 'Done', 10), text('a1', 'It is done.', 11)];
    expect(shape(rowsOf(items, { 'job-a': 11 }))).toEqual(['item:p0', 'card:job-a', 'item:a1@job-a']);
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

  it('takes the update and the message_session call off the overview, and keeps the companion’s words there with the job’s chip', () => {
    const rows = rowsOf(items, { 'job-a': 12 });
    expect(shape(rows)).toEqual(['item:p1', 'card:job-a', 'item:a0', 'item:a1@job-a']);
    const card = rows[1] as Extract<OverviewRow, { kind: 'job-card' }>;
    expect(card).toMatchObject({ fresh: true, lastAt: 105, cardAt: 100 });
  });

  it('takes NEW off the card once it was seen up to its report: the companion’s words are in the overview already', () => {
    expect((rowsOf(items, { 'job-a': 100 })[1] as Extract<OverviewRow, { kind: 'job-card' }>).fresh).toBe(false);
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

  it('asks the companion about its job, quoting nothing: tagged with the job, and in the overview with its chip', () => {
    const job = { sessionId: 'job-a', title: 'job-a' };
    const prompt = threadMessage('Cover the expired token too', job);
    expect(parseCompanionReply(prompt)).toEqual({ to: { key: null, who: 'you', job, excerpt: '' }, text: 'Cover the expired token too' });
    const items = [user('p1', 'Fix it', 10), startCall('t1', 'job-a', 11), user('r1', prompt, 20), text('a1', 'Will do.', 21)];
    expect(jobTags(items as DisplayItem[], started)).toEqual([null, 'job-a', 'job-a', 'job-a']);
    expect(shape(rowsOf(items, { 'job-a': 21 }))).toEqual(['item:p1', 'card:job-a', 'item:r1@job-a', 'item:a1@job-a']);
    expect(threadMessage('/compact', job)).toBe('/compact');
  });
});

describe('a start that waits in the queue', () => {
  it('shows a Queued card in place of its call until it starts, with nothing new', () => {
    const call = { ...(startCall('t1', 'x', 11) as Extract<DisplayItem, { kind: 'tool' }>), result: { text: 'The user allowed it. "Fold the section" waits in the queue: You\'re at your focus limit (3 of 3).', isError: false, truncated: false, images: [], at: null } };
    const items = [user('p1', 'Fold it', 10), call, text('a1', 'Queued.', 12)];
    expect([...queuedStarts(items, started)]).toEqual([['t1', 'Fold the section']]);
    const tags = items.map((item) => (item.key === 't1' ? `${QUEUED_JOB}t1` : null));
    const rows = overviewRows(items, tags, new Map(), {}, new Map([[`${QUEUED_JOB}t1`, 'Fold the section']]));
    expect(shape(rows)).toEqual(['item:p1', `card:${QUEUED_JOB}t1`, 'item:a1']);
    expect(rows[1]).toMatchObject({ queued: 'Fold the section', fresh: false, lastAt: null });
    // Once it started, the job's own card.
    expect(queuedStarts(items, [...started, { sessionId: 'job-q', title: 'Fold the section', startedAt: 20 }]).size).toBe(0);
  });
});

describe('jobsMentioned (board 16)', () => {
  const titled = [
    { sessionId: 'job-a', title: 'Fix login redirect' },
    { sessionId: 'job-b', title: 'Docs for SSO' },
    { sessionId: 'job-c', title: 'Fix' },
  ];
  const call = (key: string, name: string, input: unknown): DisplayItem => ({ kind: 'tool', key, at: null, id: `t-${key}`, name, input, inputTruncated: false, result: { text: 'ok', isError: false, truncated: false, images: [], at: null }, subagent: false });

  it('finds the jobs a message names by title, in the order they started', () => {
    expect(jobsMentioned(text('a1', 'Docs for SSO is done, and fix login redirect needs a test.'), titled)).toEqual(['job-a', 'job-b']);
  });

  it('finds them by id', () => {
    expect(jobsMentioned(text('a1', 'See job-b and job-a.'), titled)).toEqual(['job-a', 'job-b']);
  });

  it('leaves a title that is a common word, and a title inside another word, alone', () => {
    expect(jobsMentioned(text('a1', 'I will fix it.'), titled)).toEqual([]);
    expect(jobsMentioned(text('a1', 'Docs for SSOs'), titled)).toEqual([]);
  });

  it('finds the sessions its tool calls act on', () => {
    expect(jobsMentioned(call('t1', 'mcp__seshboard__message_session', { session: 'job-b', text: 'Go' }), titled)).toEqual(['job-b']);
    const run: RenderItem = { kind: 'activity', key: 'activity:t1', items: [call('t1', 'mcp__seshboard__read_session', { session: 'job-a' }), startCall('t2', 'job-c')] };
    expect(jobsMentioned(run, titled)).toEqual(['job-a', 'job-c']);
  });
});

describe('a companion message about several jobs (board 16)', () => {
  const titled = [
    { sessionId: 'job-a', title: 'Fix login redirect' },
    { sessionId: 'job-b', title: 'Docs for SSO' },
  ];
  const rows = (items: DisplayItem[]) => {
    const tags = jobTags(items, titled);
    return overviewRows(items, tags, jobStarts(items, tags), {}, new Map(), aboutJobs(items, tags, titled));
  };

  it('has no single job, and stays in the overview with an About chip for each', () => {
    const items = [user('p1', 'Both, please', 10), startCall('t1', 'job-a', 11), startCall('t2', 'job-b', 12), update('u1', 'job-a', 'Fixed it', 20), text('a1', 'Fix login redirect is done; Docs for SSO still runs.', 21)];
    expect(jobTags(items, titled)[4]).toBeNull();
    expect(shape(rows(items))).toEqual(['item:p1', 'card:job-a', 'card:job-b', 'item:a1@job-a,job-b']);
  });

  it('keeps a message about exactly one job in the overview too, with one chip, and never the session’s own reports', () => {
    const items = [user('p1', 'Both, please', 10), startCall('t1', 'job-a', 11), startCall('t2', 'job-b', 12), update('u1', 'job-a', 'Fixed it', 20), text('a1', 'That one is done.', 21)];
    const shaped = shape(rows(items));
    expect(shaped).toContain('item:a1@job-a');
    expect(shaped).not.toContain('item:u1');
  });

  it('counts the jobs a turn’s calls act on', () => {
    const msg: DisplayItem = { kind: 'tool', key: 't3', at: 30, id: 't-t3', name: 'mcp__seshboard__message_session', input: { session: 'job-b', text: 'Wait' }, inputTruncated: false, result: { text: 'Sent.', isError: false, truncated: false, images: [], at: null }, subagent: false };
    const items = [user('p1', 'Both, please', 10), startCall('t1', 'job-a', 11), startCall('t2', 'job-b', 12), user('p2', 'Tell B to wait', 29), msg, text('a1', 'Told it.', 31)];
    expect(shape(rows(items)).at(-1)).toBe('item:a1@job-b');
  });
});

describe('the job in a companion message’s header (board 17)', () => {
  const titled = [
    { sessionId: 'job-a', title: 'Fix login redirect' },
    { sessionId: 'job-b', title: 'Docs for SSO' },
  ];
  const rows = (items: DisplayItem[]) => {
    const tags = jobTags(items, titled);
    return overviewRows(items, tags, jobStarts(items, tags), {}, new Map(), aboutJobs(items, tags, titled));
  };

  it('gives a message about one job a header with that job, and a message about none no header', () => {
    const items = [user('p1', 'Fix it', 10), startCall('t1', 'job-a', 11), text('a0', 'On it.', 12), update('u1', 'job-a', 'Fixed', 20), text('a1', 'That one is done.', 21)];
    const headers = messageHeaders(rows(items));
    expect(headers.get('a1')).toEqual({ jobs: ['job-a'], first: true });
    expect(headers.has('a0')).toBe(false);
    expect(headers.has('p1')).toBe(false);
  });

  it('shows two chips for a message about two jobs', () => {
    const items = [user('p1', 'Both', 10), startCall('t1', 'job-a', 11), startCall('t2', 'job-b', 12), text('a1', 'Fix login redirect runs, Docs for SSO too.', 13)];
    expect(messageHeaders(rows(items)).get('a1')).toEqual({ jobs: ['job-a', 'job-b'], first: true });
  });

  it('groups consecutive messages about the same job under one header', () => {
    const items = [user('p1', 'Fix it', 10), startCall('t1', 'job-a', 11), update('u1', 'job-a', 'Fixed', 20), text('a1', 'Done.', 21), text('a2', 'And tested.', 22)];
    const headers = messageHeaders(rows(items));
    expect(headers.get('a1')?.first).toBe(true);
    expect(headers.get('a2')).toEqual({ jobs: ['job-a'], first: false });
  });

  it('starts a new run after another row, or a message about other jobs', () => {
    const header = (key: string, about: string[]): OverviewRow => ({ kind: 'item', item: text(key) as RenderItem, about });
    const you: OverviewRow = { kind: 'item', item: user('p2', 'Thanks') as RenderItem, about: ['job-a'] };
    const headers = messageHeaders([header('a1', ['job-a']), you, header('a2', ['job-a']), header('a3', ['job-a', 'job-b']), header('a4', ['job-a']), { kind: 'job-card', key: 'job-card:job-a', job: 'job-a', count: 0, lastAt: null, cardAt: null, newsAt: null, fresh: false }, header('a5', ['job-a'])]);
    expect(['a1', 'a2', 'a3', 'a4', 'a5'].map((k) => headers.get(k)?.first)).toEqual([true, true, true, true, true]);
  });

  it('shows one chip wide, two narrower, and folds the rest into +n', () => {
    expect(headerChips(['a'])).toEqual({ shown: ['a'], more: [], maxWidth: 360 });
    expect(headerChips(['a', 'b'])).toEqual({ shown: ['a', 'b'], more: [], maxWidth: 260 });
    expect(headerChips(['a', 'b', 'c', 'd'])).toEqual({ shown: ['a', 'b'], more: ['c', 'd'], maxWidth: 260 });
  });
});
