import { describe, expect, it } from 'vitest';
import { createShown, parseCreateFolded, toggleCreate } from './settingsFold.ts';

describe('parseCreateFolded', () => {
  it('is open until you fold it', () => {
    expect(parseCreateFolded(null)).toBe(false);
    expect(parseCreateFolded('0')).toBe(false);
    expect(parseCreateFolded('nonsense')).toBe(false);
    expect(parseCreateFolded('1')).toBe(true);
  });
});

describe('toggleCreate', () => {
  it('folds what is shown and opens what is folded', () => {
    expect(toggleCreate({ folded: false, revealed: false })).toEqual({ folded: true, revealed: false });
    expect(toggleCreate({ folded: true, revealed: false })).toEqual({ folded: false, revealed: false });
  });

  it('a page opened while it is folded shows it, and the header folds it again', () => {
    const revealed = { folded: true, revealed: true };
    expect(createShown(revealed)).toBe(true);
    expect(toggleCreate(revealed)).toEqual({ folded: true, revealed: false });
    expect(createShown(toggleCreate(revealed))).toBe(false);
  });
});
