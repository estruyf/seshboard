import { create } from 'zustand';
import { toggleCanvas } from '../components/canvas/canvasPanel.ts';

/**
 * Which of the project's canvases each session has open in its side panel (docs/canvases.md), and each session's folder,
 * which is where its canvases run. Not kept across restarts.
 */
interface CanvasPanels {
  open: Map<string, string[]>;
  /** The folder of each session with a canvas open, for telling the engine what this window uses. */
  folders: Map<string, string>;
  /**
   * The project a session's panel shows one of your canvases on, when not the session's own (open_canvas with a
   * project, or the panel's picker), by `canvasProjectKey`.
   */
  projects: Map<string, string>;
  setOpen(sessionId: string, canvasId: string, on: boolean, cwd?: string): void;
  /** Shows the canvas on another project in this session's panel, or on the session's own (null). */
  setProject(sessionId: string, canvasId: string, project: string | null): void;
  closeAll(sessionId: string): void;
  /** A session went on under another id (/clear): its canvases stay open, on the same projects. */
  moveSession(from: string, to: string): void;
}

const NONE: string[] = [];

/** The key of a session's canvas in `projects`. */
export const canvasProjectKey = (sessionId: string, canvasId: string) => `${sessionId}\n${canvasId}`;

export const useCanvasPanels = create<CanvasPanels>()((set) => ({
  open: new Map(),
  folders: new Map(),
  projects: new Map(),
  setProject: (sessionId, canvasId, project) =>
    set((s) => {
      const key = canvasProjectKey(sessionId, canvasId);
      if ((s.projects.get(key) ?? null) === project) return s;
      const projects = new Map(s.projects);
      if (project) projects.set(key, project);
      else projects.delete(key);
      return { projects };
    }),
  setOpen: (sessionId, canvasId, on, cwd) =>
    set((s) => {
      const next = toggleCanvas(s.open.get(sessionId) ?? NONE, canvasId, on);
      return { open: new Map(s.open).set(sessionId, next), folders: cwd ? new Map(s.folders).set(sessionId, cwd) : s.folders };
    }),
  closeAll: (sessionId) =>
    set((s) => {
      if (!s.open.get(sessionId)?.length) return s;
      const open = new Map(s.open);
      open.delete(sessionId);
      return { open };
    }),
  moveSession: (from, to) =>
    set((s) => {
      if (!s.open.has(from)) return s;
      const move = <T>(map: ReadonlyMap<string, T>) => new Map([...map].map(([id, value]) => [id === from ? to : id, value]));
      const prefix = canvasProjectKey(from, '');
      return { open: move(s.open), folders: move(s.folders), projects: new Map([...s.projects].map(([key, project]) => [key.startsWith(prefix) ? canvasProjectKey(to, key.slice(prefix.length)) : key, project])) };
    }),
}));

/** The canvases a session has open, in the order they were opened. */
export const useOpenCanvases = (sessionId: string): string[] => useCanvasPanels((s) => s.open.get(sessionId) ?? NONE);

/** What this window has open, for the engine: each folder and canvas once, as `cwd\nid`. Pure, for its test. */
export function viewedCanvases(open: ReadonlyMap<string, readonly string[]>, folders: ReadonlyMap<string, string>, projects: ReadonlyMap<string, string> = new Map()): Set<string> {
  const viewed = new Set<string>();
  for (const [sessionId, ids] of open) {
    const cwd = folders.get(sessionId);
    for (const id of ids) {
      // One shown on another project runs there.
      const where = projects.get(canvasProjectKey(sessionId, id)) ?? cwd;
      if (where) viewed.add(`${where}\n${id}`);
    }
  }
  return viewed;
}
