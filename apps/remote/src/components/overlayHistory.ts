import { useEffect, useRef } from 'react';

/**
 * Overlays that the back gesture closes (sheets, the sessions drawer): each adds a history entry while open, and only
 * the top one takes Escape and the back gesture.
 */

/** Open overlays, so only the top one takes Escape and the back gesture. */
const stack: number[] = [];
/** Not from 1: after a reload an entry from before must not pass for one that is open now. */
let nextId = Date.now();
/**
 * An overlay closed by a button or Escape takes back its history entry with `history.back()`, which lands a moment
 * later. Until it has, its popstate is nobody's back gesture, and an overlay opening meanwhile (Changes, then Commit)
 * waits to add its own entry.
 */
let goingBack: Promise<unknown> | null = null;
/** The step back under way is on the way to another screen (`stepBack`): the one it lands on isn't shown. */
let passing = false;

/** One step back by the app itself; false when the browser had none to take. */
function goBack(): Promise<boolean> {
  const mine: Promise<boolean> = new Promise((resolve) => {
    const done = (landed: boolean) => {
      window.removeEventListener('popstate', onPop);
      clearTimeout(timer);
      // After every popstate listener has seen it: theirs run after this one.
      setTimeout(() => {
        if (goingBack === mine) goingBack = null;
        resolve(landed);
      });
    };
    const onPop = () => done(true);
    // A browser that doesn't fire it (nothing to go back to) mustn't hold overlays back for ever. Not too soon either: a
    // phone that is busy takes its time, and what is opened meanwhile would land in the wrong entry.
    const timer = setTimeout(() => done(false), 2_000);
    window.addEventListener('popstate', onPop);
  });
  goingBack = mine;
  history.back();
  return mine;
}

/**
 * Runs once an overlay's history entry is gone: picking a session in the drawer replaces the entry under it, so it
 * must not replace the drawer's own.
 */
export function afterOverlays(run: () => void): void {
  if (goingBack) void goingBack.then(() => afterOverlays(run));
  else run();
}

/** One step back on the way to another screen, which nothing on screen follows; false when there was none. */
export async function stepBack(): Promise<boolean> {
  passing = true;
  try {
    return await goBack();
  } finally {
    passing = false;
  }
}

/**
 * Whether a popstate is the app's own business: a step on the way to another screen, or an entry of an overlay that
 * isn't open. Such an entry stays ahead when a sheet or the drawer closes, with the screen it was over in it, and a
 * swipe forward (or back over it) must not bring that screen: it steps back to the entry under it.
 */
export function ownPop(state: unknown): boolean {
  if (passing) return true;
  const sheet = (state as { sheet?: unknown } | null)?.sheet;
  if (typeof sheet !== 'number' || stack.includes(sheet)) return false;
  void goBack();
  return true;
}

/** Whether this overlay is the top one. */
export const onTop = (id: number) => stack.at(-1) === id;

/**
 * While mounted: an entry in the stack and in the history (a tick later, so StrictMode's trial mount adds nothing).
 * The back gesture and Escape call `onClose` while it is on top; closed another way, it takes its entry back.
 * Returns its id, for `onTop`.
 */
export function useOverlayHistory(onClose: () => void, { escape = true }: { escape?: boolean } = {}): { current: number } {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const idRef = useRef(0);
  useEffect(() => {
    const id = nextId++;
    idRef.current = id;
    stack.push(id);
    let pushed = false;
    let cancelled = false;
    let viaHistory = false;
    const add = () => {
      if (cancelled) return;
      pushed = true;
      history.pushState({ ...(history.state as object | null), sheet: id }, '');
    };
    const push = setTimeout(() => afterOverlays(add));
    const onPop = () => {
      if (goingBack || !pushed || stack.at(-1) !== id) return;
      viaHistory = true;
      closeRef.current();
    };
    const onKey = (event: KeyboardEvent) => {
      if (!escape || event.key !== 'Escape' || stack.at(-1) !== id || event.defaultPrevented) return;
      event.preventDefault();
      closeRef.current();
    };
    window.addEventListener('popstate', onPop);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('popstate', onPop);
      document.removeEventListener('keydown', onKey);
      clearTimeout(push);
      cancelled = true;
      stack.splice(stack.indexOf(id), 1);
      // Closed another way: take back the history entry it added.
      if (pushed && !viaHistory && (history.state as { sheet?: number } | null)?.sheet === id) void goBack();
    };
  }, [escape]);
  return idRef;
}
