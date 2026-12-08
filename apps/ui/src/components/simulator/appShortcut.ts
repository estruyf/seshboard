import { matches, SHORTCUTS } from '../../lib/shortcuts.ts';

/**
 * Whether a key press is one of Seshboard's own shortcuts rather than something to type into the simulator: a key with
 * ⌘, Ctrl or Alt held that the registry knows. Those go on to the app as they would anywhere else; everything else,
 * and a modifier that no shortcut uses, is the simulator's. Pure (the platform is read when called), with tests.
 */
export function isAppShortcut(event: { key: string; code?: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }): boolean {
  if (!event.metaKey && !event.ctrlKey && !event.altKey) return false;
  return SHORTCUTS.some((shortcut) => shortcut.keys.length > 0 && matches(event, shortcut.id));
}
