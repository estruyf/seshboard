import { describe, expect, it } from 'vitest';
import { attachedCompanions, companionChoices, paneCompanion, paneCompanionId, toggleCompanion } from './canvasCompanions.ts';

const nova = { id: 'c1', name: 'Nova' };
const atlas = { id: 'c2', name: 'Atlas' };

describe('a canvas\'s companions', () => {
  it('finds the ones here by name in any case or by id, once each, in its order', () => {
    expect(attachedCompanions(['atlas', 'c1', 'Nova', 'Juno'], [nova, atlas])).toEqual([atlas, nova]);
    expect(attachedCompanions([], [nova])).toEqual([]);
  });

  it('lists every companion here, then the names that are not on this computer', () => {
    expect(companionChoices(['nova', 'Juno'], [nova, atlas])).toEqual([
      { name: 'Nova', id: 'c1', attached: true },
      { name: 'Atlas', id: 'c2', attached: false },
      { name: 'Juno', id: null, attached: true },
    ]);
  });

  it('keeps a ticked companion by its name, and drops every way it was named when unticked', () => {
    expect(toggleCompanion(['Juno'], nova, true)).toEqual(['Juno', 'Nova']);
    expect(toggleCompanion(['c1', 'nova', 'Juno'], nova, false)).toEqual(['Juno']);
    expect(toggleCompanion(['Juno'], { id: null, name: 'juno' }, false)).toEqual([]);
  });

  it('tells a companion in the pane apart from a project', () => {
    expect(paneCompanionId(paneCompanion('c1'))).toBe('c1');
    expect(paneCompanionId('/code/blog')).toBeNull();
    expect(paneCompanionId(null)).toBeNull();
  });
});
