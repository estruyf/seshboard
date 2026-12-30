import { parsePlaces, placeFor } from './appSite.ts';

/** Which app has which place in this browser. Not secret: an app's id says nothing about it. */
const PLACES = 'seshboard-apps';

/** The app's place, kept for it; null when every place is taken. */
export function takePlace(appId: string): number | null {
  try {
    const places = parsePlaces(localStorage.getItem(PLACES));
    const slot = placeFor(places, appId);
    if (slot !== null) localStorage.setItem(PLACES, JSON.stringify({ ...places, [slot]: appId }));
    return slot;
  } catch {
    // Storage is off: nothing is kept in this browser, so the first place is as good as any.
    return 1;
  }
}
