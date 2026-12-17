import { describe, expect, it } from 'vitest';
import { inMenuOrder, markHidden, menuChoices } from './modelMenu.ts';

const models = ['auto', 'gpt-5', 'claude-opus', 'gemini'].map((value) => ({ value }));
const values = (list: Array<{ value: string }>) => list.map((m) => m.value);

describe('inMenuOrder', () => {
  it('puts your order first, the rest after in the provider order, without the hidden ones', () => {
    expect(values(inMenuOrder(models, { order: ['claude-opus', 'auto'], hidden: ['gemini'] }))).toEqual(['claude-opus', 'auto', 'gpt-5']);
    // A model you ordered that the account no longer has is skipped, and a new one goes at the end.
    expect(values(inMenuOrder(models, { order: ['gone', 'gemini'], hidden: [] }))).toEqual(['gemini', 'auto', 'gpt-5', 'claude-opus']);
  });

  it('keeps the provider list without a menu', () => {
    expect(values(inMenuOrder(models, null))).toEqual(['auto', 'gpt-5', 'claude-opus', 'gemini']);
  });
});

describe('inMenuOrder edge cases', () => {
  it('ignores hidden when every model is hidden', () => {
    expect(values(inMenuOrder(models, { order: ['gemini'], hidden: ['auto', 'gpt-5', 'claude-opus', 'gemini', 'gone'] }))).toEqual(['gemini', 'auto', 'gpt-5', 'claude-opus']);
  });

  it('handles no models and a duplicate in the order', () => {
    expect(inMenuOrder([], { order: ['gpt-5'], hidden: ['auto'] })).toEqual([]);
    expect(values(inMenuOrder(models, { order: ['gpt-5', 'auto', 'gpt-5'], hidden: [] }))).toHaveLength(4);
  });
});

describe('markHidden and menuChoices', () => {
  const menu = { order: ['gemini'], hidden: ['gpt-5'] };
  it('keeps hidden models in the list, marked, in the menu order', () => {
    const all = markHidden(models, menu);
    expect(values(all)).toEqual(['gemini', 'auto', 'gpt-5', 'claude-opus']);
    expect(all.filter((m) => m.hidden).map((m) => m.value)).toEqual(['gpt-5']);
  });

  it('lists a hidden model only while it is the current one', () => {
    const all = markHidden(models, menu);
    expect(values(menuChoices(all, null))).toEqual(['gemini', 'auto', 'claude-opus']);
    expect(values(menuChoices(all, 'gpt-5'))).toEqual(['gemini', 'auto', 'gpt-5', 'claude-opus']);
  });

  it('marks nothing when every model is hidden', () => {
    expect(markHidden(models, { order: [], hidden: values(models) }).some((m) => m.hidden)).toBe(false);
  });
});
