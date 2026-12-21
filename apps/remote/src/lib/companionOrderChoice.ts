import { useSyncExternalStore } from 'react';
import { arrangeCompanionOrder, withNewCompanions, withoutComputer, type CompanionOrder } from '@seshboard/protocol/remote-client';
import { parseOrder } from './companionOrder.ts';

/** Your own order of the companions, in localStorage on this device only (not synced, not secret). */
const KEY = 'seshboard-remote:companion-order';

function read(): CompanionOrder | null {
  try {
    return parseOrder(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

/** Undefined until it is read the first time. */
let order: CompanionOrder | null | undefined;
const listeners = new Set<() => void>();

const companionOrder = (): CompanionOrder | null => (order === undefined ? (order = read()) : order);

function save(next: CompanionOrder | null): void {
  if (next === companionOrder()) return;
  order = next;
  try {
    if (next) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {
    // Private browsing without storage: the order lasts until the app closes.
  }
  for (const listener of listeners) listener();
}

/** You arranged the listed companions like this. */
export const arrangeCompanions = (keys: readonly string[]): void => save(arrangeCompanionOrder(companionOrder(), keys));

/** Back to the default: what needs you first. */
export const resetCompanionOrder = (): void => save(null);

/** With an order of your own, a companion seen for the first time gets its place at the end, and keeps it. */
export function placeNewCompanions(keys: readonly string[]): void {
  const current = companionOrder();
  if (current) save(withNewCompanions(current, keys));
}

/** A computer you forgot takes its companions' places with it. */
export const forgetCompanionOrder = (computer: string): void => save(withoutComputer(companionOrder(), computer));

/** Another tab changed it. */
function onStorage(event: StorageEvent): void {
  if (event.key !== KEY && event.key !== null) return;
  order = read();
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  if (!listeners.size) window.addEventListener('storage', onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener('storage', onStorage);
  };
}

export const useCompanionOrder = () => useSyncExternalStore(subscribe, companionOrder);
