import { describe, expect, it } from 'vitest';
import { writeAgentMessage, writeCompanionReply, writeSessionUpdate } from '@seshboard/protocol/client';
import type { DisplayItem } from '../transcript/displayItems.ts';
import { aboutJobs, askedIn, jobOf, jobStarts, jobTags, turnWork } from './companionJobs.ts';

const started = [{ sessionId: 'job-a' }, { sessionId: 'job-b' }];

const user = (key: string, text: string): DisplayItem => ({ kind: 'user', key, at: null, text, images: [], subagent: false });
const text = (key: string, value = 'Noted.'): DisplayItem => ({ kind: 'text', key, at: null, text: value, subagent: false });
const tool = (key: string, name: string, input: unknown, result: string | null = null): DisplayItem => ({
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
const update = (key: string, sessionId: string, title = 'Fix login redirect') => user(key, writeSessionUpdate({ sessionId, title, end: 'finished', did: ['Opened PR #212'], need: null, pr: null }));
const startCall = (key: string, sessionId: string) => tool(key, 'mcp__seshboard__start_session', { title: 'Fix' }, `The user allowed it. Started "Fix" in acme as session ${sessionId}, in its own worktree.`);

describe('askedIn: the message a question was asked in (See)', () => {
  const ask = (key: string, question: string, job?: string) => tool(key, 'mcp__seshboard__ask_user', { question, choices: ['Yes'], ...(job ? { job } : {}) }, 'Asked.');
  const why = 'The fix is on its branch and the tests pass, so it can go to dev now.';
  const q = (question: string, job: string | null = null) => ({ question, job });

  it('is the companion’s own words beside the call in that turn, the side that says more', () => {
    expect(askedIn([user('u1', 'Go'), text('a1', why), ask('t1', 'Push it?'), text('a2', 'I asked you on a card.'), user('u2', 'Hm'), text('a3', `${why} ${why}`)], q('push it'))).toBe('a1');
    expect(askedIn([user('u1', 'Go'), text('a1', 'One moment.'), ask('t1', 'Push it?'), text('a2', why)], q('Push it?'))).toBe('a2');
  });

  it('is the last ask about the same job, one on another computer too', () => {
    const items = [user('u1', 'Go'), text('a1'), ask('t1', 'Push it?', 'job-a'), user('u2', 'And?'), text('a2'), ask('t2', 'Push it?', 'remote:m:x1'), user('u3', 'Again'), text('a3'), ask('t3', 'Push it?', 'job-a')];
    expect(askedIn(items, q('Push it?', 'job-a'))).toBe('a3');
    expect(askedIn(items, q('Push it?', 'remote:m:x1'))).toBe('a2');
  });

  it('is the call itself in a turn without words, and null when the chat has no such call', () => {
    expect(askedIn([user('u1', 'Go'), ask('t1', 'Push it?'), user('u2', 'Ok'), text('a2')], q('Push it?'))).toBe('t1');
    expect(askedIn([user('u1', 'Go'), text('a1')], q('Push it?'))).toBeNull();
    expect(askedIn([ask('t1', 'Push it?', 'job-a')], q('Push it?'))).toBeNull();
  });
});

describe('jobTags', () => {
  it('tags a session update with its session, and the companion’s answer after it', () => {
    const items = [update('u1', 'job-a'), text('a1'), text('a2')];
    expect(jobTags(items, started)).toEqual(['job-a', 'job-a', 'job-a']);
  });

  it('tags a start_session call with the session it started', () => {
    const items = [user('p1', 'Fix the login redirect'), startCall('t1', 'job-a'), text('a1', 'Started it.')];
    expect(jobTags(items, started)).toEqual([null, 'job-a', null]);
    expect(jobOf(items, 1, started)).toBe('job-a');
  });

  it('reads a session id from the result even before the companion lists it', () => {
    const items = [user('p1', 'Go'), startCall('t1', 'job-new')];
    expect(jobTags(items, started)[1]).toBe('job-new');
  });

  it('tags your reply with the job of what it quotes, and the turn after it', () => {
    const reply = writeCompanionReply({ to: { key: 'u1', who: 'companion', job: { sessionId: 'job-b', title: 'Docs' }, excerpt: 'Done' }, text: 'And the README?' });
    const items = [user('r1', reply), text('a1')];
    expect(jobTags(items, started)).toEqual(['job-b', 'job-b']);
  });

  it('leaves a reply without a job, and its turn, untagged', () => {
    const reply = writeCompanionReply({ to: { key: 'u1', who: 'you', job: null, excerpt: 'Hi' }, text: 'And?' });
    expect(jobTags([user('r1', reply), text('a1')], started)).toEqual([null, null]);
  });

  it('leaves a turn your plain message started untagged', () => {
    const items = [update('u1', 'job-a'), text('a1'), user('p1', 'What else is on?'), text('a2')];
    expect(jobTags(items, started)).toEqual(['job-a', 'job-a', null, null]);
  });

  it('leaves the text of a turn that touches several jobs untagged, and gives each call its own job', () => {
    const items = [update('u1', 'job-a'), tool('t1', 'mcp__seshboard__message_session', { session_id: 'job-b', text: 'Wait for A' }, 'Sent.'), text('a1')];
    expect(jobTags(items, started)).toEqual(['job-a', 'job-b', null]);
    const starting = [update('u1', 'job-a'), startCall('t1', 'job-b'), text('a1')];
    expect(jobTags(starting, started)).toEqual(['job-a', 'job-b', null]);
  });

  it('keeps the job through a turn that only reads that session, the call with it', () => {
    const items = [update('u1', 'job-a'), tool('t1', 'mcp__seshboard__read_session', { session_id: 'job-a' }, '…'), text('a1')];
    expect(jobTags(items, started)).toEqual(['job-a', 'job-a', 'job-a']);
  });

  it('puts a message_session call on a job, and the reply after it, with the job (Nova, 10 December)', () => {
    // A Session update, message_session with wait, then the companion's summary to the user.
    const items = [update('u1', 'job-a'), tool('t1', 'mcp__seshboard__message_session', { session: 'job-a', text: 'Reply in short', wait: true }, '"Fix" finished its turn.'), text('a1', 'Editing a schedule now saves it.')];
    expect(jobTags(items, started)).toEqual(['job-a', 'job-a', 'job-a']);
  });

  it('puts a call on a job in a turn you started with the job, and leaves the reply in the overview', () => {
    const items = [user('p1', 'Ask A how it goes'), tool('t1', 'mcp__seshboard__message_session', { session: 'job-a', text: 'How is it going?' }, 'Sent.'), text('a1', 'Asked.')];
    expect(jobTags(items, started)).toEqual([null, 'job-a', null]);
    // The message to it is in its thread, not where it began.
    expect(jobStarts(items, jobTags(items, started)).has('job-a')).toBe(false);
  });

  it('ties a start that waited in the queue to the session Seshboard started for it later', () => {
    const queued = tool('t1', 'mcp__seshboard__start_session', { title: 'Collapsible Companions section in the sidebar' }, 'The user allowed it. "Collapsible Companions section in the sidebar" waits in the queue: You\'re at your focus limit (3 of 3). It starts when a slot frees. Seshboard starts it by itself in Seshboard. Do not start it again.');
    const items = [user('p1', 'make the companions section also collapsable'), { ...queued, at: 1_000 } as DisplayItem, text('a1', 'I queued it.'), update('u1', 'job-q')];
    const jobs = [...started, { sessionId: 'job-old', title: 'Collapsible Companions section in the sidebar', startedAt: -600_000 }, { sessionId: 'job-q', title: 'Collapsible Companions section in the sidebar', startedAt: 3_000 }];
    const tags = jobTags(items, jobs);
    expect(tags).toEqual([null, 'job-q', null, 'job-q']);
    expect(jobStarts(items, tags)).toEqual(new Map([['job-q', 'p1']]));
    // Not started yet: no job.
    expect(jobTags(items, started)[1]).toBeNull();
  });

  it('tags a message a started session sent', () => {
    const items = [user('m1', writeAgentMessage({ sessionId: 'job-a', title: 'Fix', computer: null, text: 'Which URL?' })), text('a1')];
    expect(jobTags(items, started)).toEqual(['job-a', 'job-a']);
  });

  it('finds each job’s starting message', () => {
    const items = [user('p1', 'Fix the login and the docs'), startCall('t1', 'job-a'), startCall('t2', 'job-b'), text('a1'), update('u1', 'job-a')];
    const tags = jobTags(items, started);
    expect(jobStarts(items, tags)).toEqual(new Map([['job-a', 'p1'], ['job-b', 'p1']]));
  });
});

describe('turnWork: what your message led to, under it in the chat', () => {
  const work = (items: DisplayItem[], jobs = started) => {
    const tags = jobTags(items, jobs);
    return turnWork(items, tags, jobs, aboutJobs(items, tags, jobs));
  };
  const message = (key: string, sessionId: string, result = 'Sent.') => tool(key, 'mcp__seshboard__message_session', { sessionId, message: 'Also the tests.' }, result);

  it('lists the sessions it started and wrote to, with its answer when that went to their threads', () => {
    const items = [user('u1', 'Fix the login'), startCall('t1', 'job-a'), text('a1', '**Started** job-a for the login.\nMore detail.'), user('u2', 'Add tests to it'), message('t2', 'job-a'), text('a2', 'Told job-a to add tests.')];
    const out = work(items);
    expect(out.get('u1')).toEqual({ jobs: [{ job: 'job-a', kind: 'started' }], reply: 'Started job-a for the login.' });
    expect(out.get('u2')).toEqual({ jobs: [{ job: 'job-a', kind: 'sent' }], reply: 'Told job-a to add tests.' });
  });

  it('has no answer when the last words stay in the chat, and nothing for a message that led to no work', () => {
    const items = [user('u1', 'Start two'), startCall('t1', 'job-a'), startCall('t2', 'job-b'), text('a1', 'Both are running.'), user('u2', 'Thanks'), text('a2', 'Any time.')];
    expect(work(items).get('u1')).toEqual({ jobs: [{ job: 'job-a', kind: 'started' }, { job: 'job-b', kind: 'started' }], reply: null });
    expect(work(items).has('u2')).toBe(false);
  });

  it('works for a job on another computer and for a call still running, and leaves out reports', () => {
    const remote = [{ sessionId: 'remote:mac:x1', title: 'On the Mac' }];
    const items = [user('u1', 'Nudge it'), message('t1', 'remote:mac:x1'), user('u2', 'Again'), tool('t2', 'mcp__seshboard__message_session', { sessionId: 'remote:mac:x1' }, null), update('r1', 'remote:mac:x1')];
    const out = work(items, remote);
    expect(out.get('u1')?.jobs).toEqual([{ job: 'remote:mac:x1', kind: 'sent' }]);
    expect(out.get('u2')?.jobs).toEqual([{ job: 'remote:mac:x1', kind: 'sent' }]);
    expect(out.has('r1')).toBe(false);
  });
});
