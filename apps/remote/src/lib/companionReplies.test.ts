import { describe, expect, it } from 'vitest';
import { parseCompanionReply, writeCompanionReply, type RemoteMessage } from '@seshboard/protocol/remote-client';
import type { TranscriptItem } from './steps.ts';
import { phoneAnswerQuotes, phoneJobChips, phoneJobStarts, phoneJobTags, phoneReplySend, phoneReplyTarget, swipeReplies, type PhoneReplyDraft } from './companionReplies.ts';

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

  it('tags a reply with the job it quotes, and leaves a turn about two jobs untagged', () => {
    const reply = writeCompanionReply({ to: { key: 'u1', who: 'companion', job: { sessionId: 'job-b', title: 'Docs' }, excerpt: 'Done' }, text: 'More?' });
    expect(Object.fromEntries(phoneJobTags([message('m1', reply), text('a1')], started, new Map()))).toEqual({ m1: 'job-b', a1: 'job-b' });
    const mixed = [update('u1'), run('r2', 'mcp__seshboard__message_session', { session_id: 'job-b' }), text('a1')];
    expect(Object.fromEntries(phoneJobTags(mixed, started, new Map()))).toEqual({ u1: 'job-a' });
  });
});

describe('replying on the phone', () => {
  it('quotes an update, with its job, and may send straight to that session', () => {
    const target = phoneReplyTarget(update('u1'), null)!;
    expect(target).toEqual({ to: { key: 'u1', who: 'companion', job: { sessionId: 'job-a', title: 'Fix login redirect' }, excerpt: 'Fix login redirect finished its turn. Opened PR #212' }, update: true });
    const draft: PhoneReplyDraft = { ...target, route: 'companion' };
    const sent = phoneReplySend(draft, 'Cover the expired token too');
    expect(sent.kind === 'companion' && parseCompanionReply(sent.prompt)).toEqual({ to: target.to, text: 'Cover the expired token too' });
    expect(phoneReplySend({ ...draft, route: 'session' }, ' Go ')).toEqual({ kind: 'session', sessionId: 'job-a', text: 'Go', quote: { key: 'u1', excerpt: target.to.excerpt } });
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

describe('phoneJobChips', () => {
  it('orders needs you, working, then today, and shows an older job only while the chat has items about it', () => {
    const day = 1_000;
    const sessions = [
      { id: 'old', title: 'Old', projectName: 'p', status: 'idle', updatedAt: 1 },
      { id: 'old-shown', title: 'Old shown', projectName: 'p', status: 'idle', updatedAt: 2 },
      { id: 'today', title: 'Today', projectName: 'p', status: 'idle', updatedAt: day + 1 },
      { id: 'working', title: 'Working', projectName: 'p', status: 'working', updatedAt: day + 2 },
      { id: 'needs', title: 'Needs', projectName: 'p', status: 'needs-you', updatedAt: day + 3 },
    ];
    const chips = phoneJobChips(['old', 'old-shown', 'today', 'working', 'needs', 'gone'], sessions, new Set(['old-shown']), day);
    expect(chips.map((c) => c.sessionId)).toEqual(['needs', 'working', 'today', 'old-shown']);
  });
});
