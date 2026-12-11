import { describe, expect, it } from 'vitest';
import { moreRows, trayHeight, TRAY_STATES, type TrayState } from '@seshboard/protocol/client';
import type { FollowUp } from '../../state/jobReview.ts';
import { trayFadeMask, trayJobActions, trayQuestionActions, trayScroll, TRAY_ROW } from './companionTrayCards.ts';

const job = (state: TrayState, pending: FollowUp | null = null) => ({ state, title: 'Show queued messages in a job’s thread', pending });
const shape = (actions: ReturnType<typeof trayJobActions>) => actions.map((a) => `${a.primary ? '*' : ''}${a.label}`);

describe('the tray’s card actions per state (board 17)', () => {
  it('Needs you: what it needs, then Open thread', () => {
    expect(shape(trayJobActions(job('needs-you'), 'allow'))).toEqual(['*Allow', 'Open thread']);
    expect(shape(trayJobActions(job('needs-you'), 'answer'))).toEqual(['*Answer', 'Open thread']);
    // Failed, nothing to answer: its thread.
    expect(shape(trayJobActions(job('needs-you')))).toEqual(['*Open thread']);
  });

  it('Working and Done: Open thread', () => {
    expect(shape(trayJobActions(job('running')))).toEqual(['*Open thread']);
    expect(shape(trayJobActions(job('done')))).toEqual(['*Open thread']);
  });

  it('In review: Open thread, plus Commit when it has uncommitted changes', () => {
    expect(shape(trayJobActions(job('review')))).toEqual(['*Open thread']);
    const actions = trayJobActions(job('review', { kind: 'uncommitted', label: 'Uncommitted changes', action: 'commit', actionLabel: 'Commit…' }));
    expect(shape(actions)).toEqual(['*Open thread', 'Commit…']);
    expect(actions[1]).toMatchObject({ followUp: 'commit', aria: 'Commit Show queued messages in a job’s thread' });
  });

  it('To follow up: its pending step, then Open thread', () => {
    const actions = trayJobActions(job('follow-up', { kind: 'unpushed', label: 'Not pushed', action: 'create-pr', actionLabel: 'Create PR…' }));
    expect(shape(actions)).toEqual(['*Create PR…', 'Open thread']);
    expect(actions[0]).toMatchObject({ followUp: 'create-pr', aria: 'Create a pull request for Show queued messages in a job’s thread' });
    expect(shape(trayJobActions(job('follow-up')))).toEqual(['*Open thread']);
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

describe('the tray’s height in rows of cards', () => {
  const counts = (partial: Partial<Record<TrayState, number>>): Record<TrayState, number> => ({ 'needs-you': 0, running: 0, review: 0, 'follow-up': 0, done: 0, ...partial });

  it('keeps the height when switching from Needs you (1) to In review (3)', () => {
    // The height doesn't depend on the state picked: only on the counts.
    const c = counts({ 'needs-you': 1, review: 3 });
    expect(trayHeight(c, TRAY_ROW)).toBe(3 * TRAY_ROW);
  });

  it('scrolls past three rows, with "+n more"', () => {
    expect(trayHeight(counts({ running: 7 }), TRAY_ROW)).toBe(3 * TRAY_ROW);
    expect(moreRows(7)).toBe(4);
    expect(moreRows(3)).toBe(0);
  });
});

describe('the tray list’s fade and "+n more"', () => {
  // Three 56px rows with 4px gaps show; five rows in all.
  const bottoms = [56, 116, 176, 236, 296];
  it('at the top: the fade, and the two rows below', () => {
    expect(trayScroll({ scrollTop: 0, clientHeight: 180, scrollHeight: 296 }, bottoms)).toEqual({ more: true, below: 2 });
    expect(trayFadeMask(true)).toContain('transparent');
  });
  it('in the middle: only what is left below', () => {
    expect(trayScroll({ scrollTop: 60, clientHeight: 180, scrollHeight: 296 }, bottoms)).toEqual({ more: true, below: 1 });
  });
  it('at the end: no fade and no "+n more"', () => {
    expect(trayScroll({ scrollTop: 116, clientHeight: 180, scrollHeight: 296 }, bottoms)).toEqual({ more: false, below: 0 });
    expect(trayFadeMask(false)).toBeUndefined();
  });
  it('a list that fits: no fade', () => {
    expect(trayScroll({ scrollTop: 0, clientHeight: 180, scrollHeight: 116 }, bottoms.slice(0, 2))).toEqual({ more: false, below: 0 });
  });
});
