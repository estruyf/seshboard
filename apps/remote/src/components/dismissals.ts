import { useSyncExternalStore } from 'react';
import { toast } from './Toasts.tsx';

/*
 * Resolving something under Waiting on you without answering it, as on the computer: it leaves the list at once and goes
 * out when the toast's Undo is gone, also after you left the chat.
 */

/** The computer's list follows the answer a moment later: until then the item stays away. */
const SETTLE_MS = 2_000;

let pending: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
const set = (key: string, on: boolean) => {
  const next = new Set(pending);
  if (on) next.add(key);
  else next.delete(key);
  pending = next;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener));

/** Resolved and not in the computer's list yet, by the item's key. */
export const useDismissed = (): ReadonlySet<string> => useSyncExternalStore(subscribe, () => pending);

/** Resolves an item once Undo is gone. `send` tells whoever asked; it failing brings the item back. */
export function dismissLater(key: string, title: string, send: () => Promise<unknown>): void {
  if (pending.has(key)) return;
  set(key, true);
  toast(`Resolved without an answer: ${title}`, {
    action: { label: 'Undo', run: () => set(key, false) },
    // Not a time of its own: an open menu holds the toast, and Undo has to work for as long as it is there.
    onGone: () =>
      void send().then(
        () => setTimeout(() => set(key, false), SETTLE_MS),
        (error: Error) => {
          set(key, false);
          toast(`Could not resolve “${title}”`, { detail: error.message, tone: 'error' });
        },
      ),
  });
}
