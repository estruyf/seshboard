import { useEffect } from 'react';
import { create } from 'zustand';
import type { Simulator, SimulatorHelperState, SimulatorSetup } from '@seshboard/protocol/client';
import { engineConnection } from '../engine/connection.ts';
import { useEngineConnection } from '../engine/useEngine.ts';

/*
 * The iOS Simulators and Android emulators on this computer, as the engine reports them (docs/simulator.md). The engine
 * lists them by running `simctl` and `adb`, so nothing asks for the list until something shows it: the Simulator panel,
 * Settings › Simulator or the palette. After that the engine's events keep it current.
 */

interface SimulatorStore {
  simulators: Simulator[];
  /** What this computer has for simulators. Null until the list was asked for once. */
  setup: SimulatorSetup | null;
  /** The last list failed, in words. */
  error: string | null;
  /** The simulator each session's panel shows, by session id. */
  picked: ReadonlyMap<string, string>;
  /** Simulators this window asked to boot, until the engine answers: the click shows "Booting…" at once and a second one waits. */
  starting: ReadonlySet<string>;
  /** A simulator's screen changed after an input: its id, and a counter so the same one twice is two changes. */
  screen: { id: string; n: number } | null;
  setList(simulators: Simulator[], setup?: SimulatorSetup): void;
  setHelper(helper: SimulatorHelperState): void;
  setError(error: string | null): void;
  setStarting(id: string, on: boolean): void;
  pick(sessionId: string, simulatorId: string): void;
  screenChanged(id: string): void;
}

export const useSimulators = create<SimulatorStore>()((set) => ({
  simulators: [],
  setup: null,
  error: null,
  picked: new Map(),
  starting: new Set(),
  screen: null,
  setList: (simulators, setup) => set((s) => ({ simulators, setup: setup ?? s.setup, error: null })),
  setHelper: (helper) => set((s) => (s.setup ? { setup: { ...s.setup, helper } } : {})),
  setError: (error) => set({ error }),
  setStarting: (id, on) =>
    set((s) => {
      const starting = new Set(s.starting);
      if (on) starting.add(id);
      else starting.delete(id);
      return { starting };
    }),
  pick: (sessionId, simulatorId) => set((s) => ({ picked: new Map(s.picked).set(sessionId, simulatorId) })),
  screenChanged: (id) => set((s) => ({ screen: { id, n: (s.screen?.n ?? 0) + 1 } })),
}));

/** How long a list stays good for the places that only want it current "for now" (the palette). */
const FRESH_MS = 30_000;
let listing: Promise<void> | null = null;
let listedAt = 0;

/** Asks the engine for the list and SimDeck's state. One ask at a time: a second call shares the first. */
export function loadSimulators(): Promise<void> {
  if (listing) return listing;
  const connection = engineConnection.getSnapshot();
  if (connection.status !== 'connected') return Promise.resolve();
  listing = connection.client
    .call('simulator.list', {})
    .then(
      ({ simulators, setup }) => {
        listedAt = Date.now();
        useSimulators.getState().setList(simulators, setup);
      },
      (error: unknown) => useSimulators.getState().setError(error instanceof Error ? error.message : String(error)),
    )
    .finally(() => {
      listing = null;
    });
  return listing;
}

/**
 * Refreshes a list that was asked for before and has gone stale, for the palette: a person who never uses simulators
 * never runs `simctl` because the palette opened.
 */
export function refreshSimulatorsIfUsed(): void {
  if (useSimulators.getState().setup && Date.now() - listedAt > FRESH_MS) void loadSimulators();
}

/** Follows the engine's simulator events in this window, from the connection on. Cheap: it asks for nothing. */
export function useSimulatorSync(): void {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  useEffect(() => {
    if (!client) return;
    const offs = [
      client.on('simulator.changed', ({ simulators, screen }) => {
        const store = useSimulators.getState();
        store.setList(simulators);
        if (screen) store.screenChanged(screen);
      }),
      client.on('simulator.helper', ({ helper }) => useSimulators.getState().setHelper(helper)),
    ];
    return () => offs.forEach((off) => off());
  }, [client]);
}

/** Asks for the list when a view that shows it appears (and again after a reconnect). */
export function useSimulatorList(): void {
  const connection = useEngineConnection();
  const connected = connection.status === 'connected';
  useEffect(() => {
    if (connected) void loadSimulators();
  }, [connected]);
}
