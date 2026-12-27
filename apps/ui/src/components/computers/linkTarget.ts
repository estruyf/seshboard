/** Where a click on a link opens its page: the session's browser here, or the system browser. */
export type LinkTarget = 'here' | 'outside';

/** The parts of a click (or auxclick) that decide where its link opens. */
export interface LinkClick {
  defaultPrevented: boolean;
  button: number;
  shiftKey: boolean;
  altKey: boolean;
}

/**
 * Where a click on a link of a session on another computer opens, as a link of this computer's own sessions does
 * (`openLinkInBrowser`): ⌘ (Ctrl), Shift, Alt, a middle click or the browser off go to the system browser, a plain click
 * to the session's browser. Null when the click opens nothing: another handler took it, or another button.
 * `mod` is `modKey(event)`, passed in so this stays free of the window.
 */
export function linkTarget(event: LinkClick, mod: boolean, browserOn: boolean): LinkTarget | null {
  if (event.defaultPrevented) return null;
  // A middle click opens a link in a new window, which here is the system browser's.
  if (event.button === 1) return 'outside';
  if (event.button !== 0) return null;
  return !browserOn || mod || event.shiftKey || event.altKey ? 'outside' : 'here';
}
