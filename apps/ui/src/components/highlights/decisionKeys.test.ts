import { describe, expect, it } from 'vitest';
import { decisionKey } from './decisionKeys.ts';

const press = (key: string, more: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; isComposing: boolean; repeat: boolean; defaultPrevented: boolean }> = {}) => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...more });

describe('number keys on an open Decision', () => {
  it('picks the option of the digit, while focus is outside a text field', () => {
    expect(decisionKey(press('1'), 'body', 3)).toBe(0);
    expect(decisionKey(press('3'), 'other', 3)).toBe(2);
  });

  it('leaves digits typed in the message box or a field as text', () => {
    expect(decisionKey(press('1'), 'text-field', 3)).toBeNull();
  });

  it('ignores a digit past the options, 0, modifiers and what was handled already', () => {
    expect(decisionKey(press('4'), 'body', 3)).toBeNull();
    expect(decisionKey(press('0'), 'body', 3)).toBeNull();
    expect(decisionKey(press('1', { metaKey: true }), 'body', 3)).toBeNull();
    expect(decisionKey(press('2', { defaultPrevented: true }), 'body', 3)).toBeNull();
    expect(decisionKey(press('2', { isComposing: true }), 'body', 3)).toBeNull();
  });

  it('answers once while the key is held down', () => {
    expect(decisionKey(press('1', { repeat: true }), 'body', 3)).toBeNull();
  });
});
