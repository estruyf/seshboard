import { useSyncExternalStore } from 'react';

// What was opened survives scrolling out of the virtualised list and back.
const openKeys = new Set<string>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Opens or closes several at once: Show work and Hide work on a turn. */
export function setOpenKeys(keys: readonly string[], open: boolean): void {
  for (const key of keys) {
    if (open) openKeys.add(key);
    else openKeys.delete(key);
  }
  for (const listener of listeners) listener();
}

/** Open or closed by key, for this window's life: rows outside the viewport aren't mounted, so their state can't be theirs. */
export function useOpenKey(key: string): [boolean, () => void] {
  const open = useSyncExternalStore(subscribe, () => openKeys.has(key), () => false);
  return [open, () => setOpenKeys([key], !open)];
}

/** Whether any of these is open. */
export const useAnyOpen = (keys: readonly string[]): boolean => useSyncExternalStore(subscribe, () => keys.some((key) => openKeys.has(key)), () => false);
