import { create } from 'zustand';
import type { TrayChoice } from '@seshboard/protocol/client';

/*
 * The job tray above a companion's message box (#424, board 17): open or folded, and on which state, by companion. Kept
 * while the app runs, never saved: a fresh start opens on Needs you again when something needs you (`trayView`).
 */
export interface CompanionTrayState {
  choices: Readonly<Record<string, TrayChoice>>;
  choose(companionId: string, choice: TrayChoice): void;
}

export const useCompanionTray = create<CompanionTrayState>()((set) => ({
  choices: {},
  choose: (companionId, choice) => set((s) => ({ choices: { ...s.choices, [companionId]: choice } })),
}));
