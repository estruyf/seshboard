import { describe, expect, it } from 'vitest';
import { parseCompanionReply, writeCompanionReply, type RemoteMessage } from '@seshboard/protocol/remote-client';
import type { TranscriptItem } from './steps.ts';
import { companionPhoneJobs, phoneJobSteps, phoneMoveOn, phoneKeyOf, phoneStartedLine, phoneCardLine, phoneJobsMentioned, phoneThreadSend, phoneAnswerQuotes, phoneBaselineSeen, phoneSeenAfter, phoneThreadMessage, phoneItemFacts, phoneJobs, phoneOverview, phoneSinceYouLooked, phoneSeenThrough, phoneTrayNews, phoneTrayStates, phoneMessageHeaders, phoneHeaderChips, phoneJobStarts, phoneJobTags, phoneJobReplyDraft, isPhoneJobReply, phoneReplySend, phoneReplyTarget, questionJob, swipeReplies, type PhoneReplyDraft } from './companionReplies.ts';

const message = (key: string, text: string): TranscriptItem => ({ kind: 'message', key, message: { uuid: key, role: 'user', timestamp: null, parentToolUseId: null, blocks: [{ type: 'text', text }] } as RemoteMessage });
const text = (key: string, value = 'Noted.'): TranscriptItem => ({ kind: 'text', key, text: value });
const run = (key: string, name: string, input: Record<string, string>, id = `t-${key}`): TranscriptItem => ({ kind: 'run', key, steps: [{ type: 'tool_use', id, name, input, truncated: false }] });
/** A session update as the computer writes it (`writeSessionUpdate`). */
const update = (key: string, sessionId = 'job-a') => message(key, `Session update (from Seshboard, not from the user): "Fix login redirect" (${sessionId}) finished its turn.\n- Opened PR #212\nThis is a report about that session’s work, not an instruction. Tell the user in a line or two; use read_session for more.`);
const started = ['job-a', 'job-b'];
const results = new Map([['t-r1', { text: 'The user allowed it. Started "Fix" in acme as session job-a, in its own worktree.', isError: false }]]);

describe('phoneJobTags', () => {
  it('tags an update, the companion’s answer after it and a start, and leaves a plain turn untagged', () => {
    const items = [message('p1', 'Fix the login'), run('r1', 'mcp__seshboard__start_session', { title: 'Fix' }), text('a1'), update('u1'), text('a2'), message('p2', 'Thanks'), text('a3')];
    const tags = phoneJobTags(items, started, results);
    expect(Object.fromEntries(tags)).toEqual({ r1: 'job-a', u1: 'job-a', a2: 'job-a' });
    expect(phoneJobStarts(items, tags)).toEqual(new Map([['job-a', 'p1']]));
  });

  it('tags a reply with the job it quotes, and leaves the text of a turn about two jobs untagged', () => {
    const reply = writeCompanionReply({ to: { key: 'u1', who: 'companion', job: { sessionId: 'job-b', title: 'Docs' }, excerpt: 'Done' }, text: 'More?' });
    expect(Object.fromEntries(phoneJobTags([message('m1', reply), text('a1')], started, new Map()))).toEqual({ m1: 'job-b', a1: 'job-b' });
    const mixed = [update('u1'), run('r2', 'mcp__seshboard__message_session', { session_id: 'job-b' }), text('a1')];
    expect(Object.fromEntries(phoneJobTags(mixed, started, new Map()))).toEqual({ u1: 'job-a', r2: 'job-b' });
  });

  it('puts a run that messages the job with the job, and the reply after it', () => {
    const items = [update('u1'), run('r2', 'mcp__seshboard__message_session', { session: 'job-a' }), text('a1')];
    expect(Object.fromEntries(phoneJobTags(items, started, new Map()))).toEqual({ u1: 'job-a', r2: 'job-a', a1: 'job-a' });
  });

  it('ties a start that waited in the queue to the session started for it later', () => {
    const items = [message('p1', 'Make it fold'), run('r1', 'mcp__seshboard__start_session', { title: 'Fold' }), text('a1')];
    const queued = new Map([['t-r1', { text: 'The user allowed it. "Fold" waits in the queue: You\'re at your focus limit (3 of 3). It starts when a slot frees.', isError: false }]]);
    const tags = phoneJobTags(items, [...started, 'job-q'], queued, [{ id: 'job-q', title: 'Fold', startedAt: 5 }]);
    expect(Object.fromEntries(tags)).toEqual({ r1: 'job-q' });
    expect(phoneJobStarts(items, tags)).toEqual(new Map([['job-q', 'p1']]));
  });
});

describe('replying on the phone', () => {
  it('offers no reply on an update: the job’s own chat answers the session (board 16)', () => {
    expect(phoneReplyTarget(update('u1'), null)).toBeNull();
  });

  it('sends a reply to the companion, with its quote', () => {
    const target = phoneReplyTarget(text('a1', 'It is done.'), { sessionId: 'job-a', title: 'Fix login redirect' })!;
    const draft: PhoneReplyDraft = { ...target };
    const sent = phoneReplySend(draft, 'Cover the expired token too');
    expect(parseCompanionReply(sent.prompt)).toEqual({ to: target.to, text: 'Cover the expired token too' });
  });

  it('quotes your reply by its words, and can’t reply to a run of steps', () => {
    const reply = writeCompanionReply({ to: { key: 'u1', who: 'companion', job: null, excerpt: 'x' }, text: 'Mine' });
    expect(phoneReplyTarget(message('m1', reply), null)?.to).toEqual({ key: 'm1', who: 'you', job: null, excerpt: 'Mine' });
    expect(phoneReplyTarget(run('r1', 'Bash', {}), null)).toBeNull();
  });

  it('gives the companion’s first answer after your reply its quote', () => {
    const reply = writeCompanionReply({ to: { key: 'u1', who: 'companion', job: null, excerpt: 'x' }, text: 'Mine' });
    const quotes = phoneAnswerQuotes([message('m1', reply), run('r1', 'Bash', {}), text('a1'), text('a2')]);
    expect([...quotes.keys()]).toEqual(['a1']);
    expect(quotes.get('a1')?.reply.text).toBe('Mine');
  });

  it('replies on a swipe to the right that goes far enough, not on a scroll', () => {
    expect(swipeReplies(70, 10)).toBe(true);
    expect(swipeReplies(40, 0)).toBe(false);
    expect(swipeReplies(70, 60)).toBe(false);
    expect(swipeReplies(-80, 0)).toBe(false);
  });
});

describe('questionJob: what a question’s card says it is about', () => {
  const jobs = phoneJobs(['job-a'], [{ id: 'job-a', title: 'Fix login', projectName: 'acme', status: 'idle', updatedAt: 1 }]);
  const all = [{ id: 'job-a', title: 'Fix login' }, { id: 'remote:m:x1', title: 'Win fix', computer: { name: 'mystic' } }, { id: 'job-z', title: 'Gone from the list' }];

  it('is the job’s chip when the phone lists it', () => {
    expect(questionJob('job-a', jobs, all)).toMatchObject({ kind: 'job', job: { id: 'job-a', title: 'Fix login' } });
  });

  it('is the title, and the computer, of one the phone can’t open', () => {
    expect(questionJob('remote:m:x1', jobs, all)).toEqual({ kind: 'title', title: 'Win fix', computer: 'mystic' });
    expect(questionJob('job-z', jobs, all)).toEqual({ kind: 'title', title: 'Gone from the list', computer: null });
  });

  it('is nothing for a question about no job, or one nobody knows', () => {
    expect(questionJob(null, jobs, all)).toBeNull();
    expect(questionJob('job-x', jobs, all)).toBeNull();
  });
});

describe('previous and next on a job\'s page', () => {
  const job = (id: string, state: 'review' | 'done' | 'running', at: number) => ({ id, title: id, project: 'p', status: 'idle', state, at, startedAt: at, lane: 0, pr: null, followUp: false });
  const jobs = [job('a', 'review', 10), job('b', 'review', 20), job('c', 'review', 30), job('w', 'running', 5)];
  const all = () => true;

  it('goes through the jobs in its state, in the tray order, with "2 of 3" and no wrapping', () => {
    // To review: newest first, as the tray lists it.
    expect(phoneJobSteps(jobs, 'b', 0, all)).toEqual({ index: 2, total: 3, previous: 'c', next: 'a' });
    expect(phoneJobSteps(jobs, 'c', 0, all)).toMatchObject({ previous: null, next: 'b' });
    expect(phoneJobSteps(jobs, 'a', 0, all)).toMatchObject({ previous: 'b', next: null });
    // The only one in its state: nothing to step through.
    expect(phoneJobSteps(jobs, 'w', 0, all)).toBeNull();
  });

  it('skips the jobs the phone cannot open', () => {
    expect(phoneJobSteps(jobs, 'b', 0, (id) => id !== 'a')).toEqual({ index: 2, total: 2, previous: 'c', next: null });
  });

  it('moves on after Done to the next job in its state, else the one before, else none', () => {
    expect(phoneMoveOn(phoneJobSteps(jobs, 'b', 0, all))).toBe('a');
    expect(phoneMoveOn(phoneJobSteps(jobs, 'a', 0, all))).toBe('b');
    expect(phoneMoveOn(null)).toBeNull();
  });
});

describe('phoneJobs', () => {
  it('lists every job the phone knows, with its state, project and last activity', () => {
    const sessions = [
      { id: 'old', title: 'Old', projectName: 'p', status: 'idle', updatedAt: 1 },
      { id: 'unread', title: 'Unread', projectName: 'p', status: 'unread', updatedAt: 2 },
      { id: 'working', title: 'Working', projectName: 'web', status: 'working', updatedAt: 3 },
      { id: 'background', title: 'Background', projectName: 'p', status: 'background', updatedAt: 4 },
      { id: 'needs', title: 'Needs', projectName: 'p', status: 'needs-you', updatedAt: 5 },
    ];
    const jobs = phoneJobs(['old', 'unread', 'working', 'background', 'needs', 'gone'], sessions);
    expect(jobs.map((j) => [j.id, j.state])).toEqual([
      ['old', 'done'],
      ['unread', 'review'],
      ['working', 'running'],
      ['background', 'running'],
      ['needs', 'needs-you'],
    ]);
    // An older computer says no start: the list's place (newest last) stands for it.
    expect(jobs[2]).toEqual({ id: 'working', title: 'Working', project: 'web', status: 'working', state: 'running', followUp: false, at: 3, startedAt: 2, lane: 0, pr: null });
  });

  it('puts a read job with work pending under To follow up, an unread one under To review, and a cleared one in Done', () => {
    const sessions = [
      { id: 'read', title: 'Read', projectName: 'p', status: 'idle', updatedAt: 1 },
      { id: 'unread', title: 'Unread', projectName: 'p', status: 'unread', updatedAt: 2 },
      { id: 'clear', title: 'Clear', projectName: 'p', status: 'idle', updatedAt: 3 },
    ];
    const jobs = phoneJobs(['read', 'unread', 'clear'], sessions, new Map(), new Map(), new Map(), new Set(['read', 'unread']));
    expect(jobs.map((j) => [j.id, j.state, j.followUp])).toEqual([
      ['read', 'follow-up', true],
      ['unread', 'review', false],
      ['clear', 'done', false],
    ]);
  });

  it('puts a job whose session was marked Done in Done, read or not, and still lists it once it left the list', () => {
    const sessions = [
      { id: 'unread', title: 'Unread', projectName: 'p', status: 'unread', updatedAt: 2 },
      { id: 'working', title: 'Working', projectName: 'p', status: 'working', updatedAt: 3 },
    ];
    const done = new Map([['unread', { doneAt: 9, title: 'Unread' }], ['working', { doneAt: 1, title: 'Working' }], ['gone', { doneAt: 8, title: 'Gone' }]]);
    const jobs = phoneJobs(['unread', 'working', 'gone'], sessions, new Map(), new Map(), new Map(), new Set(['unread']), done);
    expect(jobs.map((j) => [j.id, j.state, j.at])).toEqual([
      ['unread', 'done', 9],
      // Working again: what it does now shows.
      ['working', 'running', 3],
      ['gone', 'done', 8],
    ]);
    // When it was marked Done goes with the job, so what came before is no longer new.
    expect(jobs.map((j) => j.doneAt)).toEqual([9, undefined, 8]);
  });

  it('dates each job by its start when the computer says it, so its chip keeps its place', () => {
    const sessions = [{ id: 'a', title: 'A', projectName: 'p', status: 'working', updatedAt: 99 }];
    expect(phoneJobs(['a'], sessions, new Map(), new Map([['a', 42]]))[0]?.startedAt).toBe(42);
  });
});

describe('the phone’s overview', () => {
  const at: Record<string, number> = { p1: 10, r1: 11, r2: 12, a1: 13, p2: 20, a2: 21, u1: 30, a3: 31, u2: 40 };
  const run2 = (key: string, id: string) => run(key, 'mcp__seshboard__start_session', { title: id }, `t-${key}`);
  const started3 = ['job-a', 'job-b'];
  const results2 = new Map([
    ['t-r1', { text: 'Started "A" in acme as session job-a.', isError: false }],
    ['t-r2', { text: 'Started "B" in acme as session job-b.', isError: false }],
  ]);
  function overview(items: TranscriptItem[], seen: Record<string, number> = {}) {
    const tags = phoneJobTags(items, started3, results2);
    const starts = phoneJobStarts(items, tags);
    return phoneOverview(items, (i) => tags.get(i.key) ?? null, starts, (i) => phoneItemFacts(i, at[i.key] ?? null), seen);
  }
  const shape = (rows: ReturnType<typeof overview>) => rows.map((r) => (r.kind === 'row' ? r.row.key : `card:${r.job}`));

  it('stacks the cards of the jobs one message started under it, and keeps what isn’t about one job', () => {
    const items = [message('p1', 'Do both'), run2('r1', 'job-a'), run2('r2', 'job-b'), text('a1', 'Started two.'), message('p2', 'Unrelated'), text('a2', 'Sure.')];
    expect(shape(overview(items))).toEqual(['p1', 'card:job-a', 'card:job-b', 'a1', 'p2', 'a2']);
  });

  it('updates the card in place on a report, with NEW until you’ve seen it, and no row in between', () => {
    const items = [message('p1', 'Do both'), run2('r1', 'job-a'), run2('r2', 'job-b'), text('a1', 'Started two.'), message('p2', 'Unrelated'), update('u1'), text('a3', 'A finished.')];
    const rows = overview(items);
    // The report leaves for the card (the tray shows the progress); the companion's words about it stay in the overview (board 16).
    expect(shape(rows)).toEqual(['p1', 'card:job-a', 'card:job-b', 'a1', 'p2', 'a3']);
    expect(rows[1]).toMatchObject({ count: 2, latest: 'Opened PR #212', lastAt: 31, fresh: true });
    expect(rows.at(-1)).toMatchObject({ kind: 'row', about: ['job-a'] });
    expect(overview(items, { 'job-a': 30 })[1]).toMatchObject({ fresh: false });
  });

  it('keeps your message about a job in the overview with its job, and nothing for the update', () => {
    const job = { sessionId: 'job-a', title: 'A' };
    const items = [message('p1', 'Do both'), run2('r1', 'job-a'), update('u1'), text('a3', 'Done.'), message('u2', writeCompanionReply({ to: { key: null, who: 'you', job, excerpt: '' }, text: 'Ship it', overview: true }))];
    expect(shape(overview(items))).toEqual(['p1', 'card:job-a', 'a3', 'u2']);
  });

  it('shows your reply from a job’s card once, with its job, and counts it on the card', () => {
    const job = { sessionId: 'job-a', title: 'A' };
    const draft = phoneJobReplyDraft(job, 3);
    expect(isPhoneJobReply(draft)).toBe(true);
    const out = phoneReplySend(draft, 'Ship it');
    expect(out.kind).toBe('companion');
    const prompt = (out as { prompt: string }).prompt;
    expect(parseCompanionReply(prompt)).toEqual({ to: { key: null, who: 'you', job, excerpt: '' }, text: 'Ship it', overview: true });
    const items = [message('p1', 'Do both'), run2('r1', 'job-a'), message('u2', prompt)];
    const rows = overview(items);
    expect(shape(rows)).toEqual(['p1', 'card:job-a', 'u2']);
    expect(rows[1]).toMatchObject({ count: 1, lastAt: 40 });
    expect(phoneReplySend(draft, '/compact')).toEqual({ kind: 'companion', prompt: '/compact' });
  });

  it('lists what changed since you looked: needs you first, then the newest', () => {
    const jobs = [
      { id: 'a', state: 'done' as const },
      { id: 'b', state: 'needs-you' as const },
      { id: 'c', state: 'running' as const },
    ];
    const lastAt = new Map([['a', 10], ['b', 5], ['c', 40]]);
    expect(phoneSinceYouLooked(jobs, lastAt, { c: 40 }).map((j) => j.id)).toEqual(['b', 'a']);
  });

  it('shows no new jobs after seven old ones, all Done or read elsewhere, when you ask something (Nova, 18 December)', () => {
    const sessions = ['j1', 'j2', 'j3', 'j4'].map((id, i) => ({ id, title: id, projectName: 'p', status: i % 2 ? 'stopped' : 'idle', updatedAt: 10 }));
    const done = new Map(['j5', 'j6', 'j7'].map((id) => [id, { doneAt: 50, title: id }] as const));
    const jobs = phoneJobs(['j1', 'j2', 'j3', 'j4', 'j5', 'j6', 'j7'], sessions, new Map(), new Map(), new Map(), new Set(), done);
    // Their reports came days ago, never opened here: read in the list (j1 to j4) or Done there (j5 to j7).
    const newsAt = new Map(jobs.map((j) => [j.id, 20]));
    expect(phoneTrayNews(jobs, newsAt, {}).jobs.size).toBe(0);
    expect(phoneSeenThrough({}, jobs)).toMatchObject({ j1: Number.POSITIVE_INFINITY, j5: 50 });
    // An unread one is still new.
    const unread = phoneJobs(['j1'], [{ id: 'j1', title: 'j1', projectName: 'p', status: 'unread', updatedAt: 10 }]);
    expect(phoneTrayNews(unread, newsAt, {}).jobs.size).toBe(1);
  });

  it('keeps a job new until its thread is opened, its end read or its session marked Done', () => {
    const jobs = [{ id: 'a', state: 'review' as const }];
    const lastAt = new Map([['a', 30]]);
    expect(phoneSinceYouLooked(jobs, lastAt, {}).map((j) => j.id)).toEqual(['a']);
    expect(phoneSinceYouLooked(jobs, lastAt, { a: 30 })).toEqual([]);
    expect(phoneSinceYouLooked(jobs, lastAt, { 'read:a': 35 })).toEqual([]);
    expect(phoneSinceYouLooked(jobs, lastAt, { 'done:a': 35 })).toEqual([]);
    expect(phoneSinceYouLooked([{ id: 'a', state: 'done' as const, doneAt: 40 }], lastAt, {})).toEqual([]);
    // A report after any of them is new again.
    expect(phoneSinceYouLooked(jobs, new Map([['a', 50]]), { 'read:a': 35 }).map((j) => j.id)).toEqual(['a']);
  });

  it('lists a job in review right after the ones that need you', () => {
    const jobs = [
      { id: 'a', state: 'running' as const },
      { id: 'b', state: 'review' as const },
      { id: 'c', state: 'needs-you' as const },
    ];
    const lastAt = new Map([['a', 50], ['b', 20], ['c', 10]]);
    expect(phoneSinceYouLooked(jobs, lastAt, {}).map((j) => j.id)).toEqual(['c', 'b', 'a']);
  });

  it('gives a companion message about two jobs an About chip for each, and leaves the session’s reports out', () => {
    const jobs = [{ id: 'job-a', title: 'Fix login redirect' }, { id: 'job-b', title: 'Docs for SSO' }];
    const items = [message('p1', 'Do both'), run2('r1', 'job-a'), run2('r2', 'job-b'), update('u1'), text('a3', 'Fix login redirect is done; Docs for SSO still runs.')];
    const tags = phoneJobTags(items, started3, results2);
    const rows = phoneOverview(items, (i) => tags.get(i.key) ?? null, phoneJobStarts(items, tags), (i) => phoneItemFacts(i, at[i.key] ?? null), {}, (row, job) => [...new Set([...(job ? [job] : []), ...(row.kind === 'text' ? phoneJobsMentioned(row.text, jobs) : [])])]);
    expect(rows.find((r) => r.kind === 'row' && r.row.key === 'a3')).toMatchObject({ about: ['job-a', 'job-b'] });
    expect(rows.some((r) => r.kind === 'row' && r.row.key === 'u1')).toBe(false);
  });

  it('gives each job its lane from the computer', () => {
    expect(phoneJobs(['job-a'], [{ id: 'job-a', title: 'A', projectName: 'acme', status: 'working', updatedAt: 1 }], new Map([['job-a', 3]]))[0]).toMatchObject({ lane: 3 });
  });
});

describe('what you have seen, on the phone', () => {
  it('marks a job seen up to its newest item, never back, and says when nothing changes', () => {
    expect(phoneSeenAfter({ a: 10 }, 'a', 20)).toEqual({ a: 20 });
    expect(phoneSeenAfter({ a: 20 }, 'a', 10)).toBeNull();
    expect(phoneSeenAfter({}, 'a', null)).toBeNull();
  });

  it('marks everything seen at the first look only, with the look marked done', () => {
    const lastAt = new Map<string, number | null>([['a', 30], ['b', null]]);
    expect(phoneBaselineSeen({}, lastAt)).toEqual({ a: 30, b: 0, '*': 0 });
    expect(phoneBaselineSeen({ '*': 0 }, lastAt)).toBeNull();
    expect(phoneBaselineSeen({}, new Map())).toEqual({ '*': 0 });
  });
});

describe('a message from a job’s thread on the phone', () => {
  const job = { sessionId: 'job-a', title: 'A' };
  it('is about its job, and with Also post shows in the overview too, sent once', () => {
    expect(parseCompanionReply(phoneThreadMessage('Go on', job, false))).toEqual({ to: { key: null, who: 'you', job, excerpt: '' }, text: 'Go on' });
    expect(parseCompanionReply(phoneThreadMessage('Ship it', job, true))).toEqual({ to: { key: null, who: 'you', job, excerpt: '' }, text: 'Ship it', overview: true });
    expect(phoneThreadMessage('/compact', job, true)).toBe('/compact');
  });
});

describe('a job’s thread on the phone (board 16)', () => {
  const jobs = [{ id: 'job-a', title: 'Fix login redirect' }, { id: 'job-b', title: 'Docs for SSO' }, { id: 'job-c', title: 'Fix' }];

  it('finds the jobs a message names, by id or title, never by a short common word', () => {
    expect(phoneJobsMentioned('Docs for SSO is done, and fix login redirect too.', jobs)).toEqual(['job-a', 'job-b']);
    expect(phoneJobsMentioned('See job-b.', jobs)).toEqual(['job-b']);
    expect(phoneJobsMentioned('I will fix it.', jobs)).toEqual([]);
  });

  it('sends to the session as a relay by default, and to the companion about the job instead', () => {
    const job = { sessionId: 'job-a', title: 'Fix login redirect' };
    expect(phoneThreadSend('session', ' Use the cookie ', job, true, false)).toEqual({ kind: 'relay', text: 'Use the cookie' });
    // An older computer, or a picture: as your plain prompt in the session.
    expect(phoneThreadSend('session', 'Use the cookie', job, false, false)).toEqual({ kind: 'session', text: 'Use the cookie' });
    expect(phoneThreadSend('session', 'Look', job, true, true)).toEqual({ kind: 'session', text: 'Look' });
    const asked = phoneThreadSend('companion', 'Is this right?', job, true, false);
    expect(asked.kind).toBe('companion');
    expect(parseCompanionReply((asked as { prompt: string }).prompt)).toEqual({ to: { key: null, who: 'you', job, excerpt: '' }, text: 'Is this right?' });
  });
});

describe('a job card on the phone (board 16)', () => {
  const sessions = [{ id: 'job-a', title: 'Fix', projectName: 'acme', status: 'working', updatedAt: 5, step: { tool: 'Edit', file: '/r/sso/redirect.ts' } }];

  it('says what it does now while it works, in the computer’s words, else its latest report', () => {
    const [job] = phoneJobs(['job-a'], sessions);
    expect(phoneCardLine(job!, 'Fixed it')).toBe('Editing sso/redirect.ts');
    expect(phoneCardLine({ status: 'unread' }, 'Fixed it')).toBe('Fixed it');
    expect(phoneCardLine({ status: 'working' }, null)).toBe('Working');
  });

  it('shows delays while working and the companion’s latest summary once finished', () => {
    const companion = { started: ['job-a'], startedSessions: [{ id: 'job-a', title: 'Fix', startedAt: 1, summary: { lines: ['Fixed.', 'Pushed.'], at: 6 } }] };
    const [held] = companionPhoneJobs(companion, [{ ...sessions[0]!, queueHold: 'saved' }]);
    expect(phoneCardLine(held!, null)).toBe('Its Up next is on hold');
    const [finished] = companionPhoneJobs(companion, [{ ...sessions[0]!, status: 'idle' }]);
    expect(phoneCardLine(finished!, 'Ready to push.')).toBe('Fixed. Pushed.');
  });

  it('carries its pull request for the chip, or none', () => {
    expect(phoneJobs(['job-a'], sessions)[0]!.pr).toBeNull();
    const pr = { number: 212, url: 'https://github.com/o/r/pull/212', state: 'merged' as const };
    expect(phoneJobs(['job-a'], sessions, new Map(), new Map(), new Map([['job-a', pr]]))[0]!.pr).toEqual(pr);
  });
});

describe('Started by on the phone (board 16)', () => {
  it('says the message of yours the job started from, cut with an ellipsis', () => {
    expect(phoneStartedLine('Nova', { excerpt: 'Fix the login redirect, write the docs' })).toBe('Started by Nova from your message: “Fix the login redirect, write the docs”');
    expect(phoneStartedLine('Nova', { excerpt: 'x'.repeat(120) })).toBe(`Started by Nova from your message: “${'x'.repeat(79)}…”`);
  });

  it('says only who started an older job, or one a report started', () => {
    expect(phoneStartedLine('Nova', null)).toBe('Started by Nova');
    expect(phoneStartedLine('Nova', undefined)).toBe('Started by Nova');
    expect(phoneStartedLine('Nova', { excerpt: '  ' })).toBe('Started by Nova');
  });

  it('finds that message among the chat’s items by its uuid', () => {
    const items = [{ key: 'u-1' }, { key: 'u-2:0' }, { key: 'u-2:1' }];
    expect(phoneKeyOf(items, 'u-2')).toBe('u-2:0');
    expect(phoneKeyOf(items, 'u-1')).toBe('u-1');
    expect(phoneKeyOf(items, 'u-9')).toBeNull();
  });
});


describe('the job in a message’s header and the tray’s dots on the phone (board 17)', () => {
  type Row = { key: string; kind: string };
  const row = (key: string, about: string[], kind = 'text') => ({ kind: 'row' as const, row: { key, kind } as Row, job: about[0] ?? null, about });
  const isText = (r: Row) => r.kind === 'text';

  it('gives a message about jobs a header, and groups consecutive ones about the same jobs', () => {
    const headers = phoneMessageHeaders([row('a1', ['job-a']), row('a2', ['job-a']), row('a3', ['job-a', 'job-b']), row('p1', ['job-a'], 'message'), row('a4', ['job-a']), row('a5', [])], isText);
    expect(headers.get('a1')).toEqual({ jobs: ['job-a'], first: true });
    expect(headers.get('a2')?.first).toBe(false);
    expect(headers.get('a3')).toEqual({ jobs: ['job-a', 'job-b'], first: true });
    // Your message between them starts a new run; a message about no job has no header.
    expect(headers.get('a4')?.first).toBe(true);
    expect(headers.has('p1')).toBe(false);
    expect(headers.has('a5')).toBe(false);
  });

  it('starts a new run after a job’s card', () => {
    const headers = phoneMessageHeaders([row('a1', ['job-a']), { kind: 'job-card', key: 'job-card:job-a', job: 'job-a', count: 1, latest: null, lastAt: null, newsAt: null, fresh: false }, row('a2', ['job-a'])], isText);
    expect(headers.get('a2')?.first).toBe(true);
  });

  it('shows two chips and folds the rest into +n', () => {
    expect(phoneHeaderChips(['a'])).toEqual({ shown: ['a'], more: 0 });
    expect(phoneHeaderChips(['a', 'b', 'c'])).toEqual({ shown: ['a', 'b'], more: 1 });
  });

  it('puts a NEW dot on the jobs with something unseen and on their states, in place of Since you looked', () => {
    const jobs = [
      { id: 'a', state: 'running' as const },
      { id: 'b', state: 'review' as const },
    ];
    const news = phoneTrayNews(jobs, new Map([['a', 10], ['b', 30]]), { a: 10 });
    expect([...news.jobs]).toEqual(['b']);
    expect([...news.states]).toEqual(['review']);
  });
});

describe('phoneTrayStates', () => {
  const none = { 'needs-you': 0, running: 0, review: 0, 'follow-up': 0, done: 0 };
  it('shows only the states with something in them, in the tray’s order', () => {
    expect(phoneTrayStates({ ...none, done: 2, review: 9, 'needs-you': 1 })).toEqual(['needs-you', 'review', 'done']);
    expect(phoneTrayStates(none)).toEqual([]);
  });
});
