import { isMyCanvas, type CanvasListed, type CompanionCanvas, type MyCanvas } from '@seshboard/protocol/client';
import { resolvedScope } from '../canvas/canvasView.ts';

/*
 * What the Its canvas picker lists (Settings › Companions, and New companion): the canvases of its projects and yours.
 * Pure, so the tests run without a window.
 */

export interface CanvasOption {
  canvas: CompanionCanvas & { name: string };
  /** In muted text after the name: its project, or "Yours". */
  hint: string;
}

/** A pick as the Select's value; the project first, since a canvas's id has no line break. */
export const canvasOptionValue = (canvas: Pick<CompanionCanvas, 'id' | 'project'>): string => `${canvas.project ?? ''}\n${canvas.id}`;

/**
 * Its projects' canvases, then yours: one that works without a project (or on any) once, one for set projects once for
 * each, with that project. The one picked before stays listed while it can't be read (a project that isn't here now).
 */
export function companionCanvasOptions(lists: ReadonlyArray<{ root: string; name: string; canvases: readonly Pick<CanvasListed, 'id' | 'source' | 'name'>[] }>, mine: readonly Pick<MyCanvas, 'id' | 'name' | 'settings' | 'projectFolders'>[], nameOf: (root: string) => string, current: CompanionCanvas | null): CanvasOption[] {
  const options: CanvasOption[] = lists.flatMap((list) => list.canvases.filter((c) => c.source === 'project').map((c) => ({ canvas: { id: c.id, project: list.root, name: c.name }, hint: list.name })));
  for (const canvas of mine) {
    const scope = resolvedScope(canvas);
    if (!Array.isArray(scope)) options.push({ canvas: { id: canvas.id, project: null, name: canvas.name }, hint: 'Yours' });
    else for (const { folder } of scope) options.push({ canvas: { id: canvas.id, project: folder, name: canvas.name }, hint: `Yours, on ${nameOf(folder)}` });
  }
  if (current && !options.some((o) => canvasOptionValue(o.canvas) === canvasOptionValue(current))) options.push({ canvas: { ...current, name: current.name ?? current.id.replace(/^~/, '') }, hint: current.project && !isMyCanvas(current.id) ? nameOf(current.project) : 'Yours' });
  return options;
}
