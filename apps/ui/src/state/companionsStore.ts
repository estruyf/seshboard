import { useSidebarList } from './browserViewStore.ts';
import { useEffect } from 'react';
import { create } from 'zustand';
import { moveRailPin, pinToRail, railPinKeys, railPinned, reconcileRemotePins, remotePinKey, remotePinsFor, splitPinKeys, unpinFromRail, type NamedCompanion, type RemoteRailPin } from '@seshboard/protocol/client';
import { useEngineConnection } from '../engine/useEngine.ts';
import { engineConnection } from '../engine/connection.ts';
import { useComputers } from './computersStore.ts';
import { useCanvasPanels } from './canvasPanelStore.ts';
import { fillBox } from './fillBox.ts';
import { showInMain } from './popoutsStore.ts';
import { usePreferences } from './preferencesStore.ts';
import { pinComputers } from './remoteCompanions.ts';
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
  /** The companion whose Use as an app on your phone is open. */
  phoneApp: string | null;
  setPhoneApp(id: string | null): void;
  set(companions: NamedCompanion[]): void;
  edit(target: 'new' | string | null): void;
  setStarting(id: string, on: boolean): void;
  /** The last little moment asked of each companion's face (its own page plays it, at most one every few minutes). */
  moments: ReadonlyMap<string, { kind: 'stretch' | 'hop' | 'away'; at: number }>;
  moment(id: string, kind: 'stretch' | 'hop' | 'away'): void;
  /**
   * The companion a fourth pin asks room on the rail for (the dialog that picks which one goes): one of this
   * computer's by its id, or another computer's pin (`RemoteRailPin`).
   */
  makingRoom: string | RemoteRailPin | null;
  setMakingRoom(target: string | RemoteRailPin | null): void;
  /** Companions whose Activity lists all the sessions they started, done ones too (by default only the active ones). Not saved across restarts. */
  showingAll: ReadonlySet<string>;
  setShowingAll(id: string, on: boolean): void;
}

export const useCompanions = create<CompanionsState>()((set) => ({
  companions: [],
  loaded: false,
  editing: null,
  starting: new Set(),
  focus: null,
  moments: new Map(),
  makingRoom: null,
  setMakingRoom: (makingRoom) => set({ makingRoom }),
  showingAll: new Set(),
  setShowingAll: (id, on) =>
    set((s) => {
      const showingAll = new Set(s.showingAll);
      if (on) showingAll.add(id);
      else showingAll.delete(id);
      return { showingAll };
    }),
  moment: (id, kind) => set((s) => ({ moments: new Map(s.moments).set(id, { kind, at: Date.now() }) })),
  setFocus: (focus) => set({ focus }),
  phoneApp: null,
  setPhoneApp: (phoneApp) => set({ phoneApp }),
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
    const off = client.on('companions.changed', ({ companions }) => {
      // A deleted one's canvas ran beside its chat: nothing shows it any more, in any window.
      for (const gone of useCompanions.getState().companions) if (gone.sessionId && !companions.some((c) => c.id === gone.id)) useCanvasPanels.getState().closeAll(gone.sessionId);
      useCompanions.getState().set(companions);
    });
    void client.call('companions.list', {}).then(({ companions }) => useCompanions.getState().set(companions), () => {});
    return off;
  }, [client]);
}

/**
 * Keeps other computers' companions on the rail in step with their computers: a companion removed there, or a computer
 * no longer paired, comes off the rail; a new name or look follows. An offline computer's pins stay as they were.
 */
export function useRemoteRailPinsSync(): void {
  const status = useComputers((s) => s.status);
  const lists = useComputers((s) => s.lists);
  const pins = usePreferences((s) => s.prefs.navRailRemoteCompanions);
  useEffect(() => {
    if (!pins.length) return;
    const next = reconcileRemotePins(pins, status ? pinComputers(status.computers, lists) : undefined);
    if (next !== pins) usePreferences.getState().update({ navRailRemoteCompanions: [...next] });
  }, [status, lists, pins]);
}

/**
 * A companion's session id, started again when it has none (it was deleted); null when it can't start. A second call
 * while it starts waits for nothing and gives null.
 */
export async function ensureCompanionSession(id: string): Promise<string | null> {
  const state = useCompanions.getState();
  const companion = state.companions.find((c) => c.id === id);
  if (!companion || state.starting.has(id)) return null;
  // Listed, or running and not indexed yet (started a moment ago).
  const known = (sessionId: string) => useSessions.getState().sessions.has(sessionId) || useRows.getState().rows.some((r) => r.id === sessionId);
  if (companion.sessionId && known(companion.sessionId)) return companion.sessionId;
  const connection = engineConnection.getSnapshot();
  if (connection.status !== 'connected') return null;
  state.setStarting(id, true);
  try {
    const { sessionId } = await connection.client.call('companions.start', { id });
    return sessionId;
  } catch (error) {
    toast(`${companion.name} could not start: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  } finally {
    useCompanions.getState().setStarting(id, false);
  }
}

/**
 * Opens a companion: its session, started again when it has none (it was deleted). `focus` puts the cursor in its
 * message box (Message Nova, its sidebar row) once the box shows, unless a dialog or a permission card holds it.
 */
export async function openCompanion(id: string, focus = false): Promise<void> {
  const sessionId = await ensureCompanionSession(id);
  if (!sessionId) return;
  useSessions.getState().select(sessionId);
  useSidebarList.getState().setList('sessions');
  // In a window of its own, that window's box takes the cursor.
  if (focus) fillBox(sessionId, { text: '', items: [] }, true);
}

/** Edit…: Settings › Companions, on this companion. From its own window, in the main one. */
export function editCompanion(id: string): void {
  if (showInMain({ kind: 'settings', section: 'companions', companion: id })) return;
  useCompanions.getState().setFocus(id);
  useSessions.getState().openSettings('companions');
}

/** The ids pinned to the rail now, in order. */
export const railPins = (): string[] => railPinned(useCompanions.getState().companions).map((c) => c.id);

/** Other computers' companions pinned to the rail (a preference of this device). */
export const remoteRailPins = (): RemoteRailPin[] => usePreferences.getState().prefs.navRailRemoteCompanions;

/** Every pin on the rail, this computer's then the others' (`railPinKeys`): three at most, together. */
export const allRailPins = (): string[] => railPinKeys(railPins(), remoteRailPins());

/** Saves which companions are pinned to the rail, in order; says so when it fails. */
async function saveRailPins(ids: string[]): Promise<void> {
  const connection = engineConnection.getSnapshot();
  if (connection.status !== 'connected') return;
  try {
    await connection.client.call('companions.setRailPins', { ids });
  } catch (error) {
    toast(`Could not change the rail: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Applies a new list of every pin (`keys`): this computer's go to the engine, the others' to the preference, each only
 * when it changed. `added` is the remote companion just pinned.
 */
function applyRailPins(keys: string[], added?: RemoteRailPin): void {
  const local = splitPinKeys(keys).local;
  if (local.join('\n') !== railPins().join('\n')) void saveRailPins(local);
  const before = remoteRailPins();
  const remote = remotePinsFor(keys, before, added);
  if (remote.map(remotePinKey).join('\n') !== before.map(remotePinKey).join('\n')) usePreferences.getState().update({ navRailRemoteCompanions: remote });
}

/**
 * Pin to rail: at the end; with three pinned already (this computer's and others' together), the dialog asks which one
 * makes room (`replacing` then names it: an id, or a remote pin's key).
 */
export function pinCompanion(id: string, replacing?: string): void {
  const next = pinToRail(allRailPins(), id, replacing);
  if (!next) return useCompanions.getState().setMakingRoom(id);
  applyRailPins(next);
}

export function unpinCompanion(id: string): void {
  applyRailPins(unpinFromRail(allRailPins(), id));
}

/** Pins another computer's companion to the rail, as `pinCompanion` (the same limit and dialog). */
export function pinRemoteCompanion(pin: RemoteRailPin, replacing?: string): void {
  const next = pinToRail(allRailPins(), remotePinKey(pin), replacing);
  if (!next) return useCompanions.getState().setMakingRoom(pin);
  applyRailPins(next, pin);
}

/** Unpins another computer's companion (by `remotePinKey`); its place on the rail goes with it. */
export function unpinRemoteCompanion(key: string): void {
  applyRailPins(unpinFromRail(allRailPins(), key));
}

/** Moves a pinned companion to place `to` on the rail. */
export function moveRailCompanion(id: string, to: number): void {
  void saveRailPins(moveRailPin(railPins(), id, to));
}
