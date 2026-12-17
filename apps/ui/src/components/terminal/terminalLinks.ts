import { openFavorite } from '../../state/browserViewStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useWebPreview } from '../../state/webPreviewStore.ts';
import { inAppAddress, linkAddress } from './linkRules.ts';

/**
 * Opens a web link of a terminal. With the browser on, a session's terminal opens it in the session's browser (a tab
 * already on that address comes to the front), the window's own terminal in the Browser view. `system` (⌘-click, or
 * Ctrl-click, and the menu's item), the browser off or an address it doesn't load leaves it to the system browser.
 */
export function openTerminalLink(uri: string, sessionId: string | null, system: boolean): void {
  const address = linkAddress(uri);
  if (!address) return;
  const url = system ? null : inAppAddress(address, usePreferences.getState().prefs.browserEnabled);
  if (!url) {
    window.open(address, '_blank');
    return;
  }
  if (sessionId) useWebPreview.getState().open(sessionId, url);
  else openFavorite(url);
}
