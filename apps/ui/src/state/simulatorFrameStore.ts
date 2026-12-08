import { useEffect } from 'react';
import { create } from 'zustand';
import type { Simulator, SimulatorChrome } from '@seshboard/protocol/client';
import { engineConnection } from '../engine/connection.ts';
import { useEngineConnection } from '../engine/useEngine.ts';
import { turnsAfter, type RotateDirection } from '../components/simulator/deviceFrame.ts';
import { useSimulators } from './simulatorStore.ts';

/*
 * The device frame of the Simulator panel (docs/simulator.md): each simulator's bezel, which the engine reads from
 * SimDeck once (a device's bezel never changes), and the quarter turns the panel gave each iOS simulator, which the
 * panel shows it turned by (SimDeck's iOS video stays upright and reports no turn; see deviceFrame.ts).
 */

interface FrameStore {
  /** The bezel of each iOS simulator that has one, by id. A simulator without one (Android, no SimDeck yet) is not in it. */
  chromes: ReadonlyMap<string, SimulatorChrome>;
  /**
   * Clockwise quarter turns of each iOS simulator from the rotations done in the panel, by id. Gone with the window.
   * shortcut: a simulator turned before (another window, Simulator.app) shows upright, as on SimDeck's page; read the
   * turn from SimDeck if it ever reports one.
   */
  turns: ReadonlyMap<string, number>;
  setChrome(id: string, chrome: SimulatorChrome): void;
  rotated(id: string, direction: RotateDirection): void;
}

export const useSimulatorFrame = create<FrameStore>()((set) => ({
  chromes: new Map(),
  turns: new Map(),
  setChrome: (id, chrome) => set((s) => ({ chromes: new Map(s.chromes).set(id, chrome) })),
  rotated: (id, direction) => set((s) => ({ turns: new Map(s.turns).set(id, turnsAfter(s.turns.get(id), direction)) })),
}));

/** Asks that are on their way, so two panels showing one simulator ask once. */
const asking = new Set<string>();

/**
 * The bezel of an iOS simulator, null while it loads, when it has none or when it failed (the panel then draws no
 * frame). Asked once per simulator. A null answer is not kept: SimDeck may still be downloading, so the ask is made
 * again when it is running.
 */
export function useSimulatorChrome(simulator: Pick<Simulator, 'id' | 'platform'>, enabled: boolean): SimulatorChrome | null {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const helper = useSimulators((s) => s.setup?.helper.status);
  const chrome = useSimulatorFrame((s) => s.chromes.get(simulator.id)) ?? null;
  const { id, platform } = simulator;
  useEffect(() => {
    if (!enabled || !client || platform !== 'ios' || chrome || helper !== 'running' || asking.has(id)) return;
    asking.add(id);
    client
      .call('simulator.chrome', { id })
      .then((answer) => answer.chrome && useSimulatorFrame.getState().setChrome(id, answer.chrome))
      .catch(() => {})
      .finally(() => asking.delete(id));
  }, [client, id, platform, enabled, chrome, helper]);
  return enabled ? chrome : null;
}

/** The quarter turns the panel shows a simulator turned by: an iOS one's count, never Android's (its video turns). */
export function useViewTurns(simulator: Pick<Simulator, 'id' | 'platform'>): number {
  const turns = useSimulatorFrame((s) => s.turns.get(simulator.id)) ?? 0;
  return simulator.platform === 'ios' ? turns : 0;
}

/** Turns a simulator a quarter. A failure (SimDeck is not running) is the caller's to report. */
export async function rotateSimulatorBy(id: string, direction: RotateDirection): Promise<void> {
  const connection = engineConnection.getSnapshot();
  if (connection.status !== 'connected') return;
  await connection.client.call('simulator.rotate', { id, direction });
  useSimulatorFrame.getState().rotated(id, direction);
  // The picture changed shape: a new one soon.
  useSimulators.getState().screenChanged(id);
}
