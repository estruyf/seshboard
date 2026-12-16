import { useSyncExternalStore } from 'react';
import { cleanCatchUpFirst } from './catchUp.ts';

/** Settings › Projects and sessions › Show catch-up first, in localStorage on this device only (not synced, not secret). */
const KEY = 'switchboard-remote:catch-up-first';

const read = (): string | null => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
};

let first: boolean | null = null;
const listeners = new Set<() => void>();

export const catchUpFirst = (): boolean => (first ??= cleanCatchUpFirst(read()));

export function chooseCatchUpFirst(next: boolean): void {
  first = next;
  try {
    if (next) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, 'off');
  } catch {
    // Private browsing without storage: the choice lasts until the app closes.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useCatchUpFirst = () => useSyncExternalStore(subscribe, catchUpFirst);
