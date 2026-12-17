import { useEffect } from 'react';
import { create } from 'zustand';
import type { ClaudeUpdateState, OptionalProvider, ProviderDetection } from '@seshboard/protocol/client';
import { backStep, jumpTo, nextStep, type SetupStep } from '../components/setup/setupSteps.ts';
import { RENDER_COUNTS } from '../lib/renderCounts.ts';
import { useClaudeUpdate } from './claudeUpdateStore.ts';
import { usePreferences } from './preferencesStore.ts';
import { useProfiles } from './profilesStore.ts';
import { useProjects } from './projectsStore.ts';
import { useProviders } from './providersStore.ts';

interface SetupState {
  /** The first launch setup takes the whole window. */
  open: boolean;
  step: SetupStep;
  /** The furthest step reached (`setupSteps.ts`). */
  visited: SetupStep;
  /** Opened on a fresh install (not Run setup again): found agents start on, and Welcome comes first. */
  fresh: boolean;
  /** The provider profiles this setup added: turning a provider off again removes only these. */
  addedProfiles: string[];
  /** Providers the person turned off on step 1, so their default (on) no longer applies. */
  declined: OptionalProvider[];
  /** The projects this setup added on step 2: unchecking one removes only these, never a project added before. */
  addedProjects: string[];
  /** "Work and personal" on step 1: Ready offers to add the second profile. */
  twoProfiles: boolean;
  /** Opens the setup: on Welcome for a fresh install, on step 1 from Settings › General. */
  start(fresh: boolean): void;
  next(): void;
  back(): void;
  jump(step: number): void;
  /** Leaves the setup. Sets `setupCompletedAt` only the first time (null), so running it again never changes it. */
  finish(): void;
  addProfile(id: string): void;
  forgetProfile(id: string): void;
  decline(provider: OptionalProvider, declined: boolean): void;
  setTwoProfiles(two: boolean): void;
  addProject(root: string): void;
  forgetProject(root: string): void;
}

// A fresh install opens on the setup from the first paint (the preload reads the preferences synchronously).
const pendingAtLaunch = usePreferences.getState().prefs.setupCompletedAt === null;

export const useSetup = create<SetupState>()((set, get) => ({
  open: pendingAtLaunch,
  step: 0,
  visited: 0,
  fresh: pendingAtLaunch,
  addedProfiles: [],
  declined: [],
  addedProjects: [],
  twoProfiles: false,
  start: (fresh) => set({ open: true, fresh, step: fresh ? 0 : 1, visited: fresh ? 0 : 1, addedProfiles: [], declined: [], addedProjects: [], twoProfiles: false }),
  next: () => set((s) => nextStep(s)),
  back: () => set((s) => backStep(s)),
  jump: (step) => set((s) => jumpTo(s, step)),
  finish: () => {
    const { prefs, update } = usePreferences.getState();
    if (prefs.setupCompletedAt === null) update({ setupCompletedAt: Date.now() });
    if (get().open) set({ open: false });
  },
  addProfile: (id) => set((s) => ({ addedProfiles: s.addedProfiles.includes(id) ? s.addedProfiles : [...s.addedProfiles, id] })),
  forgetProfile: (id) => set((s) => ({ addedProfiles: s.addedProfiles.filter((p) => p !== id) })),
  decline: (provider, declined) => set((s) => ({ declined: declined ? [...new Set([...s.declined, provider])] : s.declined.filter((p) => p !== provider) })),
  setTwoProfiles: (twoProfiles) => set({ twoProfiles }),
  addProject: (root) => set((s) => ({ addedProjects: s.addedProjects.includes(root) ? s.addedProjects : [...s.addedProjects, root] })),
  forgetProject: (root) => set((s) => ({ addedProjects: s.addedProjects.filter((p) => p !== root) })),
}));

/** Opens the setup while it was never finished (a fresh install): at launch, and when the preference goes back to null. */
export function useSetupSync(): void {
  const pending = usePreferences((s) => s.prefs.setupCompletedAt === null);
  useEffect(() => {
    if (pending && !useSetup.getState().open) useSetup.getState().start(true);
  }, [pending]);
}

/**
 * The smoke test's handles on the setup (a smoke build only, `RENDER_COUNTS`): open it on a step, stand in for what
 * `providers.detect` and the Claude Code check found, and read the profiles. A release carries none of it.
 */
if (RENDER_COUNTS && typeof window !== 'undefined') {
  const smoke = ((window as unknown as { __smoke?: Record<string, unknown> }).__smoke ??= {});
  smoke.setup = {
    open: (step: SetupStep, fresh = false) => useSetup.setState({ open: true, step, visited: step, fresh, addedProfiles: [], declined: [], addedProjects: [], twoProfiles: false }),
    close: () => useSetup.setState({ open: false }),
    state: () => ({ open: useSetup.getState().open, step: useSetup.getState().step }),
    /** Null asks the engine again. */
    detections: (list: ProviderDetection[] | null) => useProviders.setState({ detected: list }),
    detected: () => useProviders.getState().detected,
    claude: (state: ClaudeUpdateState | null) => useClaudeUpdate.setState({ state }),
    claudeState: () => useClaudeUpdate.getState().state,
    /** The projects added (Settings › Projects and sessions' list), as the window has them. */
    addedProjects: () => [...useProjects.getState().projects.values()].filter((p) => p.added).map((p) => p.root),
    profiles: () => useProfiles.getState().profiles.map((p) => ({ id: p.id, provider: p.provider ?? 'claude' })),
  };
}
