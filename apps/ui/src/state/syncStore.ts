import { create } from 'zustand';
import type { SyncApplied, SyncStatus } from '@seshboard/protocol/client';
import { useHosts } from './hostsStore.ts';
import { hostBusy, touchedSessions } from './syncView.ts';
import { toast } from './toastStore.ts';

/** New settings that reached a running session: from which devices, and what (the items' labels). */
export interface RestartNotice {
  devices: string[];
  labels: string[];
  at: number;
}

/** The dialogs Settings › Sync and backup opens. */
export type SyncDialog = 'setup' | 'what' | 'passphrase' | 'recovery' | 'turnOff' | 'unlock';

/** The parts of Settings › Sync and backup, in the list on the left. */
export type SyncTab = 'overview' | 'lines' | 'profiles' | 'projects' | 'devices' | 'activity';

interface SyncState {
  /** Sync's state from the engine; null until the first answer. */
  status: SyncStatus | null;
  error: string | null;
  /** Running sessions a sync's changes reached, until they restart or Later is chosen. */
  notices: ReadonlyMap<string, RestartNotice>;
  /** Sessions that restart once their turn ends (Restart chosen while they worked). */
  afterTurn: ReadonlySet<string>;
  dialog: SyncDialog | null;
  /** The part that shows, so a link elsewhere (a schedule's Match…) can open the right one. */
  tab: SyncTab;
  setStatus(status: SyncStatus): void;
  setError(error: string | null): void;
  applied(summary: SyncApplied, now?: number): void;
  dismiss(sessionId: string): void;
  setAfterTurn(sessionId: string, on: boolean): void;
  open(dialog: SyncDialog | null): void;
  setTab(tab: SyncTab): void;
}

export const useSync = create<SyncState>()((set) => ({
  status: null,
  error: null,
  notices: new Map(),
  afterTurn: new Set(),
  dialog: null,
  tab: 'overview',
  setStatus: (status) => set({ status, error: null }),
  setError: (error) => set({ error }),
  applied: (summary, now = Date.now()) =>
    set((s) => {
      const touched = touchedSessions(summary, useHosts.getState().hosts.values());
      if (touched.size === 0) return {};
      const notices = new Map(s.notices);
      for (const [sessionId, labels] of touched) {
        const before = notices.get(sessionId);
        notices.set(sessionId, { devices: [...new Set([...(before?.devices ?? []), ...summary.devices])], labels: [...new Set([...(before?.labels ?? []), ...labels])], at: now });
      }
      return { notices };
    }),
  dismiss: (sessionId) =>
    set((s) => {
      const notices = new Map(s.notices);
      notices.delete(sessionId);
      const afterTurn = new Set(s.afterTurn);
      afterTurn.delete(sessionId);
      return { notices, afterTurn };
    }),
  setAfterTurn: (sessionId, on) =>
    set((s) => {
      const afterTurn = new Set(s.afterTurn);
      if (on) afterTurn.add(sessionId);
      else afterTurn.delete(sessionId);
      return { afterTurn };
    }),
  open: (dialog) => set({ dialog }),
  setTab: (tab) => set({ tab }),
}));

type RestartClient = { call(method: 'session.restart', params: { sessionId: string }): Promise<unknown> };

/**
 * Restarts a session so it uses the new settings: at once when it is idle, after its turn when it works (its row and
 * banner say so). The conversation stays.
 */
export async function restartForSync(client: RestartClient | null, sessionId: string): Promise<void> {
  if (!client) return;
  const store = useSync.getState();
  if (hostBusy(useHosts.getState().hosts.get(sessionId))) {
    store.setAfterTurn(sessionId, true);
    return;
  }
  try {
    await client.call('session.restart', { sessionId });
    useSync.getState().dismiss(sessionId);
  } catch (error) {
    // It started a turn in between: it restarts after that one.
    if ((error as { code?: string }).code === 'SESSION_BUSY') useSync.getState().setAfterTurn(sessionId, true);
    else toast(`Couldn't restart the session: ${(error as Error).message}`);
  }
}

/** Restart idle sessions (Settings › Sync and backup): every session the new settings reached that isn't in a turn. */
export async function restartIdleForSync(client: RestartClient | null): Promise<number> {
  const hosts = useHosts.getState().hosts;
  const idle = [...useSync.getState().notices.keys()].filter((id) => !hostBusy(hosts.get(id)));
  for (const id of idle) await restartForSync(client, id);
  return idle.length;
}
