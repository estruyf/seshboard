import { SquarePen } from 'lucide-react';
import type { EngineClient } from '../../engine/connection.ts';
import { showInMain } from '../../state/popoutsStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import type { MenuEntry } from '../Menu.tsx';

/**
 * New session in a worktree that is there already, as it is: never a new worktree, whatever the defaults say. New
 * session says so when another session is working in it. From a pop-out it opens in the main window.
 */
export function startInWorktree(folder: string): void {
  if (showInMain({ kind: 'new-session', cwd: folder, worktree: false, current: true })) return;
  useProjects.getState().startIn(folder, { current: true });
  useSessions.getState().openNewSession();
}

/** The item in a session's menus (right-click in the sidebar, ⋯ in its header). */
export const worktreeEntry = (folder: string, icon = false): MenuEntry => ({
  label: 'New session in this worktree',
  ...(icon ? { icon: <SquarePen size={13} /> } : {}),
  onSelect: () => startInWorktree(folder),
  data: { 'data-new-session-worktree': true },
});

/** Whether a worktree's folder is gone; false when the engine can't say (New session then says what is wrong with it). */
export const worktreeGone = (client: EngineClient, folder: string): Promise<boolean> =>
  client.call('projects.inspect', { path: folder }).then(
    ({ exists }) => !exists,
    () => false,
  );
