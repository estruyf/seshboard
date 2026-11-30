import { useCallback, useEffect, useMemo } from 'react';
import { PanelRightOpen } from 'lucide-react';
import { canvasSessionKey, type ContextItem } from '@seshboard/protocol/client';
import { newDraftKey } from '../../state/drafts.ts';
import { useDrafts } from '../../state/draftsStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { Button } from '../ui/Button.tsx';
import { CanvasChatPane, chatShown } from './CanvasChatPane.tsx';
import { canvasSessions, composeRoute } from './canvasView.ts';
import { composeElsewhere } from './composeElsewhere.ts';
import type { CanvasComposed } from './CanvasPanel.tsx';
import { useCanvasView } from '../../state/canvasViewStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Select } from '../ui/Select.tsx';
import { CanvasPanel } from './CanvasPanel.tsx';
import { pickedProject, pickerProjects, resolvedScope, viewPageKey } from './canvasView.ts';
import { useCanvas } from './useCanvas.ts';
import { useMyCanvases } from './useMyCanvases.ts';
import { openCanvasChange } from './canvasChange.ts';

/**
 * One of your canvases across the main area, opened from the activity bar (docs/canvases.md, #384). With several
 * projects, or any, the header picks the project it works on; it runs once per project, as on a session's rail.
 */
export function CanvasView() {
  const id = useCanvasView((s) => s.id);
  const picks = useCanvasView((s) => s.projects);
  const listed = useProjects((s) => s.listed);
  const projects = useProjects((s) => s.projects);
  const { canvases, loaded } = useMyCanvases();
  const mine = canvases.find((c) => c.id === id) ?? null;
  // The projects you added; before you added any, every project with sessions here.
  const added = useMemo(() => {
    const existing = listed.filter((p) => p.exists);
    const yours = existing.filter((p) => p.added);
    return (yours.length ? yours : existing).map((p) => ({ root: p.root, name: p.name }));
  }, [listed]);
  const scope = useMemo(() => resolvedScope(mine), [mine]);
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

  // The message box beside it, hidden by you or shown. It starts sessions in the canvas's project, or, for one with no
  // project (or after a compose for another), the project its own picker shows.
  const hidden = useCanvasView((s) => (id ? s.paneHidden.has(id) : false));
  const paneOverride = useCanvasView((s) => (id ? s.paneProjects.get(id) : undefined));
  const paneFolder = paneOverride ?? (scope === 'none' ? (added[0]?.root ?? null) : project);
  // The canvas's own folder is a choice too: Change this canvas starts a session there.
  const paneChoices = scope === 'none' || paneOverride ? (mine ? [...added, { root: mine.dir, name: `Code of ${mine.name}` }] : added) : undefined;
  const chatKey = id ? canvasSessionKey(id, paneFolder) : '';
  const picked = useCanvasView((s) => s.chat.get(chatKey));
  const started = usePreferences((s) => s.prefs.canvasSessions[chatKey]);
  const sessions = useSessions((s) => s.sessions);
  /** `host.compose`: into the session the pane shows, or the new session's box; the pane shows if hidden. Nothing is sent. */
  const onCompose = useCallback(
    (composed: CanvasComposed) => {
      if (!id) return;
      const route = composeRoute(composed.target, paneFolder);
      if (route.kind === 'clone') return composeElsewhere(route, composed);
      const view = useCanvasView.getState();
      view.setPaneHidden(id, false);
      if (route.kind === 'project') {
        // Another project: the pane switches to it, on a new session there.
        view.setPaneProject(id, route.folder);
        view.setChat(canvasSessionKey(id, route.folder), 'new');
        const key = newDraftKey(route.folder);
        if (composed.items.length) useDrafts.getState().addContext(key, composed.items);
        if (composed.text.trim()) useDrafts.getState().requestQuote(key, composed.text, { plain: true });
        return;
      }
      if (!paneFolder) return;
      const shown = chatShown(picked, canvasSessions(started, (s) => sessions.get(s)));
      const key = shown === 'new' ? newDraftKey(paneFolder) : shown;
      if (composed.items.length) useDrafts.getState().addContext(key, composed.items);
      if (composed.text.trim()) useDrafts.getState().requestQuote(key, composed.text, { plain: true });
      else useDrafts.getState().requestFocus(key);
    },
    [id, paneFolder, picked, started, sessions],
  );

  /** Change this canvas: a new session in the canvas's own folder, in the pane, with the log after a failure. */
  const onChangeCanvas = useCallback(
    (items: ContextItem[], text?: string) => {
      if (mine) openCanvasChange(mine, items, text);
    },
    [mine],
  );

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
        options={offered.map((p) => ({ value: p.root, label: p.name, icon: <ProjectIcon project={projects.get(p.root)} root={p.root} name={p.name} /> }))}
        menuWidth={240}
        search="Find a project"
        className="field h-7 max-w-56 shrink-0 px-2.5 text-ui outline-none"
        dataAttrs={{ 'data-canvas-view-project': true }}
      />
    ) : null;
  return (
    <div className="flex min-h-0 min-w-0 flex-1" data-canvas-view-id={id}>
      {needsPick ? (
        mine?.projectsNotHere.length ? (
          <div className="m-auto grid max-w-md justify-items-start gap-3 p-6 text-ui text-muted" data-canvas-view-not-here>
            <p>{`${mine.projectsNotHere.join(', ')} ${mine.projectsNotHere.length === 1 ? 'is' : 'are'} not on this computer. Clone or link ${mine.projectsNotHere.length === 1 ? 'it' : 'them'} in Settings › Sync.`}</p>
            <Button size="md" onClick={() => useSessions.getState().openSettings('sync')} data-canvas-view-open-sync>
              Open Settings › Sync
            </Button>
          </div>
        ) : (
          <div className="m-auto max-w-md p-6 text-ui text-muted" data-canvas-view-no-project>
            This canvas works on a project. Add one in Projects first.
          </div>
        )
      ) : error ? (
        <div className="m-auto max-w-md p-6" data-canvas-view-error>
          <Notice tone="error">{error}</Notice>
        </div>
      ) : canvas ? (
        <CanvasPanel
          key={`${id}\n${project ?? ''}`}
          variant="view"
          sessionId={null}
          sessionTitle=""
          active
          cwd={project}
          canvas={canvas}
          pageKey={viewPageKey(id, project)}
          onCompose={onCompose}
          onChangeCanvas={onChangeCanvas}
          headerExtra={
            <>
              {picker}
              {hidden && paneFolder && (
                <Button variant="quiet" size="sm" iconOnly icon={<PanelRightOpen size={14} aria-hidden />} aria-label="Show the message box" data-tooltip="Show the message box" onClick={() => useCanvasView.getState().setPaneHidden(id, false)} data-canvas-chat-show />
              )}
            </>
          }
        />
      ) : (
        <p className="m-auto text-ui text-muted">Reading…</p>
      )}
      {mine && canvas && paneFolder && !hidden && (
        <CanvasChatPane canvas={mine} project={paneFolder} choices={paneChoices} onProject={(root) => useCanvasView.getState().setPaneProject(id, root)} onHide={() => useCanvasView.getState().setPaneHidden(id, true)} />
      )}
    </div>
  );
}
