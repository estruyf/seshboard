import { useEffect, useMemo } from 'react';
import { arrangeCompanionOrder, inCompanionOrder, moveCompanion, withNewCompanions, withPairedComputers, type CompanionOrder, type NamedCompanion } from '@seshboard/protocol/client';
import { useCompanions } from './companionsStore.ts';
import { useComputers } from './computersStore.ts';
import { usePreferences } from './preferencesStore.ts';
import { remoteCompanionEntries } from './remoteCompanions.ts';

/*
 * Your own order of the companions on this computer (`companionOrder`, a preference, so every window follows it). It is
 * the sidebar's, and every list of all companions follows it: Settings › Companions, the palette, the `@` list and a
 * canvas's settings. The rail's pins have their own order, and Quick start lists what needs you first.
 */

const orderOf = (saved: readonly string[]): CompanionOrder | null => (saved.length ? saved : null);

/** Your own order, or null while the default stands. */
export function useCompanionOrder(): CompanionOrder | null {
  return orderOf(usePreferences((s) => s.prefs.companionOrder));
}

/** The same, read once (a list built on a key press). */
export const companionOrderNow = (): CompanionOrder | null => orderOf(usePreferences.getState().prefs.companionOrder);

/** This computer's companions in your order. */
export function useOrderedCompanions(): NamedCompanion[] {
  const companions = useCompanions((s) => s.companions);
  const order = useCompanionOrder();
  return useMemo(() => inCompanionOrder(companions, order, (c) => c.id), [companions, order]);
}

/** Puts a companion at `to` among the ones the sidebar lists (`shown`, in their order). */
export function moveCompanionTo(shown: readonly string[], key: string, to: number): void {
  usePreferences.getState().update({ companionOrder: [...arrangeCompanionOrder(companionOrderNow(), moveCompanion(shown, key, to))] });
}

/** Back to the default: this computer's companions, then each other computer's. */
export const resetCompanionOrder = (): void => usePreferences.getState().update({ companionOrder: [] });

/**
 * With an order of your own, a companion seen for the first time gets its place at the end and keeps it, and a computer
 * that isn't paired any more takes its companions' places with it. An offline or hidden one's stay.
 */
export function useCompanionOrderSync(): void {
  const saved = usePreferences((s) => s.prefs.companionOrder);
  const companions = useCompanions((s) => s.companions);
  const status = useComputers((s) => s.status);
  const lists = useComputers((s) => s.lists);
  useEffect(() => {
    if (!saved.length) return;
    const paired = status ? withPairedComputers(saved, status.computers.map((c) => c.id)) : saved;
    const next = withNewCompanions(paired, [...companions.map((c) => c.id), ...remoteCompanionEntries(status?.computers ?? [], lists).map((e) => e.key)]);
    if (next !== saved) usePreferences.getState().update({ companionOrder: [...next] });
  }, [saved, companions, status, lists]);
}
