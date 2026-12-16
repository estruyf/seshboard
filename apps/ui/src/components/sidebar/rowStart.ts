import type { ProjectInfo } from '@seshboard/protocol/client';
import { basename } from '../../lib/format.ts';
import { isQuestionsFolder } from '../../lib/questions.ts';
import { isRunRowId } from '../../state/runSelection.ts';
import type { SessionRowData } from '../../state/sessionsStore.ts';

// Where a new session started from a session's row goes: the + on the row, and its menu's New session in this worktree.
// Pure, so the rules can be tested without the stores.

/** What New session opens on from a row's +. */
export interface RowStart {
  /** The folder New session opens on: the project's, or the questions folder (the engine makes a folder in it). */
  folder: string;
  /** The button's name and tooltip: "New session in seshboard", or "New quick question". */
  label: string;
}

/** What the projects store knows that decides it. */
export interface RowPlaces {
  projects: ReadonlyMap<string, Pick<ProjectInfo, 'name'>>;
  questionsDir: string | null;
  questionsDirs: readonly string[];
}

/**
 * Where a row's + starts: the project the sidebar lists the row under, as the + on that project's group row does, also
 * for a session in a worktree or in a folder inside the project. A folder that isn't a project is listed under itself,
 * so it starts there. A quick question starts a new question, which gets a folder of its own. Null (no +) for another
 * computer's session, a run row, a session without a folder, and a question while the questions folder isn't known.
 */
export function rowStartOf(data: SessionRowData, places: RowPlaces): RowStart | null {
  if (data.remote || isRunRowId(data.id) || !data.summary?.cwd) return null;
  const root = data.projectRoot;
  if (isQuestionsFolder(root, places.questionsDirs)) return places.questionsDir ? { folder: places.questionsDir, label: 'New quick question' } : null;
  return { folder: root, label: `New session in ${places.projects.get(root)?.name ?? basename(root)}` };
}

/**
 * The worktree a session works in, for New session in this worktree; null outside one. A worktree git no longer lists
 * has no branch, so it counts as gone; whoever offers the folder still asks whether it is there (`projects.inspect`).
 */
export function worktreeFolderOf(summary: SessionRowData['summary'] | undefined): string | null {
  return summary?.worktree?.branch ? summary.cwd : null;
}
