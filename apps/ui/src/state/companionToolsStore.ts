import { create } from 'zustand';
import type { CompanionTool } from './companionTools.ts';

/*
 * The folder Terminal and Files last opened in, in each companion's chat (`companionTools.ts`): kept with the UI's own
 * choices (localStorage), so the next time the tool opens there without asking.
 */

const STORAGE_KEY = 'seshboard.companionToolPlaces';

type Picks = Record<string, Partial<Record<CompanionTool, string>>>;

function read(): Picks {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Picks) : {};
  } catch {
    return {};
  }
}

interface CompanionToolsState {
  /** Per companion (its id), the folder each tool last opened in. */
  picks: Picks;
  pick(companionId: string, tool: CompanionTool, root: string): void;
}

export const useCompanionTools = create<CompanionToolsState>()((set) => ({
  picks: read(),
  pick: (companionId, tool, root) =>
    set((s) => {
      const picks = { ...s.picks, [companionId]: { ...s.picks[companionId], [tool]: root } };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(picks));
      } catch {
        // Not kept past this window: it asks again next time.
      }
      return { picks };
    }),
}));

/** Follows what another window picked, so this one never writes over it with its older copy. */
export function followToolPicks(): () => void {
  const onStorage = (event: StorageEvent) => event.key === STORAGE_KEY && useCompanionTools.setState({ picks: read() });
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}
