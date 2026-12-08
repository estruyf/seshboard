import { create } from 'zustand';
import { agentsToggleStep } from './agentsPanel.ts';
import { frontTab, useRightPanel } from './rightPanelStore.ts';

/** The sessions whose Simulator panel is open (it may sit behind another tab), per session like Note, Agents and Commands. */
export const useSimulatorPanel = create<{ open: ReadonlySet<string>; set(sessionId: string, open: boolean): void }>()((set) => ({
  open: new Set(),
  set: (sessionId, open) =>
    set((s) => {
      if (s.open.has(sessionId) === open) return s;
      const next = new Set(s.open);
      if (open) next.add(sessionId);
      else next.delete(sessionId);
      return { open: next };
    }),
}));

export const isSimulatorOpen = (sessionId: string) => useSimulatorPanel.getState().open.has(sessionId);

/** Opens the panel in front of the other tabs. */
export function openSimulator(sessionId: string): void {
  useSimulatorPanel.getState().set(sessionId, true);
  useRightPanel.getState().setTab(sessionId, 'simulator');
}

export const closeSimulator = (sessionId: string) => useSimulatorPanel.getState().set(sessionId, false);

/** The rail's Simulator button: open, bring to the front, or close. `othersOpen`: another right panel is open too. */
export function toggleSimulatorPanel(sessionId: string, othersOpen: boolean): void {
  const step = agentsToggleStep(isSimulatorOpen(sessionId), frontTab(sessionId) === 'simulator', othersOpen);
  if (step === 'close') closeSimulator(sessionId);
  else openSimulator(sessionId);
}
