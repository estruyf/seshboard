import type { SimulatorKey } from '@seshboard/protocol/client';

type KeyEvent = { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey?: boolean; isComposing?: boolean };

/** What a key press types: its character, or null for anything else (a shortcut, an arrow, Tab, Enter: those are keys, `keyOf`). */
export function typedText(event: KeyEvent): string | null {
  if (event.isComposing || event.metaKey) return null;
  // AltGr reports Ctrl and Alt together on Windows, and types a character; Ctrl alone is a shortcut.
  if (event.ctrlKey && !event.altKey) return null;
  // A key's name (Tab, ArrowUp, Enter, Dead) is longer than one character; an emoji is one character in two code units.
  return [...event.key].length === 1 ? event.key : null;
}

const KEYS: Record<string, SimulatorKey> = { Backspace: 'backspace', Delete: 'delete', Enter: 'enter', Tab: 'tab', Escape: 'escape', ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

/**
 * The simulator key a key press is, or null. A press with ⌘, Ctrl or Alt held is a shortcut, and Shift+Tab stays the way
 * out of the picture for the keyboard.
 */
export function keyOf(event: KeyEvent): SimulatorKey | null {
  if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return null;
  if (event.key === 'Tab' && event.shiftKey) return null;
  return KEYS[event.key] ?? null;
}
