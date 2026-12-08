import { create } from 'zustand';
import { NO_COMPANION_VIEW, type CompanionViewState, type ViewBefore } from './companionView.ts';

/**
 * A companion's view (#424): whose view is on, and what to put back when you leave. Window state, never saved: the
 * app opens in the normal view. The actions are in `companionViewActions.ts`; the rules in `companionView.ts`.
 */
export const useCompanionView = create<CompanionViewState>()(() => NO_COMPANION_VIEW);

/** The companion whose view is on now, or null. */
export const companionViewId = (): string | null => useCompanionView.getState().id;

/**
 * What back and forward (`navHistoryStore`) do with the view, set by `companionViewActions.ts` when it loads: the
 * history stays free of the stores the actions need (tests import it without a window).
 */
export const companionViewHistory: {
  /** What is on screen now, to put back on leaving. */
  screen(): ViewBefore | null;
  /** Puts the view on (a companion's id) or off for a place, `was` being what was on screen before it, with its thread. */
  apply(id: string | null, was: ViewBefore | null, job?: string | null): void;
  /** Runs a change without the view reacting to it. */
  quietly<T>(change: () => T): T;
} = { screen: () => null, apply: () => {}, quietly: (change) => change() };
