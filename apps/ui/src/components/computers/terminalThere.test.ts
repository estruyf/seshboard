import { describe, expect, it } from 'vitest';
import { REMOTE_FEATURE_AGENT_BROWSER, REMOTE_FEATURE_FILES_BROWSE, REMOTE_FEATURE_GIT, REMOTE_FEATURE_TERMINALS, type Computer } from '@seshboard/protocol/client';
import { givesAgentPages, givesGit, givesTerminals, refusesAgentPages, refusesTerminals, startsAgain, whyNotThere } from './terminalThere.ts';

const computer = (over: Partial<Computer> = {}) => ({ name: 'Studio Mac', state: 'connected', access: 'full', features: [REMOTE_FEATURE_TERMINALS, REMOTE_FEATURE_FILES_BROWSE, REMOTE_FEATURE_GIT], ...over }) as Computer;

describe('the terminals of another computer', () => {
  it('are used only while it is connected and gives Full access', () => {
    expect(givesTerminals(computer())).toBe(true);
    for (const over of [{ access: 'sessions' }, { access: null }, { features: [] }, { state: 'offline' }] as Array<Partial<Computer>>) expect(givesTerminals(computer(over))).toBe(false);
  });

  it('come with git, which an older Seshboard there doesn’t give', () => {
    expect(givesGit(computer())).toBe(true);
    for (const over of [{ access: 'sessions' }, { features: [REMOTE_FEATURE_TERMINALS] }, { state: 'offline' }] as Array<Partial<Computer>>) expect(givesGit(computer(over))).toBe(false);
  });

  it('come without its agents’ pages, unless it turned those on', () => {
    const features = [REMOTE_FEATURE_AGENT_BROWSER];
    expect(givesAgentPages(computer({ browser: true, features }))).toBe(true);
    for (const over of [{}, { browser: false, features }, { browser: true }, { browser: true, features, state: 'offline' }] as Array<Partial<Computer>>) expect(givesAgentPages(computer(over))).toBe(false);
  });

  it('come with its agents’ pages until it says no, unpairs this one, or runs a version without them', () => {
    const features = [REMOTE_FEATURE_AGENT_BROWSER];
    for (const over of [{ browser: true, features }, { state: 'offline', access: null, features: [] }, { access: null, browser: false, features }] as Array<Partial<Computer>>) expect(refusesAgentPages(computer(over))).toBe(false);
    for (const over of [{ browser: false, features }, { access: 'sessions', browser: false, features }, { access: null, features: [] }, { state: 'unpaired', access: null, features: [] }] as Array<Partial<Computer>>) expect(refusesAgentPages(computer(over))).toBe(true);
  });

  it('stay open while it is away, or back and yet to say what it allows, and close when it says no', () => {
    for (const over of [{ state: 'offline', access: null, features: [] }, { state: 'connecting', access: null, features: [] }, { access: null }] as Array<Partial<Computer>>) expect(refusesTerminals(computer(over))).toBe(false);
    expect(refusesTerminals(computer({ access: 'sessions' }))).toBe(true);
    expect(refusesTerminals(computer({ state: 'unpaired', access: null }))).toBe(true);
    // It came back as an older Seshboard.
    expect(refusesTerminals(computer({ access: null, features: [] }))).toBe(true);
  });

  it('say what to do when they can’t open', () => {
    expect(whyNotThere(computer({ state: 'offline', features: [], access: null }))).toBe('Its terminal, files and git work here once Studio Mac is connected.');
    expect(whyNotThere(computer({ features: [], access: 'sessions' }))).toBe('Update Seshboard on Studio Mac to use its terminal, files and git here.');
    expect(whyNotThere(computer({ features: [REMOTE_FEATURE_TERMINALS, REMOTE_FEATURE_FILES_BROWSE] }))).toContain('Update Seshboard on Studio Mac');
    expect(whyNotThere(computer({ access: 'sessions' }))).toContain('Full access on Studio Mac, in Settings › Remote');
    // Back, but its answer didn't come yet: it may have Full access already.
    expect(whyNotThere(computer({ access: null }))).toContain('has not said yet');
    expect(whyNotThere(computer({ state: 'unpaired', access: null, features: [] }))).toContain('Pair it again');
  });

  it('start again from here only as a shell or a project action', () => {
    const there = { id: 'remote:pc:t1', kind: 'action' } as const;
    expect(startsAgain(there)).toBe(false);
    expect(startsAgain({ ...there, kind: 'claude' })).toBe(false);
    expect(startsAgain({ ...there, kind: 'shell' })).toBe(true);
    expect(startsAgain({ ...there, actionId: 'a1' })).toBe(true);
    expect(startsAgain({ ...there, id: 't1' })).toBe(true);
  });
});
