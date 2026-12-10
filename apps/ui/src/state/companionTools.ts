import { isSameOrInside, type NamedCompanion } from '@seshboard/protocol/client';

/*
 * The tools rail in a companion's chat (#424): its own session runs in its notes folder, which is no project, so
 * Terminal and Files ask which of the folders it reaches they open in first. Which folders those are, and which one a
 * tool opens without asking, are these rules, pure so tests import them; `companionToolsStore.ts` keeps the picks.
 */

/** The rail's tools that open in a folder, so ask for one in a companion's chat. */
export type CompanionTool = 'terminal' | 'files';

/** A folder Terminal or Files can open in: a project, a folder its reach adds, or (Files only) its notes. */
export interface ToolPlace {
  root: string;
  name: string;
  kind: 'project' | 'folder' | 'notes';
}

/** What a tool opens in: a folder, or nothing yet (ask), or nothing at all (it reaches no folder for this tool). */
export type ToolChoice = { kind: 'place'; root: string } | { kind: 'pick' } | { kind: 'none' };

const lastPart = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/**
 * The folders a tool offers in a companion's chat, in this order: its projects (all of them for All projects or the
 * reach Anywhere, in the order of the Projects list), the folders its reach adds, then Notes, for Files only. Its own
 * notes folder is never offered as a project.
 */
export function companionToolPlaces(
  companion: Pick<NamedCompanion, 'projects' | 'reach' | 'folders' | 'folder'>,
  projects: ReadonlyArray<{ root: string; name: string }>,
  tool: CompanionTool,
): ToolPlace[] {
  const all = companion.projects === null || companion.reach === 'anywhere';
  const named = new Map(projects.map((p) => [p.root, p.name]));
  const roots = all ? projects.map((p) => p.root) : companion.projects!;
  const places: ToolPlace[] = [];
  const seen = new Set<string>([companion.folder]);
  for (const root of roots) {
    if (seen.has(root)) continue;
    seen.add(root);
    places.push({ root, name: named.get(root) ?? lastPart(root), kind: 'project' });
  }
  if (companion.reach === 'folders') {
    for (const root of companion.folders) {
      if (seen.has(root)) continue;
      seen.add(root);
      places.push({ root, name: named.get(root) ?? lastPart(root), kind: 'folder' });
    }
  }
  if (tool === 'files') places.push({ root: companion.folder, name: 'Notes', kind: 'notes' });
  return places;
}

/**
 * Where a tool opens: the folder picked last for it (while still offered), else its one project when it reaches exactly
 * one (no other folders, not all projects), else it asks. Files with no project opens its notes.
 */
export function companionToolChoice(companion: Pick<NamedCompanion, 'projects' | 'reach' | 'folders'>, places: readonly ToolPlace[], remembered: string | null | undefined): ToolChoice {
  if (remembered && places.some((p) => p.root === remembered)) return { kind: 'place', root: remembered };
  const folders = places.filter((p) => p.kind !== 'notes');
  if (folders.length === 0) {
    const notes = places.find((p) => p.kind === 'notes');
    return notes ? { kind: 'place', root: notes.root } : { kind: 'none' };
  }
  const one = companion.projects !== null && companion.reach !== 'anywhere' && folders.length === 1 && folders[0]!.kind === 'project';
  return one ? { kind: 'place', root: folders[0]!.root } : { kind: 'pick' };
}

/**
 * The folder Files moves to for a file opened from the chat (a link in a reply): the deepest place that holds it, when
 * it isn't in the one shown. Null: it stays where it is.
 */
export function placeForFile(places: readonly ToolPlace[], shown: string | null, path: string): string | null {
  if (shown && isSameOrInside(path, shown)) return null;
  const holding = places.filter((p) => isSameOrInside(path, p.root)).sort((a, b) => b.root.length - a.root.length)[0];
  return holding ? holding.root : null;
}

/**
 * Where a new terminal opens in a companion's chat from outside its panel (the palette's New terminal tab): the folder
 * its Terminal would open in, or null while it asks (the panel then opens and asks).
 */
export function companionTerminalFolder(
  companion: Pick<NamedCompanion, 'projects' | 'reach' | 'folders' | 'folder'>,
  projects: ReadonlyArray<{ root: string; name: string }>,
  remembered: string | null | undefined,
): string | null {
  const choice = companionToolChoice(companion, companionToolPlaces(companion, projects, 'terminal'), remembered);
  return choice.kind === 'place' ? choice.root : null;
}

/**
 * The canvases on a companion's rail: each project's own canvases (not the user's, which come with every folder), from
 * the folders it reaches, in their order, with the folder each runs on. A canvas id two projects share shows once, for
 * the first of them: the panel keys a canvas by its id.
 */
export function reachCanvases<C extends { id: string; source: 'project' | 'user' }>(lists: ReadonlyArray<{ root: string; canvases: readonly C[] }>): Array<{ root: string; canvas: C }> {
  const seen = new Set<string>();
  const found: Array<{ root: string; canvas: C }> = [];
  for (const { root, canvases } of lists) {
    for (const canvas of canvases) {
      if (canvas.source !== 'project' || seen.has(canvas.id)) continue;
      seen.add(canvas.id);
      found.push({ root, canvas });
    }
  }
  return found;
}
