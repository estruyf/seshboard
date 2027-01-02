import { useSyncExternalStore } from 'react';
import { cardKey } from '@seshboard/protocol/remote-client';

/*
 * A tap on a notification about one of a companion's cards: its chat opens at that message. Kept apart from the views,
 * since the chat may be on screen already, or still has to open.
 */

export interface CardJump {
  /** Counts up, so a second tap on the same message goes there again. */
  id: number;
  sessionId: string;
  /** The message's key in the chat. */
  key: string;
}

let wanted: CardJump | null = null;
let count = 0;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

/** Asks the chat to go to a card. Anything that isn't a card's id is ignored: it comes from a notification or the address bar. */
export function goToCard(sessionId: unknown, card: unknown): void {
  if (typeof sessionId !== 'string' || typeof card !== 'string' || !/^[\w-]{1,100}$/.test(card)) return;
  wanted = { id: ++count, sessionId, key: cardKey(card) };
  changed();
}

/** It is there, or it isn't in this chat. */
export function cardJumpDone(id: number): void {
  if (wanted?.id !== id) return;
  wanted = null;
  changed();
}

export const cardJumpOf = (sessionId: string): CardJump | null => (wanted?.sessionId === sessionId ? wanted : null);

/** The card this chat was asked to go to. */
export const useCardJump = (sessionId: string): CardJump | null =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => cardJumpOf(sessionId),
  );
