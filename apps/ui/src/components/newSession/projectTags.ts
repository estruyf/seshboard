import { isPathQuery } from '../composer/sessionLinks.ts';
import { filterFolders } from './projectTiles.ts';

/**
 * Project tags (Settings › General › New sessions, "Tag a project with @"): New session opens on a quick question,
 * and the `@` list offers your projects above sessions and files. Picking one works in that project. Pure, for testing.
 */

/** The projects a bare `@` lists: the first few in New session's order. */
export const BARE_TAG_PROJECTS = 3;
/** The projects a word after `@` lists at most. */
export const MAX_TAG_PROJECTS = 5;

/**
 * The projects the `@` list offers, best first: never the one already picked, none for a path (`@src/`, files only).
 * A bare `@` lists the first three in `ordered` (New session's order); a word matches names and paths.
 */
export function taggableProjects(input: { ordered: readonly string[]; query: string; current: string | null; nameOf(root: string): string; home: string | null }): string[] {
  const query = input.query.trim();
  if (isPathQuery(query)) return [];
  const others = input.ordered.filter((root) => root !== input.current);
  if (!query) return others.slice(0, BARE_TAG_PROJECTS);
  return filterFolders(others, query, input.nameOf, input.home).slice(0, MAX_TAG_PROJECTS);
}

/** The line above the message box while no project is picked. */
export const PROJECT_TAG_HINT = "Type @ and a project's name to work in it. Without a project, Claude answers a quick question.";

/** The card on New session that offers project tags once, after the update. */
export const PROJECT_TAGS_INTRO = {
  title: 'New: pick a project with @',
  detail: "Start typing right away. Type @ and a project's name to work in that project, or send without one for a quick question. New session then opens without a project.",
} as const;

/** What the switch in Settings says. */
export const PROJECT_TAGS_DETAIL = 'New session opens without a project. Type @ in the message box to pick one, or send without one for a quick question.';
