/** Within this many px of the end counts as at the end of the conversation. */
export const AT_END_PX = 80;

type Scroller = Pick<HTMLElement, 'scrollTop' | 'scrollHeight' | 'clientHeight'>;

export const isAtEnd = (el: Scroller): boolean => el.scrollHeight - el.scrollTop - el.clientHeight < AT_END_PX;

/**
 * Whether the conversation was scrolled up since it was last left at `leftAt` (its `scrollTop` then). A scroll's event
 * comes a frame later, so what grows in between (an image that loads) would otherwise pull you back to the end.
 */
export const scrolledUp = (el: Scroller, leftAt: number): boolean => !isAtEnd(el) && el.scrollTop < leftAt - 1;

/**
 * `isAtEnd` for a finger that landed on a list you follow. `landed` is the `scrollTop` its end had then: what came in
 * since, or a view that shrank, put the end further down without you going anywhere. Null: no such finger.
 */
export const isAtEndSince = (el: Scroller, landed: number | null): boolean => isAtEnd(el) || (landed !== null && el.scrollTop > landed - AT_END_PX);

/**
 * Keeps a list still while a finger is on it, so nothing moves under a message you swipe. What would scroll it asks
 * `waits` first; when that said yes, `onLift` runs once the finger lifts, to do it then, with whether you were still at
 * the end. `atEnd` is `isAtEndSince` for this finger, when `following` said yes as it landed. `stop` ends it.
 */
export function stillUnderFinger(el: EventTarget & Scroller, following: () => boolean, onLift: (atEnd: boolean) => void): { waits(): boolean; atEnd(): boolean; stop(): void } {
  let touched: EventTarget | null = null;
  let landed: number | null = null;
  let waited = false;
  const atEnd = () => isAtEndSince(el, landed);
  const letGo = () => {
    touched?.removeEventListener('touchend', onEnd);
    touched?.removeEventListener('touchcancel', onEnd);
    touched = null;
    landed = null;
  };
  const onEnd = (event: Event) => {
    // Another finger's end, on the same element or on one inside it: the first is still down.
    if (event.target !== touched || (event as TouchEvent).targetTouches.length) return;
    const follows = atEnd();
    letGo();
    if (waited) onLift(follows);
    waited = false;
  };
  const onStart = (event: Event) => {
    // A second finger: the first one still holds the list.
    if ((event as TouchEvent).touches.length !== 1) return;
    letGo();
    landed = following() ? el.scrollHeight - el.clientHeight : null;
    // On what the finger came down on, not on the list: it may leave the page meanwhile, and its events don't bubble then.
    touched = event.target;
    touched?.addEventListener('touchend', onEnd);
    touched?.addEventListener('touchcancel', onEnd);
  };
  el.addEventListener('touchstart', onStart, { passive: true });
  return {
    waits: () => {
      if (touched) waited = true;
      return touched !== null;
    },
    atEnd,
    stop: () => {
      letGo();
      el.removeEventListener('touchstart', onStart);
    },
  };
}
