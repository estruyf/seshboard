import { REPLY_SWIPE, swipeAxis, swipeReplies } from './companionReplies.ts';
import { startsEdgeSwipe } from './drawer.ts';

/** The most a message follows the finger: a little past where letting go replies. */
export const SWIPE_MOST = REPLY_SWIPE + 16;

export interface ReplySwipe {
  /** Whether a finger there does something else: it scrolls code sideways, or text is selected. */
  busy(target: EventTarget | null): boolean;
  /** Whether text is selected now: a finger that rested first selects, and drags what it selected. */
  selecting(): boolean;
  /** How far the message follows the finger, in px; 0 once the finger lifts. */
  onDrag(dx: number): void;
  onReply(): void;
}

/**
 * Follows a finger that swipes a message to the right to reply to it. Through touches, not pointer events: a swipe is
 * never quite level, so iOS took the finger over to scroll the list and sent `pointercancel`, and nothing replied. Once
 * the finger goes right, each move is taken from the browser (`preventDefault`), so the list stays where it is until
 * the finger lifts. One that starts up or down is a scroll until it lifts. Returns what stops it.
 */
export function followReplySwipe(el: EventTarget, { busy, selecting, onDrag, onReply }: ReplySwipe): () => void {
  let start: { x: number; y: number; at: number; id: number } | null = null;
  let swiping = false;
  let dx = 0;
  /** What the finger came down on. Its end goes there, also when that left the page since and nothing reaches the row. */
  let touched: EventTarget | null = null;
  const letGo = () => {
    touched?.removeEventListener('touchend', onEnd);
    touched?.removeEventListener('touchcancel', stop);
    touched = null;
  };
  const stop = () => {
    letGo();
    const swiped = swiping;
    start = null;
    swiping = false;
    if (swiped) onDrag(0);
  };
  const onStart = (e: Event) => {
    const event = e as TouchEvent;
    const touch = event.touches[0];
    // A second finger: a pinch, or a hand on the screen.
    if (event.touches.length !== 1 || !touch) return stop();
    if (startsEdgeSwipe(touch.clientX) || busy(event.target)) return;
    start = { x: touch.clientX, y: touch.clientY, at: event.timeStamp, id: touch.identifier };
    dx = 0;
    letGo();
    touched = event.target;
    touched?.addEventListener('touchend', onEnd);
    // The phone took the finger (a call, a system gesture): nothing was let go of.
    touched?.addEventListener('touchcancel', stop);
  };
  const onMove = (e: Event) => {
    const event = e as TouchEvent;
    const touch = event.touches[0];
    if (!start || !touch || touch.identifier !== start.id) return;
    dx = touch.clientX - start.x;
    if (!swiping) {
      const axis = selecting() ? 'y' : swipeAxis(dx, touch.clientY - start.y, event.timeStamp - start.at);
      if (axis === 'y') start = null;
      // Not cancelable: the browser has the finger, for as long as the list scrolls or, in Chromium, only for the first
      // move on a list that was still gliding.
      if (axis !== 'x' || !event.cancelable) return;
      swiping = true;
    }
    if (event.cancelable) event.preventDefault();
    // Never 0 with the finger down, also back past where it started: that says it lifted.
    onDrag(Math.max(1, Math.min(SWIPE_MOST, dx)));
  };
  const onEnd = () => {
    const replies = swiping && swipeReplies(dx);
    stop();
    // In the touch's own event: iOS opens the keyboard for the message box only from there.
    if (replies) onReply();
  };
  el.addEventListener('touchstart', onStart, { passive: true });
  el.addEventListener('touchmove', onMove, { passive: false });
  return () => {
    el.removeEventListener('touchstart', onStart);
    el.removeEventListener('touchmove', onMove);
    letGo();
  };
}
