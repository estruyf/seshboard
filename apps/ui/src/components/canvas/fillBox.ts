import type { ContextItem } from '@seshboard/protocol/client';
import { useDrafts } from '../../state/draftsStore.ts';
import { shownElsewhere } from '../../state/popoutsStore.ts';

/**
 * Puts what a canvas composed in the message box with this key, which takes the focus. A session in a window of its own
 * has no box here: that window takes it (chips go along with the draft) and comes to the front.
 */
export function fillBox(key: string, { text, items }: { text: string; items: readonly ContextItem[] }): void {
  const store = useDrafts.getState();
  if (items.length) store.addContext(key, items);
  if (shownElsewhere(key)) {
    if (text.trim()) window.seshboard?.browserToMessage({ kind: 'text', text }, key);
    window.seshboard?.showSession(key);
  } else if (text.trim()) store.requestQuote(key, text, { plain: true });
  else store.requestFocus(key);
}
