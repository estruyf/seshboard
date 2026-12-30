import { useSyncExternalStore } from 'react';

/** Chrome's own "install this page", which it offers once and only a tap may open. Safari and Firefox have none. */
interface InstallEvent extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let offered: InstallEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener));

/** From the page's first moment: the event can come before anything is drawn. */
export function listenForInstall(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    offered = event as InstallEvent;
    tell();
  });
  window.addEventListener('appinstalled', () => {
    offered = null;
    installed = true;
    tell();
  });
}

export const useInstall = () => ({
  /** Opens Chrome's question; null where the browser's menu is the way. */
  prompt: useSyncExternalStore(subscribe, () => offered) && (async () => {
    const event = offered;
    offered = null;
    await event?.prompt();
    tell();
  }),
  installed: useSyncExternalStore(subscribe, () => installed),
});
