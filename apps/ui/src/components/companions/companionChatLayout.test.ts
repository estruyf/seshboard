import { describe, expect, it } from 'vitest';
import { writeCompanionReply, writeSessionUpdate } from '@seshboard/protocol/client';
import type { DisplayItem, RenderItem } from '../transcript/displayItems.ts';
import { chatSide, overviewRows, reportLine, threadBeside, threadBesideWidth, threadRoomOf } from './companionChatLayout.ts';
import { threadMessage } from './companionReplyState.ts';
import { parseCompanionReply } from '@seshboard/protocol/client';
import { aboutJobs, jobsMentioned, jobStarts, jobTags } from './companionJobs.ts';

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
describe('the thread’s layout', () => {
  it('distinguishes your messages, session reports and companion replies', () => {
    const items = [user('p1', 'Go'), update('u1', 'job-a', 'Done', 1), text('a1'), text('a2'), user('p2', 'Thanks')];
    expect(items.map(chatSide)).toEqual(['you', 'update', 'companion', 'companion', 'you']);
  });

  it('says a report’s first line', () => {
    expect(reportLine(update('u1', 'job-a', 'Opened PR #212', 1))).toBe('Opened PR #212');
    expect(reportLine(user('p', 'Hi'))).toBeNull();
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

  it('asks the companion about its job, quoting nothing: tagged with the job, and only in its thread', () => {
    const job = { sessionId: 'job-a', title: 'job-a' };
    const prompt = threadMessage('Cover the expired token too', job);
    expect(parseCompanionReply(prompt)).toEqual({ to: { key: null, who: 'you', job, excerpt: '' }, text: 'Cover the expired token too' });
    const items = [user('p1', 'Fix it', 10), startCall('t1', 'job-a', 11), user('r1', prompt, 20), text('a1', 'Will do.', 21)];
    expect(jobTags(items as DisplayItem[], started)).toEqual([null, 'job-a', 'job-a', 'job-a']);
    const tags = jobTags(items, started);
    expect(overviewRows(items, tags, jobStarts(items, tags), aboutJobs(items, tags, started))).toEqual([items[0]]);
    expect(threadMessage('/compact', job)).toBe('/compact');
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
