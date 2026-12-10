import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';

/** How long after the finger lifts, or the scrolling stops, the list stays as it is: long enough for a tap to land. */
const SETTLE_MS = 400;

/**
 * True while a finger is on the list (pointer down until a moment after pointer up) and while it scrolls (#261), so
 * the list can keep its rows in place instead of moving one under a tap. A mouse doesn't hold: it hovers, it doesn't
 * touch. `handlers` go on the element that holds the rows (`list`, which is also what scrolling is matched against).
 */
export function useTouchHold(list: RefObject<HTMLElement | null>) {
  const [held, setHeld] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const down = useRef(false);
  const hold = () => {
    clearTimeout(timer.current);
    setHeld(true);
  };
  const release = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setHeld(false), SETTLE_MS);
  };
  useEffect(() => {
    const onScroll = (event: Event) => {
      const el = list.current;
      const target = event.target as Node;
      if (!el || !(target === document || target.contains(el) || el.contains(target))) return;
      hold();
      if (!down.current) release();
    };
    document.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('scroll', onScroll, true);
      clearTimeout(timer.current);
    };
  }, [list]);
  const touch = (event: PointerEvent) => event.pointerType !== 'mouse';
  return {
    held,
    handlers: {
      onPointerDownCapture: (event: PointerEvent) => {
        if (!touch(event)) return;
        down.current = true;
        hold();
      },
      // A scroll takes the touch over with a cancel: the scroll events then keep the hold.
      onPointerUpCapture: (event: PointerEvent) => {
        if (!touch(event)) return;
        down.current = false;
        release();
      },
      onPointerCancelCapture: (event: PointerEvent) => {
        if (!touch(event)) return;
        down.current = false;
        release();
      },
    },
  };
}
