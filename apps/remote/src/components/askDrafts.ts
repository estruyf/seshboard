import { useState, useSyncExternalStore } from 'react';

/*
 * What you picked and typed on a card before you sent it, by what it asks. A card of a companion's thread is in its
 * thread and in its chat: both show the same, and it is there again when you come back. For as long as the app is open.
 */

const MAX = 100;
let drafts: ReadonlyMap<string, Readonly<Record<string, unknown>>> = new Map();
const listeners = new Set<() => void>();
const put = (next: typeof drafts) => {
  drafts = next;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener));

export const setAskDraft = (id: string, name: string, value: unknown): void => put(new Map([...drafts].filter(([key]) => key !== id).slice(1 - MAX).concat([[id, { ...drafts.get(id), [name]: value }]])));

/** Forgets a card's draft: its answer went out. */
export const dropAskDraft = (id: string): void => void (drafts.has(id) && put(new Map([...drafts].filter(([key]) => key !== id))));

/** Words an answer carries: not to be kept when its card goes, unless the answer wasn't taken. */
const held = new Set<string>();
export function holdAskWords(id: string): { back(): void } {
  held.add(id);
  return { back: () => void held.delete(id) };
}

/** The words typed on a card, taken with its draft: for one that went without them. */
export function takeAskWords(id: string): string {
  const words = drafts.get(id)?.feedback;
  dropAskDraft(id);
  return typeof words === 'string' && !held.delete(id) ? words.trim() : '';
}

export function useAskDraft<T>(id: string, name: string, initial: () => T): [T, (next: T | ((now: T) => T)) => void] {
  const [first] = useState(initial);
  const read = () => (drafts.get(id)?.[name] ?? first) as T;
  const value = useSyncExternalStore(subscribe, read);
  return [value, (next) => setAskDraft(id, name, typeof next === 'function' ? (next as (now: T) => T)(read()) : next)];
}
