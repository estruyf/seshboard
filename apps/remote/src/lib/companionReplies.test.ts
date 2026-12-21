import { describe, expect, it } from 'vitest';
import { parseCompanionReply } from '@seshboard/protocol/remote-client';
import { companionPhoneJobs, phoneCardLine, phoneJobs, phoneJobSteps, phoneKeyOf, phoneMoveOn, phoneStartedLine, phoneThreadMessage, phoneThreadSend, isTap, swipeAxis, swipeReplies } from './companionReplies.ts';

describe('replying on the phone', () => {
  it('replies on a swipe to the right that goes far enough, not on a scroll', () => {
    expect(swipeReplies(70, 10)).toBe(true);
    expect(swipeReplies(40, 0)).toBe(false);
    expect(swipeReplies(70, 60)).toBe(false);
    expect(swipeReplies(-80, 0)).toBe(false);
  });

  it('follows a finger that goes right, and leaves a scroll and a long press alone', () => {
    expect(swipeAxis(5, 3)).toBeNull();
    expect(swipeAxis(12, 4)).toBe('x');
    expect(swipeAxis(12, 12)).toBe('y');
    expect(swipeAxis(-20, 0)).toBe('y');
    expect(swipeAxis(12, 0, 500)).toBe('y');
  });

  it('takes a short touch in one place for a tap, not a long press or the end of a selection', () => {
    const tap = { dx: 2, dy: 3, heldFor: 90, selected: false };
    expect(isTap(tap)).toBe(true);
    expect(isTap({ ...tap, heldFor: 500 })).toBe(false);
    expect(isTap({ ...tap, dy: 30 })).toBe(false);
    expect(isTap({ ...tap, selected: true })).toBe(false);
  });
});

describe('previous and next on a job\'s page', () => {
  const job = (id: string, state: 'needs-you' | 'review' | 'done' | 'running', at: number) => ({ id, title: id, project: 'p', status: 'idle', state, at, startedAt: at, lane: 0, pr: null, followUp: false });
  const jobs = [job('a', 'review', 10), job('b', 'review', 20), job('c', 'review', 30), job('w', 'running', 5)];
  const all = () => true;

  it('goes through the jobs in its state, in their order, with "2 of 3" and no wrapping', () => {
    // To review: newest first.
    expect(phoneJobSteps(jobs, 'b', all)).toEqual({ index: 2, total: 3, previous: 'c', next: 'a' });
    expect(phoneJobSteps(jobs, 'c', all)).toMatchObject({ previous: null, next: 'b' });
    expect(phoneJobSteps(jobs, 'a', all)).toMatchObject({ previous: 'b', next: null });
    // The only one in its state: nothing to step through.
    expect(phoneJobSteps(jobs, 'w', all)).toBeNull();
  });

  it('goes from the longest waiting in Needs you, and by start while they work', () => {
    const waiting = [job('a', 'needs-you', 10), job('b', 'needs-you', 20)];
    expect(phoneJobSteps(waiting, 'a', all)).toMatchObject({ index: 1, next: 'b' });
    const working = [{ ...job('a', 'running', 90), startedAt: 1 }, { ...job('b', 'running', 10), startedAt: 2 }];
    expect(phoneJobSteps(working, 'b', all)).toMatchObject({ index: 1, next: 'a' });
  });

  it('skips the jobs the phone cannot open', () => {
    expect(phoneJobSteps(jobs, 'b', (id) => id !== 'a')).toEqual({ index: 2, total: 2, previous: 'c', next: null });
  });

  it('moves on after Done to the next job in its state, else the one before, else none', () => {
    expect(phoneMoveOn(phoneJobSteps(jobs, 'b', all))).toBe('a');
    expect(phoneMoveOn(phoneJobSteps(jobs, 'a', all))).toBe('b');
    expect(phoneMoveOn(null)).toBeNull();
  });
});

describe('phoneJobs', () => {
  it('lists every job the phone knows, with its state, project and last activity', () => {
    const sessions = [
      { id: 'old', title: 'Old', projectName: 'p', status: 'idle', updatedAt: 1 },
      { id: 'unread', title: 'Unread', projectName: 'p', status: 'unread', updatedAt: 2 },
      { id: 'working', title: 'Working', projectName: 'web', status: 'working', updatedAt: 3 },
      { id: 'background', title: 'Background', projectName: 'p', status: 'background', updatedAt: 4 },
      { id: 'needs', title: 'Needs', projectName: 'p', status: 'needs-you', updatedAt: 5 },
    ];
    const jobs = phoneJobs(['old', 'unread', 'working', 'background', 'needs', 'gone'], sessions);
    expect(jobs.map((j) => [j.id, j.state])).toEqual([
      ['old', 'done'],
      ['unread', 'review'],
      ['working', 'running'],
      ['background', 'running'],
      ['needs', 'needs-you'],
    ]);
    // An older computer says no start: the list's place (newest last) stands for it.
    expect(jobs[2]).toEqual({ id: 'working', title: 'Working', project: 'web', status: 'working', state: 'running', followUp: false, at: 3, startedAt: 2, lane: 0, pr: null });
  });

  it('puts a read job with work pending under To follow up, an unread one under To review, and a cleared one in Done', () => {
    const sessions = [
      { id: 'read', title: 'Read', projectName: 'p', status: 'idle', updatedAt: 1 },
      { id: 'unread', title: 'Unread', projectName: 'p', status: 'unread', updatedAt: 2 },
      { id: 'clear', title: 'Clear', projectName: 'p', status: 'idle', updatedAt: 3 },
    ];
    const jobs = phoneJobs(['read', 'unread', 'clear'], sessions, new Map(), new Map(), new Map(), new Set(['read', 'unread']));
    expect(jobs.map((j) => [j.id, j.state, j.followUp])).toEqual([
      ['read', 'follow-up', true],
      ['unread', 'review', false],
      ['clear', 'done', false],
    ]);
  });

  it('puts a job whose session was marked Done in Done, read or not, and still lists it once it left the list', () => {
    const sessions = [
      { id: 'unread', title: 'Unread', projectName: 'p', status: 'unread', updatedAt: 2 },
      { id: 'working', title: 'Working', projectName: 'p', status: 'working', updatedAt: 3 },
    ];
    const done = new Map([['unread', { doneAt: 9, title: 'Unread' }], ['working', { doneAt: 1, title: 'Working' }], ['gone', { doneAt: 8, title: 'Gone' }]]);
    const jobs = phoneJobs(['unread', 'working', 'gone'], sessions, new Map(), new Map(), new Map(), new Set(['unread']), done);
    expect(jobs.map((j) => [j.id, j.state, j.at])).toEqual([
      ['unread', 'done', 9],
      // Working again: what it does now shows.
      ['working', 'running', 3],
      ['gone', 'done', 8],
    ]);
    // When it was marked Done goes with the job, so what came before is no longer new.
    expect(jobs.map((j) => j.doneAt)).toEqual([9, undefined, 8]);
  });

  it('dates each job by its start when the computer says it, so its chip keeps its place', () => {
    const sessions = [{ id: 'a', title: 'A', projectName: 'p', status: 'working', updatedAt: 99 }];
    expect(phoneJobs(['a'], sessions, new Map(), new Map([['a', 42]]))[0]?.startedAt).toBe(42);
  });

  it('gives each job its lane from the computer', () => {
    expect(phoneJobs(['job-a'], [{ id: 'job-a', title: 'A', projectName: 'acme', status: 'working', updatedAt: 1 }], new Map([['job-a', 3]]))[0]).toMatchObject({ lane: 3 });
  });
});

describe('a message from a job’s thread on the phone', () => {
  const job = { sessionId: 'job-a', title: 'A' };
  it('is about its job, and a command goes as it is', () => {
    expect(parseCompanionReply(phoneThreadMessage('Go on', job))).toEqual({ to: { key: null, who: 'you', job, excerpt: '' }, text: 'Go on' });
    expect(phoneThreadMessage('/compact', job)).toBe('/compact');
  });
});

describe('a job’s thread on the phone (board 16)', () => {
  it('sends to the session as a relay by default, and to the companion about the job instead', () => {
    const job = { sessionId: 'job-a', title: 'Fix login redirect' };
    expect(phoneThreadSend('session', ' Use the cookie ', job, true, false)).toEqual({ kind: 'relay', text: 'Use the cookie' });
    // An older computer, or a picture: as your plain prompt in the session.
    expect(phoneThreadSend('session', 'Use the cookie', job, false, false)).toEqual({ kind: 'session', text: 'Use the cookie' });
    expect(phoneThreadSend('session', 'Look', job, true, true)).toEqual({ kind: 'session', text: 'Look' });
    const asked = phoneThreadSend('companion', 'Is this right?', job, true, false);
    expect(asked.kind).toBe('companion');
    expect(parseCompanionReply((asked as { prompt: string }).prompt)).toEqual({ to: { key: null, who: 'you', job, excerpt: '' }, text: 'Is this right?' });
  });
});

describe('a job card on the phone (board 16)', () => {
  const sessions = [{ id: 'job-a', title: 'Fix', projectName: 'acme', status: 'working', updatedAt: 5, step: { tool: 'Edit', file: '/r/sso/redirect.ts' } }];

  it('says what it does now while it works, in the computer’s words, else its latest report', () => {
    const [job] = phoneJobs(['job-a'], sessions);
    expect(phoneCardLine(job!, 'Fixed it')).toBe('Editing sso/redirect.ts');
    expect(phoneCardLine({ status: 'unread' }, 'Fixed it')).toBe('Fixed it');
    expect(phoneCardLine({ status: 'working' }, null)).toBe('Working');
  });

  it('shows delays while working and the companion’s latest summary once finished', () => {
    const companion = { started: ['job-a'], startedSessions: [{ id: 'job-a', title: 'Fix', startedAt: 1, summary: { lines: ['Fixed.', 'Pushed.'], at: 6 } }] };
    const [held] = companionPhoneJobs(companion, [{ ...sessions[0]!, queueHold: 'saved' }]);
    expect(phoneCardLine(held!, null)).toBe('Its Up next is on hold');
    const [finished] = companionPhoneJobs(companion, [{ ...sessions[0]!, status: 'idle' }]);
    expect(phoneCardLine(finished!, 'Ready to push.')).toBe('Fixed. Pushed.');
  });

  it('carries its pull request for the chip, or none', () => {
    expect(phoneJobs(['job-a'], sessions)[0]!.pr).toBeNull();
    const pr = { number: 212, url: 'https://github.com/o/r/pull/212', state: 'merged' as const };
    expect(phoneJobs(['job-a'], sessions, new Map(), new Map(), new Map([['job-a', pr]]))[0]!.pr).toEqual(pr);
  });
});

describe('Started by on the phone (board 16)', () => {
  it('says the message of yours the job started from, cut with an ellipsis', () => {
    expect(phoneStartedLine('Nova', { excerpt: 'Fix the login redirect, write the docs' })).toBe('Started by Nova from your message: “Fix the login redirect, write the docs”');
    expect(phoneStartedLine('Nova', { excerpt: 'x'.repeat(120) })).toBe(`Started by Nova from your message: “${'x'.repeat(79)}…”`);
  });

  it('says only who started an older job, or one a report started', () => {
    expect(phoneStartedLine('Nova', null)).toBe('Started by Nova');
    expect(phoneStartedLine('Nova', undefined)).toBe('Started by Nova');
    expect(phoneStartedLine('Nova', { excerpt: '  ' })).toBe('Started by Nova');
  });

  it('finds that message among the chat’s items by its uuid', () => {
    const items = [{ key: 'u-1' }, { key: 'u-2:0' }, { key: 'u-2:1' }];
    expect(phoneKeyOf(items, 'u-2')).toBe('u-2:0');
    expect(phoneKeyOf(items, 'u-1')).toBe('u-1');
    expect(phoneKeyOf(items, 'u-9')).toBeNull();
  });
});
