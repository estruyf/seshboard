import { create } from 'zustand';
import { agentsToggleStep } from './agentsPanel.ts';
import { frontTab, useRightPanel } from './rightPanelStore.ts';

/** The sessions whose Access panel is open (it may sit behind another tab), per session like Note. */
export const useAccessPanel = create<{ open: ReadonlySet<string>; set(sessionId: string, open: boolean): void }>()((set) => ({
  open: new Set(),
  set: (sessionId, open) =>
    set((s) => {
      const next = new Set(s.open);
      if (open) next.add(sessionId);
      else next.delete(sessionId);
      return { open: next };
    }),
}));

export const isAccessOpen = (sessionId: string) => useAccessPanel.getState().open.has(sessionId);

export const closeAccess = (sessionId: string) => useAccessPanel.getState().set(sessionId, false);

/** The rail's Access button and the palette: open, bring to the front, or close. `othersOpen`: another right panel is open too. */
export function toggleAccessPanel(sessionId: string, othersOpen: boolean): void {
  if (agentsToggleStep(isAccessOpen(sessionId), frontTab(sessionId) === 'access', othersOpen) === 'close') return closeAccess(sessionId);
  useAccessPanel.getState().set(sessionId, true);
  useRightPanel.getState().setTab(sessionId, 'access');
}
