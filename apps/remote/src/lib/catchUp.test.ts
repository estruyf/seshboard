import { describe, expect, it } from 'vitest';
import type { CatchUp } from '@seshboard/protocol/remote-client';
import { asksSomething, catchUpChips, catchUpView, cleanCatchUpFirst, commitTitle, reviewLabel, showsCatchUp, stateLabel, stripLine, withHashes } from './catchUp.ts';

const card = (change: Partial<CatchUp> = {}, signals: Partial<CatchUp['signals']> = {}): CatchUp => ({
  sessionId: 's',
  turnId: 't',
  generatedAt: 1,
  source: 'model',
  state: 'finished',
  ask: 'Add rate limits to the webhooks.',
  did: [],
  skipped: [],
  need: { kind: 'commit', title: 'Commit the changes', text: '' },
  signals: { tests: { state: 'passed', passed: 14 }, diff: { files: 6, add: 120, del: 40 }, outOfScope: [], scope: null, plan: null, ...signals },
  reviewMinutes: 2,
  ...change,
});

describe('catch-up wording', () => {
  it('says how the turn ended and how long it takes to review', () => {
    expect(stateLabel(card())).toEqual({ label: 'Finished', tone: 'unread' });
    expect(stateLabel(card({ state: 'error' }))).toEqual({ label: 'Finished with errors', tone: 'error' });
    expect(stateLabel(card(), true)).toEqual({ label: 'Committed', tone: 'ok' });
    expect(reviewLabel(card())).toBe('~2 min to review');
    expect(reviewLabel(card({ need: { kind: 'none', title: '', text: '' } }))).toBe('Nothing to review');
  });

  it('shows the tests and the diff as chips', () => {
    expect(catchUpChips(card())).toEqual([
      { id: 'tests', text: '14 tests passed', tone: 'ok' },
      { id: 'diff', text: '+120 −40 · 6 files', tone: 'neutral' },
    ]);
    expect(catchUpChips(card({}, { tests: { state: 'failed', passed: 3, failed: 1 }, diff: null }))).toEqual([{ id: 'tests', text: '1 of 4 tests fail', tone: 'error' }]);
    expect(catchUpChips(card({}, { tests: { state: 'notRun' } }))[0]).toEqual({ id: 'tests', text: 'No tests run', tone: 'neutral' });
  });

  it('shows only for a turn that ended, while nothing else goes on', () => {
    expect(showsCatchUp(card(), false, false)).toBe(true);
    expect(showsCatchUp(card(), true, false)).toBe(false);
    expect(showsCatchUp(card(), false, true)).toBe(false);
    expect(showsCatchUp(card({ state: 'waiting' }), false, false)).toBe(false);
    expect(showsCatchUp(null, false, false)).toBe(false);
  });

  it('asks something of you, unless there is nothing to review and nothing failed', () => {
    const none = { kind: 'none', title: '', text: '' } as const;
    expect(asksSomething(card())).toBe(true);
    expect(asksSomething(card({ need: none }))).toBe(false);
    expect(asksSomething(card({ need: none, state: 'error' }))).toBe(true);
  });

  it('starts a commit message from the ask', () => {
    expect(commitTitle(card())).toBe('Add rate limits to the webhooks');
    expect(commitTitle(card({ ask: `${'x'.repeat(80)}\nmore` })).length).toBe(72);
    expect(commitTitle(null)).toBe('');
  });
});

describe('commit hashes in What it did', () => {
  it('sets them apart', () => {
    expect(withHashes('Committed the redesign as 5ea17e39 and pushed it.')).toEqual([
      { text: 'Committed the redesign as ', hash: false },
      { text: '5ea17e39', hash: true },
      { text: ' and pushed it.', hash: false },
    ]);
  });

  it('leaves numbers and words alone', () => {
    expect(withHashes('Ran 1234567 tests on a decade-old facade')).toEqual([{ text: 'Ran 1234567 tests on a decade-old facade', hash: false }]);
  });
});

describe('show catch-up first', () => {
  it('is off unless it was turned on', () => {
    expect(cleanCatchUpFirst(null)).toBe(false);
    expect(cleanCatchUpFirst('on')).toBe(true);
    expect(cleanCatchUpFirst('off')).toBe(false);
  });

  it('on: the card, the conversation folded under it', () => {
    expect(catchUpView(card(), true, false)).toEqual({ card: true, strip: false, folds: true });
  });

  it('off: the strip over the whole conversation, the card only once opened', () => {
    expect(catchUpView(card(), false, false)).toEqual({ card: false, strip: true, folds: false });
    expect(catchUpView(card(), false, true)).toEqual({ card: true, strip: true, folds: false });
  });

  it('shows nothing without a catch-up, either way', () => {
    for (const first of [true, false]) expect(catchUpView(null, first, true)).toEqual({ card: false, strip: false, folds: false });
  });

  it('words the strip as the card\'s top line', () => {
    expect(stripLine(card({ need: { kind: 'none', title: '', text: '' } }), '2m ago')).toBe('Finished 2m ago · Nothing to review');
    expect(stripLine(card({ state: 'error' }), 'just now')).toBe('Finished with errors just now · ~2 min to review');
  });
});
