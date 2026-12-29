import { describe, expect, it } from 'vitest';
import { agentButtonAria, agentButtonLabel } from './agentsText.ts';

describe('the Agents button of a computer', () => {
  it('says its level, or that agents are off for all computers whatever its level', () => {
    expect(agentButtonLabel('start', false)).toBe('Start');
    // The plus: a level comes on top of the ones before it.
    expect(agentButtonLabel('message', false)).toBe('+ Message');
    expect(agentButtonLabel('start', true)).toBe('Off for all computers');
    expect(agentButtonAria('start', false)).toBe('Start');
    expect(agentButtonAria('start', true)).toBe('Off for all computers, Start once agents across computers are on');
  });
});
