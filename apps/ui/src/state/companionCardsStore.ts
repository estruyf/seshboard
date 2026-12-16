import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import type { CompanionCard } from '@seshboard/protocol/client';
import { useEngineConnection } from '../engine/useEngine.ts';

/*
 * A companion's cards in its chat (#424, board 22): the brief, events, what it did on its own, drafts, proposed duties
 * and changes. Kept apart from its transcript by the engine; loaded while its chat or Settings is open.
 */

interface CardsState {
  cards: Map<string, CompanionCard[]>;
  set(companionId: string, cards: CompanionCard[]): void;
}

export const useCompanionCardsStore = create<CardsState>()((set) => ({
  cards: new Map(),
  set: (companionId, cards) => set((s) => ({ cards: new Map(s.cards).set(companionId, cards) })),
}));

const NONE: readonly CompanionCard[] = [];

/** Loads a companion's cards while `on`, and follows the engine's changes to them. Newest first. */
export function useCompanionCards(companionId: string | null, on = true): readonly CompanionCard[] {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  useEffect(() => {
    if (!client || !on || !companionId) return;
    void client.call('companions.cards', { id: companionId }).then(({ cards }) => useCompanionCardsStore.getState().set(companionId, cards), () => {});
    return client.on('companions.cards', (event) => {
      if (event.id === companionId) useCompanionCardsStore.getState().set(companionId, event.cards);
    });
  }, [client, companionId, on]);
  const cards = useCompanionCardsStore((s) => (companionId ? (s.cards.get(companionId) ?? NONE) : NONE));
  return useMemo(() => (on ? cards : NONE), [on, cards]);
}
