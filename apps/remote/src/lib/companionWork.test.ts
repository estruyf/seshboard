import { describe, expect, it } from 'vitest';
import { CANVAS_RETURNED } from '@seshboard/protocol/client';
import { waitingCount, type RemoteCompanion, type RemotePrompt, type RemoteSession } from '@seshboard/protocol/remote-client';
import { canvasChangesOf, companionJobs, companionWaiting, overviewLists, promptWaits } from './companionWork.ts';

const NOW = new Date(2026, 11, 7, 15, 0).getTime();
const session = (id: string, status: string) => ({ id, title: `Session ${id}`, projectName: 'app', status, updatedAt: NOW - 1000 }) as RemoteSession;
const prompt = (sessionId: string, toolName: string, input: unknown, over: Partial<RemotePrompt> = {}) => ({ requestId: `r-${sessionId}`, sessionId, toolName, input, title: null, description: null, alwaysLabel: null, createdAt: NOW - 500, ...over }) as RemotePrompt;
const started = (id: string, over: object = {}) => ({ id, title: `Session ${id}`, startedAt: NOW - 5000, lane: 2, ...over });
const companion = (over: Partial<RemoteCompanion> = {}): RemoteCompanion => ({
  id: 'c1', name: 'Nova', sessionId: 'own', projects: 'All projects', paused: false, state: 'idle', working: 0, needsYou: 0, started: ['a', 'b', 'c', 'gone'],
  startedSessions: [
    started('a'), started('b', { followUp: { kind: 'unpushed', label: 'Not pushed' } }), started('c'), started('gone', { doneAt: NOW - 100 }),
    started('remote:x:y', { computer: { name: 'mystic', offline: true, status: 'idle', unread: true, asking: false, projectName: 'site', updatedAt: NOW - 900 } }),
  ],
  ...over,
});
const sessions = [session('a', 'needs-you'), session('b', 'idle'), session('c', 'working'), session('own', 'idle')];

describe('a companion’s sessions on the phone', () => {
  it('lists those here, in Done and on another computer, with where each stands', () => {
    expect(companionJobs(companion(), sessions).map((job) => [job.id, job.state, job.pending, job.listed, job.where])).toEqual([
      ['a', 'needs-you', null, true, null],
      ['b', 'follow-up', 'Not pushed', true, null],
      ['c', 'running', null, true, null],
      ['gone', 'done', null, false, null],
      ['remote:x:y', 'review', null, false, 'mystic'],
    ]);
  });

  it('puts what needs you first in Overview, and what finished today under Done today', () => {
    const lists = overviewLists(companionJobs(companion(), sessions), NOW);
    expect(lists.alive.map((job) => job.id)).toEqual(['a', 'c', 'remote:x:y', 'b']);
    expect(lists.done.map((job) => job.id)).toEqual(['gone']);
  });

  it('counts its questions, its sessions’ requests and its own as waiting on you, and the rest as a look', () => {
    const question = { id: 'q', job: 'a', question: 'Push it?', choices: ['Yes', 'No'], askedAt: NOW - 9000, later: false };
    const prompts = [prompt('a', 'Bash', { command: 'npm test\nnpm run build' }), prompt('own', 'ExitPlanMode', { plan: '# Do it' }), prompt('other', 'Bash', { command: 'ls' })];
    const waiting = companionWaiting(companion({ questions: [question], suggestions: [{ id: 's', text: 'Fix it', project: null }] }), { sessions, prompts }, NOW);
    expect(waiting.call.map((item) => [item.kind, item.title, item.want])).toEqual([['question', 'Push it?', 'Asked you'], ['request', 'npm test', 'Wants to run'], ['own', 'Do it', 'Wants to start']]);
    expect(waitingCount(waiting)).toBe(3);
    expect(waiting.look.map((item) => item.kind)).toEqual(['look', 'look', 'suggestion']);
  });

  it('keeps out what you put off until its time', () => {
    const one = companionWaiting(companion({ later: [{ item: 'a:r-a', until: NOW + 1000 }] }), { sessions, prompts: [prompt('a', 'Bash', { command: 'ls' })] }, NOW);
    expect(one.call).toEqual([]);
    expect(one.later.upcoming.map((item) => item.job)).toEqual(['a']);
  });

  it('reads which cards ask you to decide from the cards, for a computer that doesn’t say', () => {
    const card = (id: string, kind: string, state = 'open') => ({ id, kind, state, title: id, at: NOW }) as never;
    const cards = [card('duty', 'proposal'), card('done', 'proposal', 'done'), card('did', 'did')];
    const none = { sessions: [], prompts: [] };
    expect(companionWaiting(companion({ started: [], startedSessions: [] }), none, NOW, cards).call.map((item) => item.id)).toEqual(['duty']);
    expect(companionWaiting(companion({ started: [], startedSessions: [], decides: [] }), none, NOW, cards).call).toEqual([]);
  });

  it('names an approval by its title', () => {
    expect(promptWaits(prompt('a', 'x', {}, { title: 'Nova wants to save a schedule', approval: {} as never }))).toEqual({ text: 'Nova wants to save a schedule', want: 'Yours to decide' });
  });

  it('finds what changed on its canvas, the newest first', () => {
    const step = (id: string, canvas: string) => ({ type: 'tool_use' as const, id, name: 'mcp__seshboard__canvas_action', input: { canvas, action: 'x' }, truncated: false });
    const items = [{ kind: 'run' as const, key: 'm:0', steps: [step('1', 'this-week'), step('2', 'other')] }, { kind: 'run' as const, key: 'n:0', steps: [step('3', 'This week')] }];
    const result = { text: `${CANVAS_RETURNED}\n${JSON.stringify({ changed: { title: 'Thursday' } })}`, isError: false };
    const found = canvasChangesOf(items, new Map([['1', result], ['2', result], ['3', result]]), 'This week', (key) => (key === 'm:0' ? 1 : 2));
    expect(found.map((one) => [one.call.callId, one.at])).toEqual([['3', 2], ['1', 1]]);
  });
});
