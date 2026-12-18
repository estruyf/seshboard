import { describe, expect, it } from 'vitest';
import { TRAY_STATES, type TrayState } from '@seshboard/protocol/client';
import type { FollowUp } from '../../state/jobReview.ts';
import { trayJobActions, trayQuestionActions } from './companionTrayCards.ts';

const job = (state: TrayState, pending: FollowUp | null = null) => ({ state, title: 'Show queued messages in a job’s thread', pending });
const shape = (actions: ReturnType<typeof trayJobActions>) => actions.map((a) => `${a.primary ? '*' : ''}${a.label}`);

describe('the card actions per state', () => {
  it('Needs you: what it needs', () => {
    expect(shape(trayJobActions(job('needs-you'), 'allow'))).toEqual(['*Allow']);
    expect(shape(trayJobActions(job('needs-you'), 'answer'))).toEqual(['*Answer']);
    // Failed, nothing to answer: only the card, which opens its thread.
    expect(shape(trayJobActions(job('needs-you')))).toEqual([]);
  });

  it('Working and Done: no buttons, the card opens its thread', () => {
    expect(shape(trayJobActions(job('running')))).toEqual([]);
    expect(shape(trayJobActions(job('done')))).toEqual([]);
  });

  it('In review: Commit when it has uncommitted changes', () => {
    expect(shape(trayJobActions(job('review')))).toEqual([]);
    const actions = trayJobActions(job('review', { kind: 'uncommitted', label: 'Uncommitted changes', action: 'commit', actionLabel: 'Commit…' }));
    expect(shape(actions)).toEqual(['Commit…']);
    expect(actions[0]).toMatchObject({ followUp: 'commit', aria: 'Commit Show queued messages in a job’s thread' });
  });

  it('To follow up: its pending step', () => {
    const actions = trayJobActions(job('follow-up', { kind: 'unpushed', label: 'Not pushed', action: 'create-pr', actionLabel: 'Create PR…' }));
    expect(shape(actions)).toEqual(['*Create PR…']);
    expect(actions[0]).toMatchObject({ followUp: 'create-pr', aria: 'Create a pull request for Show queued messages in a job’s thread' });
    expect(shape(trayJobActions(job('follow-up')))).toEqual([]);
  });

  it('names the job in every button’s label', () => {
    for (const state of TRAY_STATES) for (const action of trayJobActions(job(state), state === 'needs-you' ? 'allow' : null)) expect(action.aria).toContain('Show queued messages in a job’s thread');
  });

  it('gives a question its choices, the first primary, then Not now (not under Later)', () => {
    const q = { question: 'Push the fix to dev?', choices: ['Push to dev', 'Keep it local'] };
    expect(trayQuestionActions(q, false).map((a) => `${a.primary ? '*' : ''}${a.label}`)).toEqual(['*Push to dev', 'Keep it local', 'Not now']);
    expect(trayQuestionActions(q, false)[0]!.aria).toBe('Push to dev: Push the fix to dev?');
    expect(trayQuestionActions(q, true).map((a) => a.label)).toEqual(['Push to dev', 'Keep it local']);
  });
});
