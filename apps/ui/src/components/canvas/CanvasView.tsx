import { useEffect, useMemo } from 'react';
import { useCanvasView } from '../../state/canvasViewStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { Notice } from '../ui/Notice.tsx';
import { Select } from '../ui/Select.tsx';
import { CanvasPanel } from './CanvasPanel.tsx';
import { pickedProject, pickerProjects, viewPageKey } from './canvasView.ts';
import { useCanvas } from './useCanvas.ts';
import { useMyCanvases } from './useMyCanvases.ts';

/**
 * One of your canvases across the main area, opened from the activity bar (docs/canvases.md, #384). With several
 * projects, or any, the header picks the project it works on; it runs once per project, as on a session's rail.
 */
export function CanvasView() {
  const id = useCanvasView((s) => s.id);
  const picks = useCanvasView((s) => s.projects);
  const listed = useProjects((s) => s.listed);
  const { canvases, loaded } = useMyCanvases();
  const mine = canvases.find((c) => c.id === id) ?? null;
  // The projects you added; before you added any, every project with sessions here.
  const added = useMemo(() => {
    const existing = listed.filter((p) => p.exists);
    const yours = existing.filter((p) => p.added);
    return (yours.length ? yours : existing).map((p) => ({ root: p.root, name: p.name }));
  }, [listed]);
  const scope = mine?.settings.projects;
  const offered = useMemo(() => pickerProjects(scope, added), [scope, added]);
  const project = pickedProject(scope, offered, id ? picks.get(id) : undefined);
  const needsPick = scope !== 'none' && project === null;
  const { canvas, error } = useCanvas(mine && !needsPick ? project : null, mine && !needsPick ? id : null);

  // The engine hears which project the canvas on screen works on, so it doesn't stop it for being idle.
  const page = canvas && canvas.state === 'running' ? viewPageKey(canvas.id, project) : null;
  const folder = mine ? (needsPick ? undefined : project) : undefined;
  useEffect(() => useCanvasView.getState().showing(folder, page), [folder, page]);
  useEffect(() => {
    if (canvas && canvas.state !== 'running' && canvas.state !== 'starting') useCanvasView.getState().dropPage(viewPageKey(canvas.id, project));
  }, [canvas, project]);

  if (!id) return null;
  if (loaded && !mine) {
    return (
      <div className="m-auto max-w-md p-6" data-canvas-view-missing>
        <Notice tone="neutral">This canvas is not in your canvases folder any more.</Notice>
      </div>
    );
  }
  const picker =
    offered.length > 0 ? (
      <Select<string>
        label="Project"
        value={project ?? ''}
        onChange={(root) => useCanvasView.getState().setProject(id, root)}
        options={offered.map((p) => ({ value: p.root, label: p.name }))}
        menuWidth={220}
        className="field h-7 max-w-56 shrink-0 px-2.5 text-ui outline-none"
        dataAttrs={{ 'data-canvas-view-project': true }}
      />
    ) : null;
  return (
    <div className="flex min-h-0 min-w-0 flex-1" data-canvas-view-id={id}>
      {needsPick ? (
        <div className="m-auto max-w-md p-6 text-ui text-muted" data-canvas-view-no-project>
          This canvas works on a project. Add one in Projects first.
        </div>
      ) : error ? (
        <div className="m-auto max-w-md p-6" data-canvas-view-error>
          <Notice tone="error">{error}</Notice>
        </div>
      ) : canvas ? (
        <CanvasPanel key={`${id}\n${project ?? ''}`} variant="view" sessionId={null} sessionTitle="" active cwd={project} canvas={canvas} pageKey={viewPageKey(id, project)} headerExtra={picker} />
      ) : (
        <p className="m-auto text-ui text-muted">Reading…</p>
      )}
    </div>
  );
}
