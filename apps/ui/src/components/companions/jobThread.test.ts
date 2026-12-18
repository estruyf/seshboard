import { describe, expect, it } from 'vitest';
import { writeCompanionReply, writeSessionUpdate, type CompanionRelay } from '@seshboard/protocol/client';
import { groupActivity, type DisplayItem } from '../transcript/displayItems.ts';
import { compactThread, finalMessageKey, sessionReply, threadCall, fromThread, jobCardLine, jobCardWord, liveRow, startedFrom, startedLine, threadReadSummary, threadTargetOf, withThreadTarget } from './jobThread.ts';
import type { CatchUp } from '@seshboard/protocol/client';
import { jobStateOf } from './companionReplyState.ts';
import { jobReviewOf } from '../../state/jobReview.ts';
import { markReadDelay } from '../../state/markRead.ts';
import { seenNow, SEEN_DWELL_MS } from '../../state/companionSeen.ts';
import { aboutJobs, jobStarts, jobTags } from './companionJobs.ts';
import { overviewRows } from './companionChatLayout.ts';
import { parseCompanionReply } from '@seshboard/protocol/client';
import { replySend, threadDraft } from './companionReplyState.ts';
import { appendQuote } from '../composer/editing.ts';

const user = (key: string, text: string, at: number | null = null): DisplayItem => ({ kind: 'user', key, at, text, images: [], subagent: false });
const text = (key: string, value = 'Done.'): DisplayItem => ({ kind: 'text', key, at: null, text: value, subagent: false });
const tool = (key: string, name: string, input: unknown, result: string | null = 'ok'): DisplayItem => ({
  kind: 'tool',
  key,
  at: null,
  id: `t-${key}`,
  name,
  input,
  inputTruncated: false,
  result: result === null ? null : { text: result, isError: false, truncated: false, images: [], at: null },
  subagent: false,
});

describe('compactThread', () => {
  const session = [
    user('p1', 'Fix the redirect'),
    tool('t1', 'Read', { file_path: '/r/sso/redirect.ts' }),
    text('a1'),
    user('p2', 'And the state?'),
    tool('t2', 'Edit', { file_path: '/r/sso/state.ts' }),
    text('a2'),
    user('p3', 'Run the tests'),
    tool('t3', 'Bash', { command: 'npm test' }),
    text('a3', 'Ran the tests: 2 failing'),
  ];

  it('shows the last two turns and counts the earlier ones', () => {
    const { items, earlier } = compactThread(session, 2);
    expect(items.map((i) => i.key)).toEqual(['p2', 't2', 'a2', 'p3', 't3', 'a3']);
    expect(earlier).toBe(1);
  });

  it('shows everything once Show earlier reaches the first turn', () => {
    expect(compactThread(session, 4)).toEqual({ items: session, earlier: 0 });
  });

  it('always shows the last turn whole, its summary included', () => {
    const { items } = compactThread(session, 0);
    expect(items.map((i) => i.key)).toEqual(['p3', 't3', 'a3']);
  });

  it('keeps what comes before the first prompt with the first turn', () => {
    const items = [text('a0', 'Hello'), user('p1', 'Go'), text('a1')];
    expect(compactThread(items, 1).items.map((i) => i.key)).toEqual(['p1', 'a1']);
    expect(compactThread(items, 1).earlier).toBe(1);
  });

  it('folds a turn’s tool calls into one run of steps, as the transcript does', () => {
    const grouped = groupActivity(session);
    const { items } = compactThread(grouped, 1);
    expect(items.map((i) => i.kind)).toEqual(['user', 'activity', 'text']);
  });
});

describe('liveRow', () => {
  it('says the call its host is in, as the card does, with how long the turn runs', () => {
    const items = [user('p1', 'Fix it', 1_000)];
    expect(liveRow({ status: 'running', items, step: { tool: 'Edit', file: '/r/sso/redirect.ts' } })).toEqual({ text: 'Editing sso/redirect.ts…', since: 1_000 });
  });

  it('falls back on the call the transcript left open, then on Working', () => {
    const open = [user('p1', 'Fix it', 1_000), tool('t1', 'Read', { file_path: '/r/sso/state.ts' }, null)];
    expect(liveRow({ status: 'running', items: open, step: null })?.text).toBe('Reading sso/state.ts…');
    expect(liveRow({ status: 'running', items: [user('p1', 'Fix it', 1_000)], step: undefined })?.text).toBe('Working…');
  });

  it('shows nothing unless it runs', () => {
    expect(liveRow({ status: 'needs-you', items: [], step: null })).toBeNull();
    expect(liveRow({ status: 'unread', items: [], step: null })).toBeNull();
  });
});

describe('fromThread', () => {
  const relay = (text: string, quoteKey = ''): CompanionRelay => ({ id: 'r', companionId: 'c', chatSessionId: 'chat', sessionId: 'job-a', title: 'Fix', text, quoteKey, excerpt: '', at: 10_000 });

  it('marks a prompt you sent from the thread', () => {
    expect(fromThread(user('p1', 'Use the cookie', 12_000), [relay('Use the cookie')], 'job-a')).toBe(true);
  });

  it('leaves a prompt you typed in the session, a reply to an update, and another session’s alone', () => {
    expect(fromThread(user('p1', 'Something else', 12_000), [relay('Use the cookie')], 'job-a')).toBe(false);
    expect(fromThread(user('p1', 'Use the cookie', 12_000), [relay('Use the cookie', 'u1')], 'job-a')).toBe(false);
    expect(fromThread(user('p1', 'Use the cookie', 12_000), [relay('Use the cookie')], 'job-b')).toBe(false);
  });
});

describe('startedFrom', () => {
  it('finds your message that started the job, and See’s target is its key', () => {
    const items = [user('m1', 'Fix the SSO redirect and the state bug, please'), text('a1')];
    const from = startedFrom(items, new Map([['job-a', 'm1']]), 'job-a');
    expect(from).toEqual({ key: 'm1', yours: true, excerpt: 'Fix the SSO redirect and the state bug, please' });
    expect(startedLine('Nova', from)).toBe('Started by Nova from your message:');
  });

  it('reads your words out of a reply', () => {
    const reply = writeCompanionReply({ to: { key: 'x', who: 'companion', job: null, excerpt: 'Hi' }, text: 'Start the docs job' });
    expect(startedFrom([user('m1', reply)], new Map([['job-a', 'm1']]), 'job-a')?.excerpt).toBe('Start the docs job');
  });

  it('says only who started it when a session update began the turn', () => {
    const update = writeSessionUpdate({ sessionId: 'job-b', title: 'Docs', end: 'finished', did: [], need: null, pr: null });
    const from = startedFrom([user('u1', update)], new Map([['job-a', 'u1']]), 'job-a');
    expect(from?.yours).toBe(false);
    expect(startedLine('Nova', from)).toBe('Started by Nova');
  });

  it('is null when the chat does not hold it', () => {
    expect(startedFrom([], new Map([['job-a', 'm1']]), 'job-a')).toBeNull();
    expect(startedFrom([], new Map(), 'job-a')).toBeNull();
  });
});

describe('the thread’s message box', () => {
  const job = { sessionId: 'job-a', title: 'Fix login redirect' };

  it('sends to the session by default, as your prompt there, quoting nothing', () => {
    expect(replySend(threadDraft(job, 'session'), '  Use the cookie, not the query  ')).toEqual({ kind: 'session', sessionId: 'job-a', text: 'Use the cookie, not the query', quote: null });
  });

  it('asks the companion about this job instead, tagged with it and not posted in the overview', () => {
    const out = replySend(threadDraft(job, 'companion'), 'Is this the right fix?');
    expect(out.kind).toBe('companion');
    const reply = parseCompanionReply(out.kind === 'companion' ? out.prompt : '');
    expect(reply?.to.job).toEqual(job);
    expect(reply?.text).toBe('Is this the right fix?');
    expect(reply?.overview).toBeUndefined();
  });

  it('remembers the choice per companion, the session by default', () => {
    expect(threadTargetOf([], 'nova')).toBe('session');
    const asked = withThreadTarget([], 'nova', 'companion');
    expect(threadTargetOf(asked, 'nova')).toBe('companion');
    expect(threadTargetOf(asked, 'innie')).toBe('session');
    expect(withThreadTarget(withThreadTarget(asked, 'nova', 'companion'), 'nova', 'session')).toEqual([]);
  });
});

describe('a job card’s line, from its own session (board 16)', () => {
  const card = (state: CatchUp['state'], did: string[], need: Partial<CatchUp['need']> = {}, tests: CatchUp['signals']['tests'] = { state: 'notRun' }): Pick<CatchUp, 'state' | 'did' | 'need' | 'signals'> => ({
    state,
    did,
    need: { kind: 'none', title: '', text: '', ...need },
    signals: { tests, diff: null, outOfScope: [], scope: null, plan: null },
  });

  it('running: the session’s live line', () => {
    expect(jobCardLine({ state: 'running', status: 'running', live: 'Editing sso/redirect.ts', card: card('finished', ['Old turn']), fallback: null })).toBe('Editing sso/redirect.ts');
  });

  it('in review: the first line of its own end-of-turn summary, with its tests', () => {
    expect(jobCardLine({ state: 'review', status: 'unread', live: null, card: card('finished', ['Fixed the redirect', 'Added a test'], {}, { state: 'failed', failed: 2 }), fallback: 'Fix it' })).toBe('Fixed the redirect · 2 tests failing');
    expect(jobCardWord({ state: 'review', status: 'unread' })).toBe('In review');
  });

  it('to follow up: read with work pending, its card says Follow up', () => {
    expect(jobCardWord({ state: 'follow-up', status: 'idle' })).toBe('Follow up');
  });

  it('done: the same summary line', () => {
    expect(jobCardLine({ state: 'done', status: 'idle', live: null, card: card('finished', ['Opened PR #212'], {}, { state: 'passed' }), fallback: null })).toBe('Opened PR #212 · Tests pass');
    expect(jobCardWord({ state: 'done', status: 'idle' })).toBe('Done');
  });

  it('waiting for you: what it needs', () => {
    expect(jobCardLine({ state: 'needs-you', status: 'needs-you', live: null, card: card('waiting', ['Read the config'], { title: 'Allow a command' }), fallback: null })).toBe('Allow a command');
  });

  it('failed: says so, with what it did', () => {
    expect(jobCardLine({ state: 'needs-you', status: 'error', live: null, card: card('error', ['Ran the build']), fallback: null })).toBe('Failed · Ran the build');
    expect(jobCardLine({ state: 'needs-you', status: 'error', live: null, card: null, fallback: null })).toBe('It stopped with an error');
  });

  it('before any summary: what it was asked', () => {
    expect(jobCardLine({ state: 'done', status: 'idle', live: null, card: null, fallback: 'Fix the redirect' })).toBe('Fix the redirect');
  });

  it('a later companion message changes neither the line nor what the card says is new', () => {
    const started = [{ sessionId: 'job-a' }];
    const start: DisplayItem = { kind: 'tool', key: 't1', at: 11, id: 'x', name: 'mcp__seshboard__start_session', input: {}, inputTruncated: false, result: { text: 'Started as session job-a, in its worktree.', isError: false, truncated: false, images: [], at: null }, subagent: false };
    const update = user('u1', writeSessionUpdate({ sessionId: 'job-a', title: 'Fix', end: 'finished', did: ['Fixed the redirect'], need: null, pr: null }), 20);
    const before = [user('p1', 'Fix it', 10), start, update];
    const after = [...before, { kind: 'text', key: 'a1', at: 30, text: 'All three jobs are done and look great.', subagent: false } as DisplayItem];
    const rowsOf = (items: DisplayItem[]) => {
      const tags = jobTags(items, started);
      return overviewRows(items, tags, jobStarts(items, tags), {}, new Map(), aboutJobs(items, tags, started));
    };
    const fresh = (items: DisplayItem[]) => rowsOf(items).find((r) => r.kind === 'job-card')?.fresh;
    expect(fresh(after)).toBe(fresh(before));
    // The card's line takes only the session's own summary: the companion's text is no input to it.
    const line = jobCardLine({ state: 'review', status: 'unread', live: null, card: card('finished', ['Fixed the redirect']), fallback: null });
    expect(line).toBe('Fixed the redirect');
  });
});

describe('seen and read are two things (board 16)', () => {
  it('a card in view clears NEW but leaves the job In review', () => {
    // In view for long enough: seen, so NEW goes.
    expect(seenNow({ openThread: null, cards: [{ job: 'job-a', ratio: 1, halfSince: 0 }], focused: true, now: SEEN_DWELL_MS })).toEqual(['job-a']);
    // Its session is still unread: the job stays In review.
    expect(jobStateOf('unread', jobReviewOf('unread', false, null))).toBe('review');
  });

  it('reaching the end of the thread reads the session, and the job moves to Done once you leave it', () => {
    const summary = { unread: true, updatedAt: 1 };
    // Not at the end yet: nothing to read.
    expect(threadReadSummary({ loaded: true, atEnd: false, summary })).toBeNull();
    expect(threadReadSummary({ loaded: false, atEnd: true, summary })).toBeNull();
    // At the end: the session view's own rule reads it (Settings › Projects and sessions, after the seconds set).
    const handed = threadReadSummary({ loaded: true, atEnd: true, summary });
    expect(handed).toEqual(summary);
    expect(markReadDelay({ unread: handed!.unread, keptUnread: false, unreadWhenLooked: true, lookedFor: 2_000, setting: { enabled: true, seconds: 2 } })).toBe(0);
    // Read: held In review while the thread shows it, Done once you leave it.
    expect(jobStateOf('idle', jobReviewOf('idle', true, null))).toBe('review');
    expect(jobStateOf('idle', jobReviewOf('idle', false, null))).toBe('done');
  });

  it('a reply from the thread starts its next turn: back to Running', () => {
    expect(replySend(threadDraft({ sessionId: 'job-a', title: 'Fix' }, 'session'), 'One more thing').kind).toBe('session');
    // The session takes it as your prompt and works: its row says running, and so does the job.
    expect(jobStateOf('running', jobReviewOf('running', true, null))).toBe('running');
  });
});

describe('pictures from the thread (board 16)', () => {
  const job = { sessionId: 'job-a', title: 'Fix' };
  const picture = { type: 'image' as const, name: 'shot.png', mediaType: 'image/png' as const, data: 'iVBORw0KGgo=' };

  it('go with your words to the session, as your prompt there', () => {
    const call = threadCall('nova', replySend(threadDraft(job, 'session'), 'Like this'), [picture]);
    expect(call).toEqual({ kind: 'relay', params: { id: 'nova', sessionId: 'job-a', text: 'Like this', attachments: [picture] } });
  });

  it('go to the companion with Ask Nova instead', () => {
    const call = threadCall('nova', replySend(threadDraft(job, 'companion'), 'Is this right?'), [picture]);
    expect(call.kind).toBe('companion');
    expect(call).toMatchObject({ attachments: [picture] });
  });
});

describe('Reply on the session’s final message (board 16)', () => {
  it('sends to the session, with that message quoted in the box', () => {
    expect(sessionReply('Fixed the redirect.\nDetails below.')).toEqual({ target: 'session', quote: 'Fixed the redirect.' });
    expect(appendQuote('', sessionReply('Fixed the redirect.').quote)?.insert).toBe('> Fixed the redirect.\n\n');
    expect(sessionReply('x'.repeat(300)).quote).toHaveLength(200);
  });

  it('is on the agent’s last message of the last turn only', () => {
    const items = [user('p1', 'Go'), text('a1', 'First'), tool('t1', 'Read', { file_path: '/r/a.ts' }), text('a2', 'Done: fixed it.')];
    expect(finalMessageKey(items)).toBe('a2');
    expect(finalMessageKey([...items, user('p2', 'And the docs?')])).toBeNull();
  });
});

