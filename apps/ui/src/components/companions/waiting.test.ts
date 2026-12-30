import { describe, expect, it } from 'vitest';
import { waitingCount, waitingList, type PermissionRequest } from '@seshboard/protocol/client';
import type { ChatJob } from './companionReplyState.ts';
import type { JobAsk } from './jobAsk.ts';
import { countedJobs, jobKeyThere, ownRequests, waitingAsk, waitingJob } from './waiting.ts';

const request = (over: Partial<PermissionRequest> = {}): PermissionRequest => ({ requestId: 'r1', sessionId: 'job-a', toolName: 'Bash', input: { command: 'npm test' }, createdAt: 5, title: null, ...over }) as PermissionRequest;
const local = (over: Partial<PermissionRequest> = {}): JobAsk => ({ kind: 'local', request: request(over) });
const job = (over: Partial<ChatJob> = {}): ChatJob => ({ id: 'job-a', title: 'Fix login redirect', state: 'needs-you', status: 'needs-you', at: 9, pending: null, ...over }) as ChatJob;

describe('what a session asks, in the list', () => {
  it('says what it wants, and its words without "Asks"', () => {
    expect(waitingAsk(local())).toMatchObject({ id: 'r1', want: 'Wants to run', at: 5 });
    expect(waitingAsk(local())!.text).not.toMatch(/^Asks/);
    expect(waitingAsk(local({ toolName: 'AskUserQuestion', input: { questions: [{ question: 'Which branch?', options: [] }] } }))).toMatchObject({ want: 'Asked you', text: 'Which branch?' });
    expect(waitingAsk(local({ toolName: 'ExitPlanMode', input: { plan: 'x' } }))).toMatchObject({ want: 'Wants to start' });
    expect(waitingAsk(null)).toBeNull();
  });

  it('keeps an ask only while the session needs you', () => {
    expect(waitingJob(job(), local()).ask).not.toBeNull();
    expect(waitingJob(job({ state: 'running', status: 'running' }), local()).ask).toBeNull();
  });
});

describe('one count for the tab, the rail and the sidebar', () => {
  it('counts a session that needs you once, whether the row’s status or the chat’s job says so', () => {
    const started = [{ sessionId: 'job-a', title: 'Fix login redirect', projectRoot: '/r', startedAt: 1, kind: 'worker' as const, lane: 0 }, { sessionId: 'job-b', title: 'Docs', projectRoot: '/r', startedAt: 1, kind: 'worker' as const, lane: 1 }];
    const rail = countedJobs(started, (id) => (id === 'job-a' ? 'needs-you' : 'running'), () => local());
    const tab = [waitingJob(job(), local()), waitingJob(job({ id: 'job-b', state: 'running', status: 'running' }), null)];
    const count = (jobs: typeof tab) => waitingCount(waitingList({ questions: [], jobs }, 10));
    expect(count(rail)).toBe(1);
    expect(count(tab)).toBe(1);
  });

  it('adds what the companion’s own session asks, and nothing of another one', () => {
    expect(ownRequests([request({ sessionId: 'chat' }), request({ requestId: 'r2', sessionId: 'other' })], 'chat').map((one) => one.id)).toEqual(['r1']);
    expect(ownRequests([request()], null)).toEqual([]);
    expect(ownRequests([request({ sessionId: 'chat', toolUseId: 'call', agentId: null })], 'chat')[0]!.call).toEqual({ toolUseId: 'call', subagent: false, createdAt: 5 });
  });
});

it('keeps Later on a paired computer by the session’s own id there', () => {
  expect(jobKeyThere('remote:mac:job-a', 'mac')).toBe('job-a');
  expect(jobKeyThere('remote:pc:job-a', 'mac')).toBeUndefined();
  expect(jobKeyThere('job-a', null)).toBeUndefined();
});
