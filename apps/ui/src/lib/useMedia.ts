import { useEffect, useState } from 'react';

/** Whether a media query matches now, following its changes. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof matchMedia === 'function' && matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const change = () => setMatches(list.matches);
    change();
    list.addEventListener('change', change);
    return () => list.removeEventListener('change', change);
  }, [query]);
  return matches;
}

/** Dark mode now (it follows View › Appearance). */
export const useDarkMode = () => useMediaQuery('(prefers-color-scheme: dark)');
/**
 * Reduce motion, as the system asks. Read again at each render too: a change made without a `change` event (an
 * emulated one) must still stop the next animation.
 */
export function useReducedMotion(): boolean {
  const heard = useMediaQuery('(prefers-reduced-motion: reduce)');
  return heard || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
}
