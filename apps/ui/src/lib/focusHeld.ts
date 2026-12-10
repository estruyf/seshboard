/**
 * What holds the focus so that a box opening by itself (a companion opened from Quick start, a link, the rail) must not
 * take it: an open dialog or menu, or a permission card or a companion's question waiting on you. Pure: it takes the
 * page as a parameter, so tests pass a stand-in.
 */
export const FOCUS_HOLDERS = '[role=dialog], [role=alertdialog], [role=menu], [data-permission-request]';

/** The part of `document` this reads. */
export interface FocusPage {
  querySelector(selector: string): unknown;
}

/** True when a dialog, a menu or a waiting card is on the page: a soft focus request leaves the focus where it is. */
export function focusHeld(page: FocusPage | null | undefined = typeof document === 'undefined' ? null : document): boolean {
  return !!page?.querySelector(FOCUS_HOLDERS);
}
