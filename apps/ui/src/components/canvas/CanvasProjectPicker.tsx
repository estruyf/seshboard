import { useMemo } from 'react';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useCanvasPanels } from '../../state/canvasPanelStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { Select } from '../ui/Select.tsx';
import { panelProjects, resolvedScope } from './canvasView.ts';
import { useMyCanvases } from './useMyCanvases.ts';

/**
 * In a session's panel, the project one of your canvases shows (#384): its list, when it has several or the session's
 * project is not on it. A pick runs it there; the agent's canvas_action follows the same pick.
 */
export function CanvasProjectPicker({ sessionId, canvasId, sessionProject, shown }: { sessionId: string; canvasId: string; sessionProject: string | null; shown: string | null }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const { canvases } = useMyCanvases();
  const listed = useProjects((s) => s.listed);
  const projects = useProjects((s) => s.projects);
  const mine = canvases.find((c) => c.id === canvasId);
  const scope = useMemo(() => resolvedScope(mine), [mine]);
  const added = useMemo(() => listed.filter((p) => p.exists).map((p) => ({ root: p.root, name: p.name })), [listed]);
  const offered = useMemo(() => panelProjects(scope, added, sessionProject), [scope, added, sessionProject]);
  if (offered.length === 0) return null;
  const pick = (root: string) => {
    const project = root === sessionProject ? null : root;
    useCanvasPanels.getState().setProject(sessionId, canvasId, project);
    void client?.call('canvases.useProject', { sessionId, id: canvasId, project }).catch(() => {});
  };
  return (
    <Select<string>
      label="Project"
      value={shown ?? sessionProject ?? ''}
      onChange={pick}
      options={offered.map((p) => ({ value: p.root, label: p.name, icon: <ProjectIcon project={projects.get(p.root)} root={p.root} name={p.name} /> }))}
      menuWidth={240}
      search="Find a project"
      className="field h-7 max-w-44 shrink-0 px-2.5 text-ui outline-none"
      dataAttrs={{ 'data-canvas-panel-project': true }}
    />
  );
}
