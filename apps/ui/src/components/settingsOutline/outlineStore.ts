import { create } from 'zustand';

/** A section in the outline: the heading it scrolls to, and its name. */
export interface OutlineItem {
  id: string;
  label: string;
}

/**
 * What the Settings page on screen shares with the list on the left, which may sit in another tree (the side panel):
 * its sections, the one being read, and how to scroll to one.
 */
interface OutlineState {
  /** The page the sections are of: the list shows them under that page's row only. */
  page: string | null;
  items: OutlineItem[];
  active: string | null;
  scrollTo: ((id: string) => void) | null;
  set(patch: Partial<Pick<OutlineState, 'page' | 'items' | 'active' | 'scrollTo'>>): void;
}

export const useSettingsOutline = create<OutlineState>((set) => ({
  page: null,
  items: [],
  active: null,
  scrollTo: null,
  set: (patch) => set(patch),
}));
