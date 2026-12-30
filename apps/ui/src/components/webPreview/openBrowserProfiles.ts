import { showInMain } from '../../state/popoutsStore.ts';
import { openSetting } from '../settingsSearch/openSetting.ts';

/**
 * Settings › Browser, scrolled to Browser profiles (the button under the Browser's tabs and the profile menus): the
 * same jump as picking it in Settings' search, so the index says once where the section is. From a pop-out or a
 * browser window, the main window shows it.
 */
export function openBrowserProfiles(): void {
  if (showInMain({ kind: 'settings', section: 'browser', setting: 'browser-profiles' })) return;
  openSetting('browser-profiles');
}
