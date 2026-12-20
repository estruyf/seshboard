import { create } from 'zustand';

/*
 * The canvas changes you undid from their card (`CanvasChangeCard`), by the id of the call that made them, so a card
 * still says Undone after a restart; and when you last had a companion's canvas in view, so its button in the header
 * can say it changed since. The conversation itself never changes.
 */

const KEY = 'seshboard.canvasChanges.undone';
/** How many to remember: the oldest go first. */
const MAX_UNDONE = 500;

function read(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

interface CanvasChanges {
  undone: ReadonlySet<string>;
  /** By session: when its companion's canvas was last in view here. Not kept: what came before this start is not news. */
  seen: ReadonlyMap<string, number>;
  setUndone(callId: string): void;
  setSeen(sessionId: string, at: number): void;
}

/** A change from before the app started is no news. */
export const CANVAS_NEWS_FROM = Date.now();

export const useCanvasChanges = create<CanvasChanges>()((set) => ({
  undone: new Set(read()),
  seen: new Map(),
  setUndone: (callId) =>
    set((s) => {
      if (s.undone.has(callId)) return s;
      const undone = new Set(s.undone).add(callId);
      try {
        localStorage.setItem(KEY, JSON.stringify([...undone].slice(-MAX_UNDONE)));
      } catch {
        // Full or unavailable: it holds for this window only.
      }
      return { undone };
    }),
  setSeen: (sessionId, at) => set((s) => ((s.seen.get(sessionId) ?? 0) >= at ? s : { seen: new Map(s.seen).set(sessionId, at) })),
}));
