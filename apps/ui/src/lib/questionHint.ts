import { joinPath } from '@seshboard/protocol/client';

/**
 * The "This looks like a project" hint on a quick question with a folder of its own. Pure, so the rule is tested
 * without React: the engine says whether the folder looks like a project (`questions.hint`); the UI shows it only
 * between turns, and not after Not now for this run of the app.
 */

/** What the engine says about a question's folder (`questions.hint`), or null when there is nothing to say. */
export interface QuestionHint {
  folder: string;
  name: string;
  suggested: string;
  looksLikeProject: boolean;
}

/** Whether the hint shows: a folder that looks like a project, not while Claude works in it, not after Not now. */
export function showHint(hint: QuestionHint | null, options: { working: boolean; notNow: boolean }): hint is QuestionHint {
  return hint !== null && hint.looksLikeProject && !options.working && !options.notNow;
}

/** Choose… picks the folder it goes in: the question's folder keeps its name there. */
export const placeIn = (parent: string, name: string): string => joinPath(parent, name);

/** The folder a path is in: where Choose… opens. */
export const parentOf = (path: string): string => path.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]*$/, '') || path;

/** What the Move button may send: a path that isn't empty, and not the question's own folder. */
export function moveProblem(to: string, folder: string): string | null {
  const place = to.trim();
  if (!place) return 'Pick where it should go.';
  if (place === folder) return 'Pick a place outside the questions folder.';
  return null;
}
