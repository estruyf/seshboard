import { expect, it } from 'vitest';
import { writeSessionUpdate, type RemoteCompanion } from '@seshboard/protocol/client';
import { remoteInbox } from './remoteInbox.ts';

it('attributes paired messages before qualifying the jobs, reports, questions and relay destinations', () => {
  const companion: RemoteCompanion = {
    id: 'nova', name: 'Nova', sessionId: 'chat', projects: 'All projects', paused: false, state: 'idle', working: 0, needsYou: 0,
    started: ['job-a', 'job-b'], startedSessions: [
      { id: 'job-a', title: 'Login form', startedAt: 1, lane: 3, summary: { lines: ['Ready'], at: 2 }, startedFrom: { key: 'start', excerpt: 'Do both' } },
      { id: 'job-b', title: 'Cache tiles', startedAt: 1 },
    ],
    questions: [{ id: 'q', job: 'job-a', question: 'Ship?', context: 'CI passed.', choices: ['Yes'], later: false, askedAt: 5 }],
  };
  const model = remoteInbox('mac', companion, { sessions: [], prompts: [] }, [
    { kind: 'user', key: 'start', text: 'Do both', images: [], at: 1, subagent: false },
    { kind: 'user', key: 'report', text: writeSessionUpdate({ sessionId: 'job-a', title: 'Login form', end: 'finished', did: ['Ready'], need: null, pr: null }), images: [], at: 2, subagent: false },
    { kind: 'text', key: 'both', text: 'Login form and Cache tiles are ready.', at: 3, subagent: false },
  ], [{ id: 'r', sessionId: 'job-a', text: 'Go', title: 'Login form', at: 4, quoteKey: '', excerpt: '' }], { 'job-a': 2 }, 5);
  expect(model.history.general.map((i) => i.key)).toEqual(['start']);
  expect(model.history.byId.get('remote:mac:job-a')?.map((i) => i.key)).toEqual(['report', 'both', 'companion-relay:r']);
  expect(model.history.byId.get('remote:mac:job-b')?.map((i) => i.key)).toEqual(['both']);
  expect(model.threads.rows.find((r) => r.job)).toMatchObject({ id: 'remote:mac:job-a', lane: 3, fresh: 2 });
  expect(model.threads.rows[0]?.id).toBe('general');
  expect(model.threads.groups.cards['needs-you'][0]).toMatchObject({ question: { job: 'remote:mac:job-a', context: 'CI passed.' } });
});
