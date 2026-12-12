import { useEffect, useRef, useState } from 'react';
import { STEADY_MS, steadyPick } from './steadyValue.ts';

/** `value`, but a change shows only once it has held for `hold` ms (`steadyPick`): no flicker through short steps. */
export function useSteadyValue<T>(value: T | null, hold = STEADY_MS): T | null {
  const [shown, setShown] = useState<T | null>(value);
  const since = useRef({ value, at: Date.now() });
  if (!Object.is(since.current.value, value)) since.current = { value, at: Date.now() };
  const pick = steadyPick(shown, value, since.current.at, Date.now(), hold);
  useEffect(() => {
    if (!Object.is(pick, shown)) return setShown(pick);
    if (Object.is(value, shown)) return;
    // Check again once it has held long enough.
    const timer = setTimeout(() => setShown((s) => steadyPick(s, value, since.current.at, Date.now(), hold)), Math.max(0, hold - (Date.now() - since.current.at)) + 10);
    return () => clearTimeout(timer);
  }, [pick, shown, value, hold]);
  return pick;
}
