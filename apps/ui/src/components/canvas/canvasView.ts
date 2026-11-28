import type { CanvasSettings } from '@seshboard/protocol/client';

/*
 * One of your canvases across the main area (docs/canvases.md, #384): which projects its picker offers and which one is
 * picked. Pure, for its tests.
 */

/** A project the picker offers: its folder and name. */
export interface PickerProject {
  root: string;
  name: string;
}

/**
 * The projects the view's picker offers: the canvas's own list when it has several, every project you added when it
 * works on any, and none when it needs no pick (no project, or one).
 */
export function pickerProjects(scope: CanvasSettings['projects'], added: readonly PickerProject[]): PickerProject[] {
  if (scope === 'none') return [];
  if (Array.isArray(scope)) {
    if (scope.length < 2) return [];
    return scope.map((p) => added.find((a) => a.root === p.folder) ?? { root: p.folder, name: p.folder.split(/[\\/]/).filter(Boolean).pop() ?? p.folder });
  }
  return [...added];
}

/** The folder the view uses: the canvas's one project, the one picked (when still offered), else the first offered. */
export function pickedProject(scope: CanvasSettings['projects'], offered: readonly PickerProject[], picked: string | undefined): string | null {
  if (scope === 'none') return null;
  if (Array.isArray(scope) && scope.length === 1) return scope[0]!.folder;
  if (picked && offered.some((p) => p.root === picked)) return picked;
  return offered[0]?.root ?? null;
}

/** The key of the view's page for a canvas and project, apart from a session's pages. */
export const viewPageKey = (id: string, project: string | null): string => `view\n${id}\n${project ?? ''}`;
