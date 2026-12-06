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
/** Reduce motion, as the system asks. */
export const useReducedMotion = () => useMediaQuery('(prefers-reduced-motion: reduce)');
