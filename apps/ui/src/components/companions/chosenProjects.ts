import { basename, dirnameOf } from '../../lib/format.ts';

/** A project a companion was given, as its row in Where it works shows it. */
export interface ChosenProject {
  root: string;
  name: string;
  /** The folder it is in, when another chosen project has the same name. */
  folder: string | null;
  /** Why it can't be used, or null: it left Seshboard, or its folder is gone. */
  gone: string | null;
}

/** How many rows show before "Show all": a longer list folds, so the settings under it stay near. */
export const CHOSEN_SHOWN = 12;

/**
 * The projects a companion was given, by name, with the ones that are gone first: those need you, and stay in view when
 * the list folds. `known` is every project in Seshboard; null while they load, so none reads as gone too early.
 */
export function chosenProjects(picked: readonly string[], known: ReadonlyArray<{ root: string; name: string; exists?: boolean }> | null): ChosenProject[] {
  const rows = picked.map((root) => {
    const project = known?.find((p) => p.root === root);
    return { root, name: project?.name ?? basename(root), gone: known === null || project?.exists !== false && project ? null : project ? 'Its folder is gone' : 'No longer in Seshboard' };
  });
  const count = new Map<string, number>();
  for (const row of rows) count.set(row.name, (count.get(row.name) ?? 0) + 1);
  return rows
    .map((row) => ({ ...row, folder: count.get(row.name)! > 1 ? basename(dirnameOf(row.root.replace(/[\\/]+$/, ''))) : null }))
    .sort((a, b) => Number(b.gone !== null) - Number(a.gone !== null) || a.name.localeCompare(b.name) || a.root.localeCompare(b.root));
}

/** Whether two picks are the same projects: their order means nothing. */
export const sameProjects = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((root) => b.includes(root));
