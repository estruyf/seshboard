import { describe, expect, it } from 'vitest';
import { startOfDay, writeSessionUpdate, type CompanionQuestion } from '@seshboard/protocol/client';
import type { DisplayItem } from '../transcript/displayItems.ts';
import { aboutJobs, jobTags } from './companionJobs.ts';
import { chatJobs, threadMessage } from './companionReplyState.ts';
import { companionThreads, GENERAL, threadBoundary, threadItems } from './companionThreads.ts';
import { navPlace } from './threadNav.ts';
import { remoteInbox } from '../computers/remoteInbox.ts';
import { remoteDisplay } from '../computers/computerSessions.ts';

const day = startOfDay(Date.now());
const started = ['job-a', 'job-b', 'job-c'].map((sessionId) => ({ sessionId, title: sessionId, startedAt: day - 100, projectRoot: 'project' }));
const user = (key: string, text: string, at: number): DisplayItem => ({ kind: 'user', key, at, text, images: [], subagent: false });
const messages: DisplayItem[] = [
  user('start', 'Fix both', day),
  user('report', writeSessionUpdate({ sessionId: 'job-a', title: 'job-a', end: 'finished', did: ['Tests pass'], need: null, pr: null }), day + 1),
  { kind: 'text', key: 'both', text: 'job-a and job-b are ready.\nMore details', at: day + 2, subagent: false },
  user('reply', threadMessage('Ship it', started[0]!), day + 3),
];
const tags = jobTags(messages, started);
const overview = threadItems(messages, tags, new Map([['job-a', 'start']]), aboutJobs(messages, tags, started));

describe('companion inbox', () => {
  it('shows the same rows, counts and unread previews from a paired chat as from a local transcript', () => {
    const jobs = chatJobs(started, () => undefined, () => null, () => 'project');
    const seen = { 'job-a': day + 1, general: day };
    const local = companionThreads(overview, jobs, new Map(), seen, [], 'Nova', false, day);
    const { items } = remoteDisplay(messages.flatMap((item) => item.kind === 'user' || item.kind === 'text' ? [{
      uuid: item.key, role: item.kind === 'user' ? 'user' as const : 'assistant' as const, timestamp: item.at,
      parentToolUseId: null, blocks: [{ type: 'text' as const, text: item.text }],
    }] : []));
    const remote = remoteInbox('mac', {
      id: 'nova', name: 'Nova', sessionId: 'chat', state: 'idle', paused: false, working: 0, needsYou: 0, projects: 'All projects',
      started: started.map((s) => s.sessionId),
      startedSessions: started.map((s) => ({ id: s.sessionId, title: s.title, startedAt: s.startedAt, lane: 0 })),
    }, { sessions: [], prompts: [] }, items, [], seen, day);
    expect(remote.threads.counts).toEqual(local.counts);
    expect(remote.threads.rows.map(({ job, ...row }) => ({ ...row, id: remote.raw.get(row.id) }))).toEqual(local.rows.map(({ job, ...row }) => row));
  });

  it('keeps the prompt in general and shares the companion’s update, not the report or reply', () => {
    expect(overview.general).toEqual([messages[0]]);
    expect(overview.byId.get('job-a')).toEqual(messages.slice(1));
    expect(overview.byId.get('job-b')).toEqual([messages[2]]);
  });

  it('puts the chat with the companion first, orders jobs by activity, counts messages after each visit and groups only active questions', () => {
    const jobs = chatJobs(started, (id) => id === 'job-a' ? 'running' : id === 'job-b' ? 'needs-you' : 'idle', () => null, () => 'project');
    const questions = (['open', 'later', 'answered'] as const).map((state): CompanionQuestion => ({ id: state, state, askedAt: day, question: 'Ship?', choices: ['Yes'], job: null, companionId: 'nova' }));
    const inbox = companionThreads(overview, jobs, new Map([['t', { title: 'Queued', at: day + 4 }]]), { 'job-a': day + 1, general: day }, questions, 'Nova', false, day);
    expect(inbox.rows.map((row) => [row.id, row.fresh, row.today])).toEqual([
      [GENERAL, 0, true], ['queued:t', 0, true], ['job-a', 2, true], ['job-b', 1, true], ['job-c', 0, false],
    ]);
    expect(inbox.rows[2]?.preview).toBe('Ship it');
    expect(inbox.rows[3]?.preview).toBe('job-a and job-b are ready.');
    expect(inbox.counts).toEqual({ 'needs-you': 2, running: 1, review: 0, 'follow-up': 0, done: 0 });
    expect(inbox.groups.later.map((q) => q.id)).toEqual(['later']);
    const order = inbox.rows.filter((row) => row.state !== 'queued').map((row) => row.id);
    expect(navPlace(order, 'job-b')).toMatchObject({ previous: 'job-a', next: 'job-c' });
    expect(navPlace(order, GENERAL)).toMatchObject({ previous: null, next: 'job-a' });
  });

  it('opens only the unread tail, or the last three messages if caught up', () => {
    expect(threadBoundary(messages, day + 1)).toEqual({ earlier: 2, fresh: 2, key: 'both' });
    expect(threadBoundary(messages, day + 3)).toEqual({ earlier: 1, fresh: 0, key: 'report' });
  });
});
