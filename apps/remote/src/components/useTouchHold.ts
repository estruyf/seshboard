import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';

/** How long after the finger lifts, or the scrolling stops, the list stays as it is: long enough for a tap to land. */
const SETTLE_MS = 400;

/**
 * True while a finger is on the list (pointer down until a moment after the last one is up) and while it scrolls (#261), so
 * the list can keep its rows in place instead of moving one under a tap. A mouse doesn't hold: it hovers, it doesn't
 * touch. `handlers` go on the element that holds the rows (`list`, which is also what scrolling is matched against).
 */
export function useTouchHold(list: RefObject<HTMLElement | null>) {
  const [held, setHeld] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The fingers on the list, by pointer id: the hold lasts until the last one is up.
  const pointers = useRef(new Set<number>());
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
      if (!pointers.current.size) release();
    };
    // The up can land elsewhere than on the list (the touched row went away), so it's heard on the window.
    const onUp = (event: globalThis.PointerEvent) => {
      if (!pointers.current.delete(event.pointerId) || pointers.current.size) return;
      release();
    };
    // A touch that never ends (the app went to the background) must not freeze the list.
    const onHidden = () => {
      if (!document.hidden || !pointers.current.size) return;
      pointers.current.clear();
      release();
    };
    document.addEventListener('scroll', onScroll, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      document.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
      document.removeEventListener('visibilitychange', onHidden);
      clearTimeout(timer.current);
    };
  }, [list]);
  return {
    held,
    handlers: {
      onPointerDownCapture: (event: PointerEvent) => {
        if (event.pointerType === 'mouse') return;
        pointers.current.add(event.pointerId);
        hold();
      },
    },
  };
}
