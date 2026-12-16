import type { CanvasPref } from '@seshboard/protocol/client';

/*
 * Your canvases on the activity bar (the nav rail, #384): one Canvases item lists them in the panel, and the ones you
 * pick (Show on activity bar, or Pin to the activity bar on a session's rail) get a button of their own below it
 * (`navCanvases`). Pure, for its tests.
 */

/** Whether a canvas of yours is on (Settings › Canvases). */
export const canvasOn = (prefs: Readonly<Record<string, CanvasPref>>, id: string): boolean => prefs[id]?.on !== false;

/** The canvases with a button of their own, in order: picked, on, and still in your canvases folder. */
export function navCanvasIds(nav: readonly string[], prefs: Readonly<Record<string, CanvasPref>>, existing: readonly string[]): string[] {
  return nav.filter((id) => canvasOn(prefs, id) && existing.includes(id));
}

/** Show on activity bar: a button of its own at the end of the canvases' buttons. */
export const showOnBar = (nav: readonly string[], id: string): string[] => (nav.includes(id) ? [...nav] : [...nav, id]);

/** Remove from activity bar: the button goes, the canvas stays in the Canvases list. */
export const removeFromBar = (nav: readonly string[], id: string): string[] => nav.filter((other) => other !== id);

/** The rows of the Canvases list: the canvases that are on, matching the filter by name or id. */
export function listedCanvases<T extends { id: string; name: string }>(canvases: readonly T[], prefs: Readonly<Record<string, CanvasPref>>, filter: string): T[] {
  const words = filter.trim().toLowerCase();
  return canvases.filter((c) => canvasOn(prefs, c.id) && (!words || c.name.toLowerCase().includes(words) || c.id.toLowerCase().includes(words)));
}

/** The list shows a filter field once it is this long. */
export const CANVAS_FILTER_FROM = 8;

/**
 * Which one the activity bar marks as selected for your canvases: with a canvas on screen, its own button when it has
 * one, else the Canvases item; never both. With no canvas on screen, the Canvases item while the panel shows its list.
 */
export function canvasMarks(onScreen: string | null, shown: readonly string[], listOpen: boolean): { item: boolean; button: string | null } {
  if (onScreen !== null) return shown.includes(onScreen) ? { item: false, button: onScreen } : { item: true, button: null };
  return { item: listOpen, button: null };
}
