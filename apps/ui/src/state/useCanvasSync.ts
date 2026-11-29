import { useEffect } from 'react';
import { canvasTab } from '../components/ask/askWidth.ts';
import { canvasPageKey, keepCanvasPages } from '../components/canvas/canvasPages.ts';
import { useEngineConnection } from '../engine/useEngine.ts';
import { useCanvasPanels, viewedCanvases } from './canvasPanelStore.ts';
import { useCanvasView } from './canvasViewStore.ts';
import { useSessions } from './sessionsStore.ts';
import { useRightPanel } from './rightPanelStore.ts';

/**
 * Canvases, window side (docs/canvases.md):
 * - when a session's agent opens a canvas (`open_canvas`), the session's side panel shows it, in front;
 * - the engine hears which canvases this window has open, so one that no window has open stops after a while;
 * - a canvas closed in a session loses its page there (an open one keeps it behind other panels).
 */
export function useCanvasSync(): void {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  useEffect(
    () =>
      client?.on('canvases.show', ({ sessionId, id, cwd, project }) => {
        // On another project (open_canvas with one), the panel shows it there; the session's folder stays its own.
        if (project) useCanvasPanels.getState().setProject(sessionId, id, project);
        else useCanvasPanels.getState().setProject(sessionId, id, null);
        useCanvasPanels.getState().setOpen(sessionId, id, true, project ? undefined : cwd);
        useRightPanel.getState().setTab(sessionId, canvasTab(id));
      }),
    [client],
  );

  useEffect(() => {
    if (!client) return;
    // A new connection knows nothing of this window: everything open is told again.
    let told = new Set<string>();
    const tell = () => {
      const { open, folders, projects } = useCanvasPanels.getState();
      const now = viewedCanvases(open, folders, projects);
      // The canvas across the main area counts too, on the project it shows (none: an empty folder).
      const view = useSessions.getState().view === 'canvas' ? useCanvasView.getState().id : null;
      const viewFolder = useCanvasView.getState().folder;
      if (view && viewFolder !== undefined) now.add(`${viewFolder ?? ''}\n${view}`);
      const say = (entry: string, viewing: boolean) => {
        const [cwd, id] = entry.split('\n') as [string, string];
        void client.call('canvases.view', { cwd: cwd || null, id, viewing }).catch(() => {});
      };
      for (const entry of now) if (!told.has(entry)) say(entry, true);
      for (const entry of told) if (!now.has(entry)) say(entry, false);
      told = now;
      const keep = new Set([...open].flatMap(([sessionId, ids]) => ids.map((id) => canvasPageKey(sessionId, id))));
      // The view's pages stay alive while you work elsewhere.
      for (const key of useCanvasView.getState().pages) keep.add(key);
      keepCanvasPages(keep);
    };
    tell();
    const stops = [useCanvasPanels.subscribe(tell), useSessions.subscribe((s, before) => s.view !== before.view && tell()), useCanvasView.subscribe(tell)];
    return () => stops.forEach((stop) => stop());
  }, [client]);
}
