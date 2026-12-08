import { describe, expect, it } from 'vitest';
import { keysFor } from '../../lib/shortcuts.ts';
import { isAppShortcut } from './appShortcut.ts';

const press = (key: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });

describe('isAppShortcut', () => {
  it('is true for a registry shortcut with ⌘ held', () => {
    // The tests run as macOS: `mod` is ⌘, and the terminal's key is ⌘J.
    expect(keysFor('terminal.toggle')).toBe('cmd+j');
    expect(isAppShortcut(press('j', { metaKey: true }))).toBe(true);
  });

  it('is false for plain keys, which are the simulator’s to type', () => {
    expect(isAppShortcut(press('j'))).toBe(false);
    expect(isAppShortcut(press('Escape'))).toBe(false);
    expect(isAppShortcut(press('A', { shiftKey: true }))).toBe(false);
  });

  it('is false for a modifier combination no shortcut uses', () => {
    expect(isAppShortcut(press('ö', { metaKey: true }))).toBe(false);
    expect(isAppShortcut(press('q', { altKey: true, ctrlKey: true }))).toBe(false);
  });
});
