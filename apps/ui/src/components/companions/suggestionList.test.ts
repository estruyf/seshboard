import { describe, expect, it } from 'vitest';
import { placeSuggestions, stepActive, suggestionKeyAction } from './suggestionList.ts';

describe('suggestionKeyAction', () => {
  it('moves with the arrows, picks with Enter or Tab and closes with Escape', () => {
    expect(suggestionKeyAction({ key: 'ArrowDown' }, true)).toBe('next');
    expect(suggestionKeyAction({ key: 'ArrowUp' }, true)).toBe('previous');
    expect(suggestionKeyAction({ key: 'Enter' }, true)).toBe('pick');
    expect(suggestionKeyAction({ key: 'Tab' }, true)).toBe('pick');
    expect(suggestionKeyAction({ key: 'Escape' }, true)).toBe('close');
  });

  it('leaves every key alone while the list is closed, so the second Escape reaches the dialog', () => {
    for (const key of ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape']) expect(suggestionKeyAction({ key }, false)).toBeNull();
  });

  it('leaves ⌘↵, Shift+Tab, Shift+Enter and keys while composing to the field and the dialog', () => {
    expect(suggestionKeyAction({ key: 'Enter', metaKey: true }, true)).toBeNull();
    expect(suggestionKeyAction({ key: 'Enter', ctrlKey: true }, true)).toBeNull();
    expect(suggestionKeyAction({ key: 'Enter', shiftKey: true }, true)).toBeNull();
    expect(suggestionKeyAction({ key: 'Tab', shiftKey: true }, true)).toBeNull();
    expect(suggestionKeyAction({ key: 'Enter', isComposing: true }, true)).toBeNull();
    expect(suggestionKeyAction({ key: 'a' }, true)).toBeNull();
  });
});

describe('stepActive', () => {
  it('wraps at both ends', () => {
    expect(stepActive(0, 1, 3)).toBe(1);
    expect(stepActive(2, 1, 3)).toBe(0);
    expect(stepActive(0, -1, 3)).toBe(2);
    expect(stepActive(1, -1, 3)).toBe(0);
  });

  it('stays at 0 for an empty list', () => {
    expect(stepActive(0, 1, 0)).toBe(0);
  });
});

describe('placeSuggestions', () => {
  const viewport = { width: 1200, height: 800 };

  it('goes under the field when the whole list fits there', () => {
    const p = placeSuggestions({ top: 200, bottom: 232, left: 300, width: 400 }, viewport, 320);
    expect(p).toMatchObject({ above: false, top: 236, left: 300, width: 400, maxHeight: 320 });
    expect(p.bottom).toBeUndefined();
  });

  it('flips above the field when there is more room there, and stays inside the window', () => {
    const p = placeSuggestions({ top: 600, bottom: 632, left: 300, width: 400 }, viewport, 320);
    expect(p.above).toBe(true);
    expect(p.bottom).toBe(800 - 600 + 4);
    expect(p.maxHeight).toBe(320);
  });

  it('shrinks to the room left, so the last item scrolls into view instead of being cut off', () => {
    const p = placeSuggestions({ top: 100, bottom: 132, left: 300, width: 400 }, { width: 1200, height: 300 }, 320);
    expect(p.above).toBe(false);
    expect(p.maxHeight).toBe(300 - 132 - 4 - 8);
    expect(p.top! + p.maxHeight).toBeLessThanOrEqual(300 - 8);
  });

  it('keeps a wide field’s list inside a narrow window', () => {
    const p = placeSuggestions({ top: 100, bottom: 132, left: 50, width: 900 }, { width: 600, height: 800 }, 320);
    expect(p.left).toBeGreaterThanOrEqual(8);
    expect(p.left + p.width).toBeLessThanOrEqual(600 - 8);
  });
});
