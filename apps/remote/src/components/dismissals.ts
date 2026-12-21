import { useSyncExternalStore } from 'react';
import { toast } from './Toasts.tsx';

/*
 * Resolving something under Waiting on you without answering it, as on the computer: it leaves the list at once and goes
 * out when the toast's Undo is gone, also after you left the chat.
 */

/** As long as a toast with a button stays. */
const UNDO_MS = 6_000;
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
  const timer = setTimeout(() => {
    void send().then(
      () => setTimeout(() => set(key, false), SETTLE_MS),
      (error: Error) => {
        set(key, false);
        toast(`Could not resolve “${title}”`, { detail: error.message, tone: 'error' });
      },
    );
  }, UNDO_MS);
  toast(`Resolved without an answer: ${title}`, {
    action: {
      label: 'Undo',
      run: () => {
        clearTimeout(timer);
        set(key, false);
      },
    },
  });
}
