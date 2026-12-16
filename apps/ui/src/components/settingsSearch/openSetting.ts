import { useSessions } from '../../state/sessionsStore.ts';
import { settingsIndex } from './settingsIndex.ts';
import { jumpToSetting } from './SettingsSearch.tsx';

/** Opens Settings on a setting from its search entry, `target` narrowing where it lands (one profile among several). */
export function openSetting(id: string, target?: string): void {
  const entry = settingsIndex().find((e) => e.id === id);
  if (!entry) return;
  useSessions.getState().openSettings(entry.page);
  jumpToSetting(target ? { ...entry, target } : entry);
}
