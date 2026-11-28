import { withCanvasPref, type CanvasPref } from '@seshboard/protocol/client';

/*
 * Your canvases on the activity bar (the nav rail, #384). Settings › Canvases offers a canvas; the bar's right-click
 * menu shows or hides each offered one (`navCanvases`). Pure, for its tests.
 */

/** The canvases the bar shows, in order: shown, offered, on, and still in your canvases folder. */
export function navCanvasIds(nav: readonly string[], prefs: Readonly<Record<string, CanvasPref>>, existing: readonly string[]): string[] {
  return nav.filter((id) => prefs[id]?.offered === true && prefs[id]?.on !== false && existing.includes(id));
}

/** The canvases the bar's menu lists: offered and on, in your canvases folder's order. */
export const offeredCanvasIds = (prefs: Readonly<Record<string, CanvasPref>>, existing: readonly string[]): string[] =>
  existing.filter((id) => prefs[id]?.offered === true && prefs[id]?.on !== false);

/** Pin to the activity bar (a session's rail): offered, and shown at the end of the bar. */
export function pinCanvas(prefs: Readonly<Record<string, CanvasPref>>, nav: readonly string[], id: string): { canvasPrefs: Record<string, CanvasPref>; navCanvases: string[] } {
  return { canvasPrefs: withCanvasPref(prefs, id, { offered: true }), navCanvases: nav.includes(id) ? [...nav] : [...nav, id] };
}

/** Unpin: off the bar, still offered in its menu. */
export const unpinCanvas = (nav: readonly string[], id: string): string[] => nav.filter((other) => other !== id);

/** The bar's menu: shown again at the end, or hidden. */
export const toggleNavCanvas = (nav: readonly string[], id: string): string[] => (nav.includes(id) ? unpinCanvas(nav, id) : [...nav, id]);

/** Settings' Offer on the activity bar: on offers it, off takes it off the bar too. */
export function offerCanvas(prefs: Readonly<Record<string, CanvasPref>>, nav: readonly string[], id: string, offered: boolean): { canvasPrefs: Record<string, CanvasPref>; navCanvases: string[] } {
  return { canvasPrefs: withCanvasPref(prefs, id, { offered }), navCanvases: offered ? [...nav] : unpinCanvas(nav, id) };
}
