import { useEffect } from 'react';
import { create } from 'zustand';
import type { NamedCompanion } from '@seshboard/protocol/client';
import { useEngineConnection } from '../engine/useEngine.ts';
import { engineConnection } from '../engine/connection.ts';
import { useProjects } from './projectsStore.ts';
import { useRows } from './rowsStore.ts';
import { useSessions } from './sessionsStore.ts';
import { toast } from './toastStore.ts';

// Companions (#424): agents you name, with one long-lived session each. The engine keeps them; every window shows the
// same. The rules the views share are in `companions.ts`.

interface CompanionsState {
  companions: NamedCompanion[];
  /** The engine's list has arrived once (before, an empty list says nothing). */
  loaded: boolean;
  /** New companion (`'new'`) or Edit of one (its id), while that dialog is open. */
  editing: 'new' | string | null;
  /** Companions whose session is starting now (its row shows it, a second click waits). */
  starting: ReadonlySet<string>;
  /** The companion Settings › Companions scrolls to once (Edit… on a row). */
  focus: string | null;
  setFocus(id: string | null): void;
  set(companions: NamedCompanion[]): void;
  edit(target: 'new' | string | null): void;
  setStarting(id: string, on: boolean): void;
  /** The last little moment asked of each companion's face (its own page plays it, at most one every few minutes). */
  moments: ReadonlyMap<string, { kind: 'stretch' | 'hop' | 'away'; at: number }>;
  moment(id: string, kind: 'stretch' | 'hop' | 'away'): void;
}

export const useCompanions = create<CompanionsState>()((set) => ({
  companions: [],
  loaded: false,
  editing: null,
  starting: new Set(),
  focus: null,
  moments: new Map(),
  moment: (id, kind) => set((s) => ({ moments: new Map(s.moments).set(id, { kind, at: Date.now() }) })),
  setFocus: (focus) => set({ focus }),
  set: (companions) => {
    set({ companions, loaded: true });
    // Their folders name themselves after them wherever a session's project shows (`companionEntries`).
    useProjects.getState().setCompanionFolders(companions.map((c) => ({ folder: c.folder, name: c.name })));
  },
  edit: (editing) => set({ editing }),
  setStarting: (id, on) =>
    set((s) => {
      const starting = new Set(s.starting);
      if (on) starting.add(id);
      else starting.delete(id);
      return { starting };
    }),
}));

/** Loads the companions once per connection and follows changes from every window. */
export function useCompanionsSync(): void {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  useEffect(() => {
    if (!client) return;
    const off = client.on('companions.changed', ({ companions }) => useCompanions.getState().set(companions));
    void client.call('companions.list', {}).then(({ companions }) => useCompanions.getState().set(companions), () => {});
    return off;
  }, [client]);
}

/**
 * Opens a companion: its session, started again when it has none (it was deleted). `focus` puts the cursor in its
 * message box (Message Nova).
 */
export async function openCompanion(id: string, focus = false): Promise<void> {
  const state = useCompanions.getState();
  const companion = state.companions.find((c) => c.id === id);
  if (!companion || state.starting.has(id)) return;
  const select = (sessionId: string) => {
    useSessions.getState().select(sessionId);
    if (focus) requestAnimationFrame(() => document.querySelector<HTMLElement>('textarea[data-composer]')?.focus());
  };
  // Listed, or running and not indexed yet (started a moment ago).
  const known = (sessionId: string) => useSessions.getState().sessions.has(sessionId) || useRows.getState().rows.some((r) => r.id === sessionId);
  if (companion.sessionId && known(companion.sessionId)) return select(companion.sessionId);
  const connection = engineConnection.getSnapshot();
  if (connection.status !== 'connected') return;
  const client = connection.client;
  state.setStarting(id, true);
  try {
    const { sessionId } = await client.call('companions.start', { id });
    select(sessionId);
  } catch (error) {
    toast(`${companion.name} could not start: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    useCompanions.getState().setStarting(id, false);
  }
}

/** Edit…: Settings › Companions, on this companion. */
export function editCompanion(id: string): void {
  useCompanions.getState().setFocus(id);
  useSessions.getState().openSettings('companions');
}
