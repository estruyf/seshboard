/**
 * Number keys for an open Decision, as pure logic: digits pick an option when the session's view has the keys and
 * nothing that takes text has focus (digits typed in the message box are text, as for a question card).
 */
import { matches } from '../../lib/shortcuts.ts';

export interface DecisionKeyEvent {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
  /** The key is held down. */
  repeat?: boolean;
  defaultPrevented?: boolean;
}

/** Where focus is: nowhere, a field that takes text, or anything else. */
export type DecisionKeyTarget = 'body' | 'text-field' | 'other';

/** The option a key press picks (0-based), or null. */
export function decisionKey(event: DecisionKeyEvent, target: DecisionKeyTarget, optionCount: number): number | null {
  if (event.isComposing || event.repeat || event.defaultPrevented || target === 'text-field') return null;
  if (!matches(event, 'decision.pick')) return null;
  const index = Number(event.key) - 1;
  return index >= 0 && index < optionCount ? index : null;
}
