import { create } from 'zustand';
import { popoutSession } from '../../state/popoutsStore.ts';
import { CHANGES_DEFAULT_WIDTH, clampChangesWidth } from './changesWidth.ts';

const WIDTH_KEY = 'ui.changesWidth';

/** The panel's width (remembered in this browser profile) and whether it fills the session view. */
interface ChangesLayout {
  width: number;
  /** The panel takes the whole session view (the conversation is hidden until it goes back). */
  expanded: boolean;
  setWidth(width: number): void;
  toggleExpanded(expanded?: boolean): void;
}

const readWidth = () => {
  try {
    const stored = Number(localStorage.getItem(WIDTH_KEY));
    return stored > 0 ? stored : CHANGES_DEFAULT_WIDTH;
  } catch {
    return CHANGES_DEFAULT_WIDTH;
  }
};

export const useChangesLayout = create<ChangesLayout>()((set) => ({
  width: readWidth(),
  expanded: false,
  setWidth: (width) => {
    const next = clampChangesWidth(width, window.innerWidth);
    // Remembered by the main window only: a pop-out is narrower, and its clamped width would shrink the next launch's.
    if (!popoutSession) {
      try {
        localStorage.setItem(WIDTH_KEY, String(next));
      } catch {
        // Remembering the width is a convenience.
      }
    }
    set({ width: next });
  },
  toggleExpanded: (expanded) => set((s) => ({ expanded: expanded ?? !s.expanded })),
}));
