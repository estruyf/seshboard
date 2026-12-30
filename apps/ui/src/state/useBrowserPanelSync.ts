import { useBrowserBookmarksSync } from './browserBookmarksStore.ts';
import { useBrowserFavoritesSync } from './browserFavoritesStore.ts';
import { useBrowserHistorySync } from './browserHistory.ts';
import { useBrowserProfilesSync } from './browserProfilesStore.ts';

/**
 * The lists a Browser panel shows: favourites, history, bookmarks and browser profiles. Each window has stores of its
 * own, so every window that can show the panel mounts this once: the main window, a pop-out and a browser window.
 * Without it the panel has only the Default profile and saves nothing.
 */
export function useBrowserPanelSync(): void {
  useBrowserFavoritesSync();
  useBrowserHistorySync();
  useBrowserBookmarksSync();
  useBrowserProfilesSync();
}
