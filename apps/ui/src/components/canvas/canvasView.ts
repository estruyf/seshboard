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

/** The line a canvas's first message starts with: which canvas is open, so the agent reads it with `canvas_action`. */
export function canvasLine(name: string, id: string, project: string | null): string {
  const where = project ? ` on ${project}` : '';
  return `(Seshboard: I have the canvas "${name}" (${id}) open${where}. Use canvas_action to read what I picked in it.)`;
}

/** The first message of a session the canvas starts: the canvas's line, its instructions, then what you typed. */
export function canvasFirstMessage(line: string, instructions: string, typed: string): string {
  return [line, instructions.trim(), typed].filter(Boolean).join('\n\n');
}

/**
 * The sessions a canvas started for a project, newest first, that are still here and not done (archived): the pane's
 * session picker.
 */
export function canvasSessions(started: readonly string[] | undefined, here: (id: string) => { title: string; archivedAt: number | null } | undefined): Array<{ id: string; title: string }> {
  return [...(started ?? [])]
    .reverse()
    .flatMap((id) => {
      const session = here(id);
      return session && session.archivedAt === null ? [{ id, title: session.title }] : [];
    });
}

/** The sessions a canvas started after one more, newest last, at most 20. */
export const withCanvasSession = (started: readonly string[] | undefined, id: string): string[] => [...(started ?? []).filter((other) => other !== id), id].slice(-20);
