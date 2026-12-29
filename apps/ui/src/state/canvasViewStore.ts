import { create } from 'zustand';
import { useSessions } from './sessionsStore.ts';
import { clampChatWidth } from '../components/canvas/canvasView.ts';

const CHAT_WIDTH_KEY = 'ui.canvasChatWidth';
/** The pane's width as this window last had it: a convenience, so storage that throws just gives the default. */
const readChatWidth = (): number => {
  // The store is created on import, and unit tests that import it (navHistoryStore's) run with no window.
  const windowWidth = typeof window === 'undefined' ? Infinity : window.innerWidth;
  try {
    return clampChatWidth(Number(localStorage.getItem(CHAT_WIDTH_KEY)), windowWidth);
  } catch {
    return clampChatWidth(NaN, windowWidth);
  }
};

/**
 * One of your canvases across the main area (docs/canvases.md, #384), opened from the activity bar: which canvas, the
 * project picked for each canvas that works on several or any (in memory: the first one is picked again after a
 * restart), the folder the one on screen runs for, and the view's pages kept alive while you work elsewhere.
 */
interface CanvasView {
  id: string | null;
  projects: Map<string, string>;
  /** The project the canvas on screen works on (null: none), or undefined while it is not known. */
  folder: string | null | undefined;
  /** The view's pages (`viewPageKey`) kept alive. */
  pages: ReadonlySet<string>;
  /** The canvases whose message box beside them is hidden. */
  paneHidden: ReadonlySet<string>;
  /** The session the pane shows per canvas and project (`canvasSessionKey`): a session's id, or `new`. */
  chat: ReadonlyMap<string, string>;
  /** The project the pane starts sessions in, where it is not the canvas's (one with no project, or a compose for another). */
  paneProjects: ReadonlyMap<string, string>;
  /** The message box's width beside every canvas, dragged by its edge. */
  chatWidth: number;
  /** A width while dragging; `keep` stores it, at the end of a drag or after a key. */
  setChatWidth(width: number, keep?: boolean): void;
  setPaneProject(id: string, project: string): void;
  setPaneHidden(id: string, hidden: boolean): void;
  setChat(key: string, session: string): void;
  /** A session went on under another id (/clear): a pane that shows it goes along. */
  moveSession(from: string, to: string): void;
  setProject(id: string, project: string): void;
  /** The view shows a canvas for a project (`folder`), with its page under `page`. */
  showing(folder: string | null | undefined, page: string | null): void;
  /** A view's page went (its canvas stopped or is gone). */
  dropPage(page: string): void;
}

export const useCanvasView = create<CanvasView>()((set) => ({
  id: null,
  projects: new Map(),
  folder: undefined,
  pages: new Set(),
  paneHidden: new Set(),
  chat: new Map(),
  paneProjects: new Map(),
  chatWidth: readChatWidth(),
  setChatWidth: (width, keep = false) => {
    const next = clampChatWidth(width, window.innerWidth);
    if (keep) {
      try {
        localStorage.setItem(CHAT_WIDTH_KEY, String(next));
      } catch {
        // Not kept: the next window starts at the default.
      }
    }
    set({ chatWidth: next });
  },
  setPaneProject: (id, project) => set((s) => ({ paneProjects: new Map(s.paneProjects).set(id, project) })),
  setPaneHidden: (id, hidden) =>
    set((s) => {
      const next = new Set(s.paneHidden);
      if (hidden) next.add(id);
      else next.delete(id);
      return { paneHidden: next };
    }),
  setChat: (key, session) => set((s) => ({ chat: new Map(s.chat).set(key, session) })),
  moveSession: (from, to) => set((s) => ([...s.chat.values()].includes(from) ? { chat: new Map([...s.chat].map(([key, id]) => [key, id === from ? to : id])) } : s)),
  setProject: (id, project) => set((s) => ({ projects: new Map(s.projects).set(id, project) })),
  showing: (folder, page) => set((s) => (s.folder === folder && (!page || s.pages.has(page)) ? s : { folder, pages: page ? new Set([...s.pages, page]) : s.pages })),
  dropPage: (page) =>
    set((s) => {
      if (!s.pages.has(page)) return s;
      const pages = new Set(s.pages);
      pages.delete(page);
      return { pages };
    }),
}));

/** Shows one of your canvases across the main area. */
export function openCanvasView(id: string): void {
  useCanvasView.setState({ id });
  useSessions.getState().setView('canvas');
}
