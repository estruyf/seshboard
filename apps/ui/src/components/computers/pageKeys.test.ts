import { afterEach, describe, expect, it, vi } from 'vitest';
import { isOwnShortcut, pageKeyOf } from './pageKeys.ts';

const press = (key: string, mods: Partial<Record<'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey', boolean>> = {}) => pageKeyOf({ key, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, ...mods });

describe('pageKeyOf', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends named keys, with Shift, and leaves text to the text area', () => {
    expect(press('Enter')).toEqual({ key: 'Enter', shift: false });
    expect(press('Tab', { shiftKey: true })).toEqual({ key: 'Tab', shift: true });
    expect(press(' ')).toEqual({ key: 'Space', shift: false });
    for (const key of ['a', 'A', 'é', 'F5', 'Dead', 'SelectAll']) expect(press(key), key).toBeNull();
  });

  it('selects all with the platform’s key, and leaves the other shortcuts to Seshboard', () => {
    vi.stubGlobal('window', { seshboard: { platform: 'darwin' } });
    expect(press('a', { metaKey: true })).toEqual({ key: 'SelectAll', shift: false });
    for (const key of ['v', 'j', 'Enter', 'ArrowLeft']) expect(press(key, { metaKey: true }), key).toBeNull();
    vi.stubGlobal('window', { seshboard: { platform: 'win32' } });
    expect(press('a', { ctrlKey: true })).toEqual({ key: 'SelectAll', shift: false });
    expect(press('@', { ctrlKey: true, altKey: true })).toBeNull();
  });

  it('knows the shortcuts that can lead to another view', () => {
    const own = (key: string, mods: { metaKey?: true; ctrlKey?: true; altKey?: true }) => isOwnShortcut({ key, altKey: false, metaKey: false, ctrlKey: false, ...mods });
    vi.stubGlobal('window', { seshboard: { platform: 'darwin' } });
    expect([own('j', { metaKey: true }), own('Tab', { ctrlKey: true })]).toEqual([true, true]);
    expect([own('v', { metaKey: true }), own('Meta', { metaKey: true }), own('@', { ctrlKey: true, altKey: true }), own('x', {})]).toEqual([false, false, false, false]);
  });
});
