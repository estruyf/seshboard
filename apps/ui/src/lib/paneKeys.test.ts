import { describe, expect, it } from 'vitest';
import { paneKeyOn } from './paneKeys.ts';

describe('paneKeyOn', () => {
  it('gives a pane its keys in the session view', () => {
    expect(paneKeyOn({ defaultPrevented: false }, 'session')).toBe(true);
  });

  it('keeps them from a pane behind Settings, so ⌘F reaches its search', () => {
    expect(paneKeyOn({ defaultPrevented: false }, 'settings')).toBe(false);
  });

  it('keeps them from a pane in another view, or once something else took the key', () => {
    expect(paneKeyOn({ defaultPrevented: false }, 'upcoming')).toBe(false);
    expect(paneKeyOn({ defaultPrevented: true }, 'session')).toBe(false);
  });
});
