import { usePipelineTree } from './pipelineTreeStore.ts';
import type { SessionsState } from './sessionsStore.ts';

/**
 * What a new selection changes in the sidebar: a pipeline's sub-session opens its parent in the tree, so its row is in
 * sight. It never opens a section: only you open or close one. A closed section keeps the open session's row under its
 * header (`buildListRows`), and a companion's chat is in Companions, not in the list, so it has nothing to reveal there.
 */
export function followSelection(state: Pick<SessionsState, 'selectedId' | 'sessions'>, previous: Pick<SessionsState, 'selectedId'>): void {
  const id = state.selectedId;
  if (!id || id === previous.selectedId) return;
  const parentId = state.sessions.get(id)?.parentId;
  if (parentId) usePipelineTree.getState().setOpen(parentId, true);
}
