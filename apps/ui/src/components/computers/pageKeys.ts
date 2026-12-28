import { PAGE_KEYS, type AgentPageAct, type PageKey } from '@seshboard/protocol/client';
import { modKey } from '../../lib/shortcuts.ts';

/**
 * What a key press does in a page on another computer (AgentPagePad.tsx): a named key, or null for one that types text or
 * stays Seshboard's own (with ⌘, Ctrl or ⌥).
 */
export function pageKeyOf(event: { key: string; shiftKey: boolean; altKey: boolean; metaKey: boolean; ctrlKey: boolean }): Extract<AgentPageAct, { key: PageKey }> | null {
  if (modKey(event) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'a') return { key: 'SelectAll', shift: false };
  if (event.altKey || event.metaKey || event.ctrlKey) return null;
  // The space bar types text, except that it also presses a button and scrolls, so it goes as a key.
  const key = PAGE_KEYS.find((k) => k === (event.key === ' ' ? 'Space' : event.key));
  return key && key !== 'SelectAll' ? { key, shift: event.shiftKey } : null;
}

/** A shortcut of Seshboard's own, which can lead to another view. Not Ctrl+Alt: on Windows that is how some characters are typed. Nor Paste, or the modifier alone. */
export function isOwnShortcut(event: { key: string; altKey: boolean; metaKey: boolean; ctrlKey: boolean }): boolean {
  if (event.ctrlKey && event.altKey) return false;
  return (modKey(event) || event.ctrlKey) && !['Meta', 'Control', 'Shift', 'Alt', 'v', 'V'].includes(event.key);
}
