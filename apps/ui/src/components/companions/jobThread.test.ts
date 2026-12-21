import { describe, expect, it } from 'vitest';
import type { CompanionRelay } from '@seshboard/protocol/client';
import { groupActivity, type DisplayItem } from '../transcript/displayItems.ts';
import { compactThread, finalMessageKey, sessionReply, fromThread, jobCardLine, jobCardWord, liveRow, threadReadSummary } from './jobThread.ts';
import type { CatchUp } from '@seshboard/protocol/client';
import { jobStateOf } from './companionReplyState.ts';
import { jobReviewOf } from '../../state/jobReview.ts';
import { markReadDelay } from '../../state/markRead.ts';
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
});

describe('reading a job’s session (board 16)', () => {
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
    // The session takes it as your prompt and works: its row says running, and so does the job.
    expect(jobStateOf('running', jobReviewOf('running', true, null))).toBe('running');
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

