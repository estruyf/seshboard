import { create } from 'zustand';

/**
 * Which tab's History dialog is open (the page menu's History…, ⌘Y): the dialog opens pages in that tab, and in a
 * session's browser starts on that session's visits. One at a time per window.
 */
export const useBrowserHistoryDialog = create<{ tabId: string | null; show(tabId: string): void; close(): void }>()((set) => ({
  tabId: null,
  show: (tabId) => set({ tabId }),
  close: () => set({ tabId: null }),
}));
