import { describe, expect, it } from 'vitest';
import { keyOf, typedText } from './typeBuffer.ts';

const key = (key: string, rest: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean; isComposing: boolean }> = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, ...rest });

describe('typedText', () => {
  it('types a character or a space', () => {
    expect(typedText(key('a'))).toBe('a');
    expect(typedText(key('A'))).toBe('A');
    expect(typedText(key(' '))).toBe(' ');
    expect(typedText(key('é'))).toBe('é');
    expect(typedText(key('😀'))).toBe('😀');
  });

  it('types nothing for named keys, shortcuts or a composition in progress', () => {
    for (const name of ['Tab', 'Enter', 'Escape', 'ArrowUp', 'Backspace', 'Shift', 'Dead', 'F2']) expect(typedText(key(name))).toBeNull();
    expect(typedText(key('c', { metaKey: true }))).toBeNull();
    expect(typedText(key('c', { ctrlKey: true }))).toBeNull();
    expect(typedText(key('a', { isComposing: true }))).toBeNull();
  });

  it('types what AltGr and Option make', () => {
    expect(typedText(key('@', { ctrlKey: true, altKey: true }))).toBe('@');
    expect(typedText(key('π', { altKey: true }))).toBe('π');
  });
});

describe('keyOf', () => {
  it('names the keys that edit and move', () => {
    const names = ['Backspace', 'Delete', 'Enter', 'Tab', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
    expect(names.map((n) => keyOf(key(n)))).toEqual(['backspace', 'delete', 'enter', 'tab', 'escape', 'left', 'right', 'up', 'down']);
  });

  it('is null for characters, shortcuts and Shift+Tab, which leaves the picture', () => {
    expect(keyOf(key('a'))).toBeNull();
    expect(keyOf(key('F2'))).toBeNull();
    expect(keyOf(key('ArrowLeft', { metaKey: true }))).toBeNull();
    expect(keyOf(key('Backspace', { altKey: true }))).toBeNull();
    expect(keyOf({ ...key('Tab'), shiftKey: true })).toBeNull();
    expect(keyOf(key('Enter', { isComposing: true }))).toBeNull();
  });
});
