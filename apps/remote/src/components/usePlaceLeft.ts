import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { isAtEnd } from '../lib/followEnd.ts';

/** Where you were in a conversation: the first message on screen and how far under the top it was. */
interface Left {
  item: string;
  offset: number;
  /** The newest message then. */
  last: string | null;
}

/** Each conversation you left while reading further up, by its session's key. Only while the app is open. */
const PLACES = new Map<string, Left>();

/** How long a message that isn't loaded yet is waited for, and how long the place is held once it is there. */
const WAIT_MS = 10_000;
const HOLD_MS = 1_500;

export interface LeftPlace {
  /** The session's key in the list. */
  key: string;
  /** You came back to it, with the back gesture or from what you opened in it. */
  returned: boolean;
  /** A companion's chat: any way back to it is a way back, while it says nothing new. */
  companion: boolean;
}

/**
 * Coming back to a conversation, it opens where you left it. One you left at its end opens at its end, and so does one
 * you open afresh. `restore` puts it there, on every layout until its messages are in; false once there is nothing to
 * do, and from your first touch on.
 */
export function usePlaceLeft({ scroller, atEnd, last, jumps, key, returned, companion }: LeftPlace & { scroller: RefObject<HTMLDivElement | null>; atEnd: RefObject<boolean>; last: string | null; /** It opens at a message of its own. */ jumps: boolean }): { restore(): boolean; /** It is further up than what is loaded. */ missing(): boolean } {
  const [found] = useState(() => (jumps ? null : (PLACES.get(key) ?? null)));
  const wanted = useRef(found);
  const until = useRef(Date.now() + WAIT_MS);
  const held = useRef(false);
  const newest = useRef(last);
  newest.current = last;

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const mine = () => (wanted.current = null);
    const events = ['touchstart', 'wheel', 'keydown', 'pointerdown'] as const;
    for (const event of events) el.addEventListener(event, mine, { passive: true });
    return () => {
      for (const event of events) el.removeEventListener(event, mine);
      // Left before it was back in its place, or from another tab of the chat: it stays as it was.
      if (wanted.current || !el.clientHeight) return;
      const top = el.getBoundingClientRect().top;
      const item = isAtEnd(el) ? undefined : [...el.querySelectorAll<HTMLElement>('[data-remote-item]')].find((row) => row.getBoundingClientRect().bottom > top);
      if (item) PLACES.set(key, { item: item.dataset.remoteItem!, offset: item.getBoundingClientRect().top - top, last: newest.current });
      else PLACES.delete(key);
    };
  }, [key]);

  const goesBack = (place: Left) => returned || (companion && place.last === newest.current);

  return {
    // Through the refs: the conversation holds on to the first one it got.
    restore() {
      const place = wanted.current;
      const el = scroller.current;
      if (!place || !el || newest.current === null) return false;
      if (Date.now() > until.current || !goesBack(place)) {
        wanted.current = null;
        return false;
      }
      const row = el.querySelector(`[data-remote-item="${CSS.escape(place.item)}"]`);
      if (!row) return false;
      if (!held.current) {
        held.current = true;
        until.current = Date.now() + HOLD_MS;
      }
      atEnd.current = false;
      el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - place.offset;
      return true;
    },
    missing() {
      const place = wanted.current;
      return !!place && newest.current !== null && Date.now() <= until.current && goesBack(place) && !scroller.current?.querySelector(`[data-remote-item="${CSS.escape(place.item)}"]`);
    },
  };
}
