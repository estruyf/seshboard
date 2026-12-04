import { waitingFor } from './attention.ts';
import { useComputers } from './computersStore.ts';
import { useHosts } from './hostsStore.ts';
import { usePreferences } from './preferencesStore.ts';
import { remoteRowId } from './remoteSelection.ts';
import type { WaitingRequest } from './sidebarOrder.ts';
import type { WaitingOrder } from './sidebarRows.ts';

/** The prompts sessions wait on, this computer's and other computers' (in their rows' ids). */
export function waitingRequestsNow(): WaitingRequest[] {
  const remote = [...useComputers.getState().lists].flatMap(([computerId, list]) => list.prompts.map((p) => ({ ...p, sessionId: remoteRowId({ computerId, sessionId: p.sessionId }) })));
  return [...useHosts.getState().permissions.values(), ...remote];
}

/** The sidebar's waiting order now (Settings › Attention), for the lists that follow the sidebar's order. */
export function waitingOrderNow(now: number): WaitingOrder {
  const requests = waitingRequestsNow();
  return { sinceOf: (row) => waitingFor(row, requests, now)?.since ?? null, showWaiting: usePreferences.getState().prefs.attention.showWaiting };
}
