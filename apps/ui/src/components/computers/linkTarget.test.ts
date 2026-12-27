import { describe, expect, it } from 'vitest';
import { linkTarget } from './linkTarget.ts';

const click = (more: Partial<Parameters<typeof linkTarget>[0]> = {}) => ({ defaultPrevented: false, button: 0, shiftKey: false, altKey: false, ...more });

describe('where a link of a session on another computer opens', () => {
  it('opens a plain click in the session’s browser', () => {
    expect(linkTarget(click(), false, true)).toBe('here');
  });

  it('opens ⌘, Shift, Alt and a middle click in the system browser, and every click with the browser off', () => {
    expect(linkTarget(click(), true, true)).toBe('outside');
    expect(linkTarget(click({ shiftKey: true }), false, true)).toBe('outside');
    expect(linkTarget(click({ altKey: true }), false, true)).toBe('outside');
    expect(linkTarget(click({ button: 1 }), false, true)).toBe('outside');
    expect(linkTarget(click(), false, false)).toBe('outside');
  });

  it('leaves a click another handler took, and a right click, alone', () => {
    expect(linkTarget(click({ defaultPrevented: true }), false, true)).toBeNull();
    expect(linkTarget(click({ defaultPrevented: true, button: 1 }), false, true)).toBeNull();
    expect(linkTarget(click({ button: 2 }), false, true)).toBeNull();
  });
});
