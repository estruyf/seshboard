import type { MainView } from '../state/sessionsStore.ts';

/**
 * Whether a key is still for a session's pane (find, the panels' toggles). Settings is a sheet over the view it opened
 * from, which stays mounted (inert) behind it, so a pane's own keys wait until Settings closes and Settings gets them
 * (⌘F is its search). A key something else took already isn't the pane's either.
 */
export function paneKeyOn(event: { defaultPrevented: boolean }, view: MainView): boolean {
  return !event.defaultPrevented && view === 'session';
}
