import { describe, expect, it } from 'vitest';
import { FOCUS_HOLDERS, focusHeld } from './focusHeld.ts';

describe('focusHeld', () => {
  const page = (present: string[]) => ({ querySelector: (selector: string) => (selector === FOCUS_HOLDERS && present.length ? {} : null) });

  it('lets a soft request take the focus on a page with nothing holding it', () => {
    expect(focusHeld(page([]))).toBe(false);
    expect(focusHeld(null)).toBe(false);
  });

  it('leaves it with a dialog, a menu or a waiting permission card', () => {
    expect(focusHeld(page(['dialog']))).toBe(true);
    for (const holder of ['[role=dialog]', '[role=alertdialog]', '[role=menu]', '[data-permission-request]']) expect(FOCUS_HOLDERS).toContain(holder);
  });
});
