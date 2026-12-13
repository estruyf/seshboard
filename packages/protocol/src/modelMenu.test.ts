import { describe, expect, it } from 'vitest';
import { inMenuOrder } from './modelMenu.ts';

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
