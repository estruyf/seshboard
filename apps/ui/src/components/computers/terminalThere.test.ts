import { describe, expect, it } from 'vitest';
import { REMOTE_FEATURE_TERMINALS, type Computer } from '@seshboard/protocol/client';
import { givesTerminals, refusesTerminals, whyNoTerminal } from './terminalThere.ts';

const computer = (over: Partial<Computer> = {}) => ({ name: 'Studio Mac', state: 'connected', access: 'full', features: [REMOTE_FEATURE_TERMINALS], ...over }) as Computer;

describe('the terminals of another computer', () => {
  it('are used only while it is connected and gives Full access', () => {
    expect(givesTerminals(computer())).toBe(true);
    for (const over of [{ access: 'sessions' }, { access: null }, { features: [] }, { state: 'offline' }] as Array<Partial<Computer>>) expect(givesTerminals(computer(over))).toBe(false);
  });

  it('stay open while it is away, or back and yet to say what it allows, and close when it says no', () => {
    for (const over of [{ state: 'offline', access: null, features: [] }, { state: 'connecting', access: null, features: [] }, { access: null }] as Array<Partial<Computer>>) expect(refusesTerminals(computer(over))).toBe(false);
    expect(refusesTerminals(computer({ access: 'sessions' }))).toBe(true);
    expect(refusesTerminals(computer({ state: 'unpaired', access: null }))).toBe(true);
  });

  it('say what to do when they can’t open', () => {
    expect(whyNoTerminal(computer({ state: 'offline', features: [], access: null }))).toBe('Its terminal opens here once Studio Mac is connected.');
    expect(whyNoTerminal(computer({ features: [], access: 'sessions' }))).toBe('Update Seshboard on Studio Mac to use its terminal here.');
    expect(whyNoTerminal(computer({ access: 'sessions' }))).toContain('Full access on Studio Mac, in Settings › Remote');
  });
});
