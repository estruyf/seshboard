import { describe, expect, it } from 'vitest';
import { REMOTE_FEATURE_CHANGES_EDIT, type Computer } from '@seshboard/protocol/client';
import { commitNote, editsChanges } from './changesThere.ts';

const computer = (over: Partial<Computer> = {}) => ({ name: 'Studio Mac', state: 'connected', access: 'full', features: [REMOTE_FEATURE_CHANGES_EDIT], ...over }) as Computer;

describe('Changes of a session on another computer', () => {
  it('can be staged and reverted only while it is connected and gives Full access', () => {
    expect(editsChanges(computer())).toBe(true);
    for (const over of [{ access: 'sessions' }, { access: null }, { features: [] }, { state: 'offline' }] as Array<Partial<Computer>>) expect(editsChanges(computer(over))).toBe(false);
  });

  it('say what Commit takes: an older Seshboard commits everything', () => {
    expect(commitNote(computer({ access: 'sessions' }))).toContain('what is staged on Studio Mac');
    expect(commitNote(computer({ features: [] }))).toBe('Commits every change on Studio Mac. It doesn’t push.');
  });
});
