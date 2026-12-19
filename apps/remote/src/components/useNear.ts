import { useEffect, useState, type RefObject } from 'react';

/** How far outside the view something is readied, so it is there when you scroll to it. */
const NEAR_PX = 600;

/** Whether the element has been in view or near it, in the list it scrolls in: what is far up a long session isn't asked for over the phone's connection. */
export function useNear(ref: RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (near || !el) return;
    let root = el.parentElement;
    while (root && !/auto|scroll/.test(getComputedStyle(root).overflowY)) root = root.parentElement;
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { root, rootMargin: `${NEAR_PX}px 0px` });
    observer.observe(el);
    return () => observer.disconnect();
  }, [near, ref]);
  return near;
}
