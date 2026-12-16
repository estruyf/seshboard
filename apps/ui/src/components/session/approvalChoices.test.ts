import { describe, expect, it } from 'vitest';
import { approvalInput, initialChoices } from './approvalChoices.ts';

const choices = [{ key: 'runOn', label: 'Steps run with', value: 'claude', options: [{ value: 'claude', label: 'Claude Code', detail: null }, { value: 'cop', label: 'GitHub Copilot', detail: null }] }];

describe('approval card pickers', () => {
  it('start on the value the card set', () => {
    expect(initialChoices({ choices })).toEqual({ runOn: 'claude' });
    expect(initialChoices({})).toEqual({});
  });

  it('go in the answer only when the card has pickers', () => {
    expect(approvalInput({ autoPush: true }, { runOn: 'cop' })).toEqual({ options: { autoPush: true }, choices: { runOn: 'cop' } });
    expect(approvalInput({ autoPush: true }, {})).toEqual({ options: { autoPush: true } });
  });
});
