import { useUsageSync } from '../components/UsageBand.tsx';
import { useCompanionPace } from '../components/companions/useCompanionFace.ts';
import { useSavedPromptsSync } from '../components/savedPrompts/savedPromptsStore.ts';
import { useAskSync } from './askStore.ts';
import { useBrowserPopoutsSync } from './browserWindow.ts';
import { useCompanionAsksSync } from './companionAsksStore.ts';
import { useCompanionSeenSync, useJobReadWatch } from './companionSeenStore.ts';
import { useCompanionsSync } from './companionsStore.ts';
import { useLimitsSync } from './limitsStore.ts';
import { useLooseEndsSync } from './looseEndsStore.ts';
import { useOrchestratorSync } from './orchestratorStore.ts';
import { usePersonasSync } from './personasStore.ts';
import { usePreferencesSync } from './preferencesStore.ts';
import { useProfilesSync } from './profilesStore.ts';
import { useProjectsSync } from './projectsStore.ts';
import { useProvidersSync } from './providersStore.ts';
import { useSignInSync } from './signInStore.ts';
import { useTerminalsSync } from './terminalsStore.ts';
import { useThemesSync } from './themeStore.ts';
import { useUpNextSync } from './upNextStore.ts';
import { useBrowserPanelSync } from './useBrowserPanelSync.ts';
import { useCanvasSync } from './useCanvasSync.ts';
import { useCatchUpSync } from './useCatchUpSync.ts';
import { useComputersSync } from './useComputersSync.ts';
import { useDraftsSync } from './useDraftsSync.ts';
import { useHostsSync } from './useHostsSync.ts';
import { useModsSync } from './useModsSync.ts';
import { usePopoutsSync } from './usePopoutsSync.ts';
import { useReminderClear } from './useReminderClear.ts';
import { useRemoteSync } from './useRemoteSync.ts';
import { useSessionsSync } from './useSessionsSync.ts';

/**
 * What a window that shows sessions needs from the engine and main: the main window and a session's own window both call
 * it, once. A list the session view reads is loaded here and nowhere else, so neither window can be left without it. What
 * only the main window shows (the sidebar, schedules, updates) or does for the whole app stays in `App`; a part that says
 * or saves something once for the whole app checks `secondaryWindow` itself.
 */
export function useSessionWindowSync(): void {
  useSessionsSync();
  useHostsSync();
  // Paired computers: a companion's jobs there, and a chat there.
  useComputersSync();
  useRemoteSync();
  useProjectsSync();
  useProfilesSync();
  useProvidersSync();
  useTerminalsSync();
  useDraftsSync();
  usePopoutsSync();
  // The session's browser can be in a window of its own: its tabs come back here when that window goes.
  useBrowserPopoutsSync();
  // The Browser panel's profiles, favourites, bookmarks and history.
  useBrowserPanelSync();
  useUsageSync();
  usePreferencesSync();
  useThemesSync();
  useOrchestratorSync();
  // A companion's chat: which one it is, its style, look and jobs, what you have seen of it, and what you asked it from here.
  useCompanionsSync();
  usePersonasSync();
  useCompanionSeenSync();
  useJobReadWatch();
  useCompanionAsksSync();
  useCompanionPace();
  useCatchUpSync();
  useLooseEndsSync();
  useReminderClear();
  useUpNextSync();
  useModsSync();
  useLimitsSync();
  useSignInSync();
  // Saved prompts reach the slash menu and the message box; a change made in any window shows in all.
  useSavedPromptsSync();
  useAskSync();
  // Its canvases: the one its agent opens shows here, in the theme's colours, and the engine knows this window has it open.
  useCanvasSync();
}
