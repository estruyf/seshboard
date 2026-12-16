import { useMemo } from 'react';
import type { AttentionState } from '@seshboard/protocol/client';
import { nextWaiting, waitingFor, type RowWait } from '../../state/attention.ts';
import { waitingRequestsNow } from '../../state/waitRequests.ts';
import { useComputers } from '../../state/computersStore.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useRows } from '../../state/rowsStore.ts';
import type { SessionRowData } from '../../state/sessionsStore.ts';
import { inScope } from '../../state/sidebarRows.ts';
import { useMinute } from '../focus/useMinute.ts';

/** The prompts sessions wait on, this computer's and other computers', kept up to date. */
function useWaitRequests() {
  const permissions = useHosts((s) => s.permissions);
  const lists = useComputers((s) => s.lists);
  // `waitingRequestsNow` reads the same two stores: they are what makes it change.
  return useMemo(() => waitingRequestsNow(), [permissions, lists]);
}

/** A session's attention (Settings › Attention): why it waits and how long, ticking once a minute. Null when it doesn't. */
export function useSessionWait(sessionId: string | null): RowWait | null {
  const row = useRows((s) => (sessionId ? s.byId.get(sessionId) : undefined));
  const requests = useWaitRequests();
  const now = useMinute(!!row);
  return useMemo(() => (row ? waitingFor(row, requests, now) : null), [row, requests, now]);
}

/** Whether the waiting time shows (Settings › Attention). */
export const useShowWaiting = () => usePreferences((s) => s.prefs.attention.showWaiting);

/** Whether a state shows in its colour (Settings › Attention). Off: the session looks as it did before the colours. */
export const useStateColour = (state: AttentionState | null) => usePreferences((s) => (state ? s.prefs.attention.byState[state].colour : false));

/** The waiting session that waited longest, other than `currentId`: what "Next:" names. */
export function useNextWaiting(currentId: string | null, rows?: readonly SessionRowData[]): { row: SessionRowData; wait: RowWait } | null {
  const all = useRows((s) => s.rows);
  const scope = usePreferences((s) => s.prefs.sessionScope);
  const requests = useWaitRequests();
  const now = useMinute(true);
  return useMemo(() => nextWaiting(rows ?? all.filter((row) => inScope(row, scope)), requests, currentId, now), [rows, all, scope, requests, currentId, now]);
}
