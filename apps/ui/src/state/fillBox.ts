import type { ContextItem } from '@seshboard/protocol/client';
import { useDrafts } from './draftsStore.ts';
import { shownElsewhere } from './popoutsStore.ts';

/**
 * Puts text and chips for you in the message box with this key, which takes the focus (`soft`: unless a dialog or a
 * permission card holds it). A session in a window of its own has no box here: that window gets them both, and only it
 * writes the draft, as two windows writing one within the relay's delay undo each other. It comes to the front.
 */
export function fillBox(key: string, { text, items }: { text: string; items: readonly ContextItem[] }, soft = false): void {
  if (shownElsewhere(key)) {
    window.seshboard?.browserToMessage({ kind: 'text', text, items: [...items], soft }, key);
    window.seshboard?.showSession(key);
    return;
  }
  const store = useDrafts.getState();
  if (items.length) store.addContext(key, items);
  if (text.trim()) store.requestQuote(key, text, { plain: true, soft });
  else store.requestFocus(key, { soft });
}
