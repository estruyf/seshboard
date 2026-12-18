import { describe, expect, it } from 'vitest';
import { parseCompanionReply, writeCompanionReply, writeSessionUpdate, type CompanionRelay } from '@seshboard/protocol/client';
import type { DisplayItem, RenderItem } from '../transcript/displayItems.ts';
import { promptParts } from '../transcript/promptParts.ts';
import type { RowStatus } from '../../state/sidebarRows.ts';
import { jobStateOf, answerQuotes, chatJobs, PR_TONE, threadDraft, filterByJob, jumpTarget, relayItem, replySend, replyStrip, replyTargetOf, stepHighlight, type ReplyDraft } from './companionReplyState.ts';

const job = { sessionId: 'job-a', title: 'Fix login redirect' };
const user = (key: string, text: string): DisplayItem => ({ kind: 'user', key, at: null, text, images: [], subagent: false });
const text = (key: string, value = 'Noted.', subagent = false): DisplayItem => ({ kind: 'text', key, at: null, text: value, subagent });
const update = (key: string) => user(key, writeSessionUpdate({ sessionId: job.sessionId, title: job.title, end: 'finished', did: ['Opened PR #212', 'Added 2 tests'], need: null, pr: null }));
const reply = (key: string, to = job.sessionId) => user(key, writeCompanionReply({ to: { key: 'u1', who: 'companion', job: { sessionId: to, title: 'T' }, excerpt: 'Done' }, text: 'And the expired token?' }));

describe('replyTargetOf', () => {
  it('offers no reply on a session update: you answer the session in its job’s thread (board 16)', () => {
    expect(replyTargetOf(update('u1'), null)).toBeNull();
  });

  it('quotes the companion’s text and your message, and your reply by its words only', () => {
    expect(replyTargetOf(text('a1:0', 'Started it.'), job)).toEqual({ to: { key: 'a1:0', who: 'companion', job, excerpt: 'Started it.' } });
    expect(replyTargetOf(user('p1', 'Fix the login'), null)?.to).toEqual({ key: 'p1', who: 'you', job: null, excerpt: 'Fix the login' });
    expect(replyTargetOf(reply('r1'), null)?.to.excerpt).toBe('And the expired token?');
  });

  it('leaves out what you can’t reply to', () => {
    expect(replyTargetOf(text('s1', 'sub', true), null)).toBeNull();
    expect(replyTargetOf({ kind: 'notice', key: 'n1', at: null, text: 'Compacted' }, null)).toBeNull();
    expect(replyTargetOf({ kind: 'activity', key: 'activity:x', items: [] }, null)).toBeNull();
  });
});

describe('the strip and what it sends', () => {
  const draft: ReplyDraft = { to: { key: 'u1', who: 'companion', job, excerpt: 'Finished.' }, route: 'companion' };

  it('names whose message and the job, and says what the box is for', () => {
    expect(replyStrip(draft, 'Nova')).toEqual({ who: 'Replying to Nova', placeholder: 'Reply about Fix login redirect' });
    expect(replyStrip({ ...draft, to: { ...draft.to, who: 'you', job: null } }, 'Nova')).toEqual({ who: 'Replying to you', placeholder: null });
  });

  it('sends the companion a prompt that reads back as a reply with that job', () => {
    const sent = replySend(draft, 'Can it also cover the expired-token case?');
    expect(sent.kind).toBe('companion');
    const parsed = parseCompanionReply((sent as { prompt: string }).prompt);
    expect(parsed).toEqual({ to: draft.to, text: 'Can it also cover the expired-token case?' });
  });

  it('sends a reply in the overview to the companion: only a job’s thread sends to the session (board 16)', () => {
    expect(replySend({ ...draft, route: 'session' }, 'x').kind).toBe('companion');
    expect(replySend(threadDraft(job, 'session'), '  Cover it too.  ')).toEqual({ kind: 'session', sessionId: 'job-a', text: 'Cover it too.', quote: null });
  });

  it('still draws the rows of replies sent to a session before (history)', () => {
    const old: CompanionRelay = { id: 'r1', companionId: 'c', chatSessionId: 'chat', sessionId: 'job-a', title: 'Fix', text: 'Cover it too.', quoteKey: 'u1', excerpt: 'Finished.', at: 5 };
    expect(relayItem(old)).toEqual({ kind: 'companion-relay', key: 'companion-relay:r1', at: 5, relay: old });
  });
});

describe('your prompt card', () => {
  it('shows a reply’s words, never its head, comment or quote line', () => {
    const prompt = writeCompanionReply({ to: { key: 'u1', who: 'companion', job, excerpt: 'Finished. PR #212 opened.' }, text: 'Can it also cover the expired-token case?' });
    const parts = promptParts(prompt, false);
    expect(parts.text).toBe('Can it also cover the expired-token case?');
    expect(parts.reply?.to).toEqual({ key: 'u1', who: 'companion', job, excerpt: 'Finished. PR #212 opened.' });
    expect(parts.text).not.toContain('Replying to');
    expect(parts.text).not.toContain('<!--');
  });

  it('leaves a plain prompt as it is', () => {
    expect(promptParts('Fix the login', false)).toMatchObject({ reply: null, text: 'Fix the login' });
  });
});

describe('answerQuotes', () => {
  it('gives the companion’s first text after your reply a quote of it', () => {
    const items = [reply('r1'), { kind: 'thinking', key: 't1', at: null, text: 'hm', subagent: false } as DisplayItem, text('a1:0', 'Yes.'), text('a2:0', 'More.'), user('p1', 'Thanks'), text('a3:0')];
    const quotes = answerQuotes(items);
    expect([...quotes.keys()]).toEqual(['a1:0']);
    expect(quotes.get('a1:0')?.replyKey).toBe('r1');
    expect(quotes.get('a1:0')?.reply.text).toBe('And the expired token?');
  });
});

describe('filterByJob', () => {
  it('keeps the job’s items and the message that started it, in order', () => {
    const items: RenderItem[] = [user('p1', 'Fix login and docs'), text('a1'), update('u1'), text('a2'), user('p2', 'Other'), text('a3')];
    const tags: Record<string, string> = { u1: 'job-a', a2: 'job-a', a3: 'job-b' };
    expect(filterByJob(items, (i) => tags[i.key] ?? null, 'job-a', 'p1').map((i) => i.key)).toEqual(['p1', 'u1', 'a2']);
    expect(filterByJob(items, (i) => tags[i.key] ?? null, 'job-b', null).map((i) => i.key)).toEqual(['a3']);
  });
});

describe('jumpTarget', () => {
  const group: RenderItem = { kind: 'activity', key: 'activity:t1', items: [text('t1'), text('a9:0')] };
  const all: RenderItem[] = [user('p1', 'Go'), group, update('u1')];

  it('finds what shows, also inside a run of steps', () => {
    expect(jumpTarget(all, all, 'u1')).toEqual({ index: 2 });
    expect(jumpTarget(all, all, 'a9:0')).toEqual({ index: 1 });
  });

  it('says to show All first when the filter hides it, and when the chat hasn’t got it', () => {
    expect(jumpTarget([all[2]!], all, 'p1')).toEqual({ filtered: true });
    expect(jumpTarget(all, all, 'gone')).toEqual({ missing: true });
  });
});

describe('stepHighlight', () => {
  it('goes up from the box to the last message, then down back to the box', () => {
    const keys = ['a', 'b', 'c'];
    expect(stepHighlight(keys, null, 'up')).toBe('c');
    expect(stepHighlight(keys, 'c', 'up')).toBe('b');
    expect(stepHighlight(keys, 'a', 'up')).toBe('a');
    expect(stepHighlight(keys, 'b', 'down')).toBe('c');
    expect(stepHighlight(keys, 'c', 'down')).toBeNull();
    expect(stepHighlight(keys, null, 'down')).toBeNull();
    expect(stepHighlight([], null, 'up')).toBeNull();
  });
});

describe('chatJobs', () => {
  const started = [
    { sessionId: 'needs', title: 'Needs', projectRoot: '/p/seshboard', startedAt: 1 },
    { sessionId: 'failed', title: 'Failed', projectRoot: '/p/seshboard', startedAt: 2 },
    { sessionId: 'unread', title: 'Unread', projectRoot: '/p/seshboard', startedAt: 3 },
    { sessionId: 'running', title: 'Running', projectRoot: '/p/web', startedAt: 4 },
    { sessionId: 'background', title: 'Background', projectRoot: '/p/web', startedAt: 5 },
    { sessionId: 'idle', title: 'Idle', projectRoot: '/p/web', startedAt: 6 },
  ];
  it('reads each row status as waiting for you, to review, working or done, with its project and last activity', () => {
    const status: Record<string, RowStatus> = { needs: 'needs-you', failed: 'error', unread: 'unread', running: 'running', background: 'background', idle: 'idle' };
    const jobs = chatJobs(started, (id) => status[id], (id) => (id === 'running' ? 99 : null), (root) => root.split('/').at(-1)!);
    expect(jobs.map((j) => [j.id, j.state])).toEqual([
      ['needs', 'needs-you'],
      ['failed', 'needs-you'],
      ['unread', 'review'],
      ['running', 'running'],
      ['background', 'running'],
      ['idle', 'done'],
    ]);
    expect(jobs[3]).toMatchObject({ project: 'web', root: '/p/web', status: 'running', at: 99 })
    expect(jobs[1]!.status).toBe('error');;
    expect(jobs[0]!.at).toBe(1);
  });

  it('keeps a read job in To review while it is held, and puts one with work pending in To follow up', () => {
    const pending = { kind: 'uncommitted' as const, label: 'Uncommitted changes', action: 'commit' as const, actionLabel: 'Commit…' };
    const reviews: Record<string, { review: 'to-review' | 'follow-up' | null; followUp: typeof pending | null }> = { idle: { review: 'follow-up', followUp: pending } };
    const jobs = chatJobs(started, (id) => (id === 'idle' ? 'idle' : 'running'), () => null, (root) => root, (id) => reviews[id]);
    expect(jobs.find((j) => j.id === 'idle')).toMatchObject({ state: 'follow-up', followUp: true, pending });
    const held = chatJobs(started, (id) => (id === 'idle' ? 'idle' : 'running'), () => null, (root) => root, (id) => (id === 'idle' ? { review: 'to-review', followUp: pending } : undefined));
    expect(held.find((j) => j.id === 'idle')).toMatchObject({ state: 'review', followUp: false, pending });
    expect(jobs.find((j) => j.id === 'needs')).toMatchObject({ state: 'running', followUp: false, pending: null });
  });

  it("puts a job whose session is marked Done in Done, unread too, dated when it was marked", () => {
    const pending = { kind: 'uncommitted' as const, label: 'Uncommitted changes', action: 'commit' as const, actionLabel: 'Commit…' };
    const jobs = chatJobs(started, (id) => (id === 'idle' ? 'unread' : 'running'), () => 5, (root) => root, (id) => (id === 'idle' ? { review: 'done', followUp: null, doneAt: 50 } : { review: null, followUp: pending, doneAt: null }));
    expect(jobs.find((j) => j.id === 'idle')).toMatchObject({ state: 'done', followUp: false, at: 50 });
    // Reopened and working again: Done no longer holds it.
    expect(jobs.find((j) => j.id === 'needs')).toMatchObject({ state: 'running', at: 5 });
    expect(jobStateOf('unread', 'done')).toBe('done');
    expect(jobStateOf('needs-you', 'done')).toBe('needs-you');
  });
});

describe('relayItem', () => {
  it('is a row of its own, at the time it was sent', () => {
    const relay: CompanionRelay = { id: 'r1', companionId: 'c', chatSessionId: 'chat', sessionId: 'job-a', title: 'Fix', text: 'Go', quoteKey: 'u1', excerpt: 'Done', at: 5 };
    expect(relayItem(relay)).toEqual({ kind: 'companion-relay', key: 'companion-relay:r1', at: 5, relay });
  });
});

describe('a job’s pull request on its card (board 16)', () => {
  const started = (pr?: { number: number; url: string; state: 'open' | 'merged' | 'closed' } | null) => [{ sessionId: 'job-a', title: 'Fix', projectRoot: '/r', startedAt: 1, lane: 0, ...(pr !== undefined ? { pr } : {}) }];
  const jobOf = (pr?: { number: number; url: string; state: 'open' | 'merged' | 'closed' } | null) => chatJobs(started(pr), () => 'idle', () => null, () => 'acme')[0]!;

  it('has none, or the session’s, in its state’s tone', () => {
    expect(jobOf().pr).toBeNull();
    expect(jobOf(null).pr).toBeNull();
    const open = jobOf({ number: 212, url: 'https://github.com/o/r/pull/212', state: 'open' });
    expect(open.pr).toMatchObject({ number: 212, state: 'open' });
    expect(PR_TONE[open.pr!.state]).toBe('link');
    expect(PR_TONE[jobOf({ number: 212, url: 'u', state: 'merged' }).pr!.state]).toBe('ok');
    expect(PR_TONE[jobOf({ number: 212, url: 'u', state: 'closed' }).pr!.state]).toBe('muted');
  });

  it('shows one that appears while the card is shown: the next list of the companion carries it', () => {
    const before = jobOf(null);
    const after = jobOf({ number: 3, url: 'https://github.com/o/r/pull/3', state: 'open' });
    expect(before.pr).toBeNull();
    expect(after).toMatchObject({ id: before.id, pr: { number: 3 } });
  });
});

