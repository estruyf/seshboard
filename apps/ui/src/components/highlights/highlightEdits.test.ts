import { describe, expect, it } from 'vitest';
import { BUILT_IN_HIGHLIGHTS, DEFAULT_HIGHLIGHT_SETTINGS, resolveHighlights, type HighlightBlock } from '@seshboard/protocol/client';
import { blockProblem, withBlock, withoutOwn } from './highlightEdits.ts';

const builtIn = (token: string) => BUILT_IN_HIGHLIGHTS.find((b) => b.token === token)!;
const blocked: HighlightBlock = { token: 'BLOCKED', name: 'Blocked', icon: 'lock', colour: 'caution', when: 'I need something from you.', actions: ['needsYou'], enabled: true, source: 'own' };

describe('saving a block', () => {
  it('keeps only what differs on a built-in block, and nothing once it is back as it came', () => {
    const on = withBlock(DEFAULT_HIGHLIGHT_SETTINGS, { ...builtIn('NOTE'), enabled: true, actions: ['notify'] });
    expect(on.overrides).toEqual([{ token: 'NOTE', enabled: true, actions: ['notify'] }]);
    expect(withBlock(on, builtIn('NOTE')).overrides).toEqual([]);
  });

  it('adds your own block at the end, and edits it in place under a new name', () => {
    const added = withBlock(DEFAULT_HIGHLIGHT_SETTINGS, blocked);
    expect(added.own.map((o) => o.token)).toEqual(['BLOCKED']);
    const renamed = withBlock(added, { ...blocked, token: 'WAITING', name: 'Waiting' }, 'BLOCKED');
    expect(renamed.own.map((o) => o.token)).toEqual(['WAITING']);
    expect(resolveHighlights(renamed).at(-1)).toMatchObject({ token: 'WAITING', source: 'own', actions: ['needsYou'] });
    expect(withoutOwn(renamed, 'WAITING').own).toEqual([]);
  });

  it('says what is missing before saving', () => {
    expect(blockProblem({ name: '', token: '', when: 'x' }, [])).toBe('Give it a name.');
    expect(blockProblem({ name: '42', token: '', when: 'x' }, [])).toBe('Start the name with a letter.');
    expect(blockProblem({ name: 'Note', token: 'NOTE', when: 'x' }, ['NOTE'])).toContain('[!NOTE] already');
    expect(blockProblem({ name: 'Blocked', token: 'BLOCKED', when: ' ' }, [])).toBe('Say when the agent should use it.');
    expect(blockProblem({ name: 'Blocked', token: 'BLOCKED', when: 'When.' }, ['NOTE'])).toBeNull();
  });
});
