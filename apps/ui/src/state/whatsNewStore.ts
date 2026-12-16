import { create } from 'zustand';
import type { WhatsNewView } from '../components/whatsNew/whatsNew.ts';

/** The What's new dialog: what it shows while it is open (`WhatsNewHost`). */
export const useWhatsNew = create<{ view: WhatsNewView | null; open(view: WhatsNewView): void; close(): void }>()((set) => ({
  view: null,
  open: (view) => set({ view }),
  close: () => set({ view: null }),
}));
