import { describe, expect, it } from 'vitest';
import { CANVAS_RETURNED, writeSessionUpdate, type CompanionCard, type RemoteCompanion } from '@seshboard/protocol/client';
import { detailedModel } from '../detailed/detailedModel.ts';
import type { DisplayItem } from '../transcript/displayItems.ts';
import { remoteFlow, remoteJobs, remoteRelays, remoteRowOf } from './remoteJobs.ts';

const companion: RemoteCompanion = {
  id: 'nova', name: 'Nova', sessionId: 'chat', projects: 'All projects', paused: false, state: 'idle', working: 0, needsYou: 0,
  started: ['job-a', 'job-b'], startedSessions: [
    { id: 'job-a', title: 'Login form', startedAt: 1, lane: 3, summary: { lines: ['Ready'], at: 2 }, doneAt: 9 },
    { id: 'job-b', title: 'Cache tiles', startedAt: 1 },
  ],
  questions: [{ id: 'q', job: 'job-a', question: 'Ship?', context: 'CI passed.', choices: ['Yes'], later: false, askedAt: 5 }],
};
const user = (key: string, text: string, at: number): DisplayItem => ({ kind: 'user', key, text, images: [], at, subagent: false });
const says = (key: string, text: string, at: number): DisplayItem => ({ kind: 'text', key, text, at, subagent: false });
const call = (key: string, name: string, input: unknown, text: string, at: number): DisplayItem => ({ kind: 'tool', key, at, id: key, name, input, inputTruncated: false, result: { text, isError: false, truncated: false, images: [], at }, subagent: false });
const card = (id: string, at: number): CompanionCard => ({ id, companionId: 'nova', at, kind: 'notice', icon: 'info', title: id, line: '', items: [], footer: null, actions: [], state: 'open', ref: null, tokens: null });

describe('a companion on another computer', () => {
  const known = remoteJobs('mac', companion, { sessions: [], prompts: [] });

  it('knows its sessions by their rows here and by their own ids there', () => {
    expect([...known.jobs.keys()]).toEqual(['remote:mac:job-a', 'remote:mac:job-b']);
    expect(known.jobs.get('remote:mac:job-a')).toMatchObject({ title: 'Login form', lane: 3, state: 'done', at: 9 });
    expect(known.threadJobs[0]).toEqual({ id: 'remote:mac:job-a', sessionId: 'job-a', title: 'Login form', startedAt: 1 });
    expect(known.questions[0]).toMatchObject({ id: 'q', job: 'remote:mac:job-a', state: 'open' });
  });

  it('makes one request that starts two sessions one thread, as a chat here does', () => {
    const items = [
      user('ask', 'Do both', 1),
      call('a', 'mcp__seshboard__start_session', { title: 'Login form' }, 'Started "Login form" as session job-a, in its own worktree.', 1),
      call('b', 'mcp__seshboard__start_session', { title: 'Cache tiles' }, 'Started "Cache tiles" as session job-b, in its own worktree.', 1),
      says('on it', 'On it.', 2),
      user('report', writeSessionUpdate({ sessionId: 'job-a', title: 'Login form', end: 'finished', did: ['Ready'], need: null, pr: null }), 3),
      says('done', 'Login form is ready. Ship?', 4),
    ];
    const relays = remoteRelays('mac', companion, [{ id: 'r', sessionId: 'job-b', text: 'Go on', title: 'Cache tiles', at: 6, quoteKey: '', excerpt: '' }]);
    const flow = remoteFlow(items, [], [], relays, true);
    const model = detailedModel({ ...flow, jobs: known.threadJobs, questions: known.questions, handled: [], now: 7 });
    expect(model.main.map((row) => row.key)).toEqual(['ask']);
    expect(model.asks.threads.get('ask')?.jobs).toEqual(['remote:mac:job-a', 'remote:mac:job-b']);
    expect(model.inThread('ask').map((row) => row.key)).toEqual(['on it', 'report', 'done', 'companion-relay:r']);
    expect(model.under.get('on it')?.map((row) => row.key)).toEqual(['activity:a']);
    expect(model.asked.get('done')?.[0]).toMatchObject({ id: 'q', question: 'Ship?' });
  });

  it('keeps what is older than the first loaded message for Show earlier messages', () => {
    const items = [says('a1', 'Hello', 10)];
    expect(remoteFlow(items, [], [card('old', 5), card('new', 12)], [], false).rows.map((row) => row.key)).toEqual(['a1', 'companion-card:new']);
    expect(remoteFlow(items, [], [card('old', 5)], [], true).rows.map((row) => row.key)).toEqual(['companion-card:old', 'a1']);
  });

  it('draws a run of steps as one line, a canvas’s change as its card, and no thinking', () => {
    const change = call('c', 'mcp__seshboard__canvas_action', { canvas: 'Kanban', action: 'add' }, `${CANVAS_RETURNED}${JSON.stringify({ changed: { title: 'Added a card' } })}`, 3);
    const { rows } = remoteFlow([call('t', 'Read', { file_path: '/a' }, 'ok', 1), change, { kind: 'thinking', key: 'th', at: 4, text: 'hm', subagent: false }], [], [], [], true);
    expect(rows.map((row) => remoteRowOf(row)?.kind ?? null)).toEqual(['tools', 'change', null]);
  });
});
