import type { ContextItem, ImageAttachment } from '@seshboard/protocol/client';
import { useDrafts } from './draftsStore.ts';
import { shownElsewhere } from './popoutsStore.ts';

/**
 * Puts text and chips for you in the message box with this key, which takes the focus (`soft`: unless a dialog or a
 * permission card holds it). A session in a window of its own has no box here: that window gets them both, and only it
 * writes the draft, as two windows writing one within the relay's delay undo each other. It comes to the front. With
 * `front` false nothing does, and chips and pictures wait in the box without the focus.
 */
export function fillBox(key: string, { text, items, images }: { text: string; items: readonly ContextItem[]; images?: readonly ImageAttachment[] }, soft = false, front = true): void {
  if (shownElsewhere(key)) {
    window.seshboard?.browserToMessage({ kind: 'text', text, items: [...items], soft, ...(images?.length ? { images: [...images] } : {}), ...(front ? {} : { front }) }, key);
    if (front) window.seshboard?.showSession(key);
    return;
  }
  const store = useDrafts.getState();
  if (items.length) store.addContext(key, items);
  if (images?.length) store.requestImages(key, [...images]);
  if (text.trim()) store.requestQuote(key, text, { plain: true, soft });
  else if (front) store.requestFocus(key, { soft });
}
