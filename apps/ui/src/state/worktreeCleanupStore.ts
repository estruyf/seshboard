import { useEffect } from 'react';
import { create } from 'zustand';
import { DEFAULT_WORKTREE_CLEANUP, type WorktreeCleanupChange, type WorktreeCleanupPreview, type WorktreeCleanupRun, type WorktreeCleanupState } from '@seshboard/protocol/client';
import { runLine } from '../components/worktrees/cleanupText.ts';
import { engineConnection } from '../engine/connection.ts';
import { useEngineConnection } from '../engine/useEngine.ts';
import { usePaletteBus } from './paletteBus.ts';
import { skippedToast } from './upcoming.ts';
import { toast } from './toastStore.ts';
import { useWorktrees } from './worktreesStore.ts';

// Cleaning up finished worktrees on a schedule (#545). The engine keeps the settings and runs it; every window shows the same.

interface WorktreeCleanupStore extends WorktreeCleanupState {
  loaded: boolean;
  /** What would go now, as last asked (See what would go now); null until then, and after a run. */
  preview: WorktreeCleanupPreview | null;
  looking: boolean;
  previewError: string | null;
}

export const useWorktreeCleanup = create<WorktreeCleanupStore>()(() => ({ settings: DEFAULT_WORKTREE_CLEANUP, next: null, running: false, loaded: false, preview: null, looking: false, previewError: null }));

/** Loads the clean-up's state once per connection and follows changes from every window and every run. Mount once. */
export function useWorktreeCleanupSync(): void {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  useEffect(() => {
    if (!client) return;
    const take = (state: WorktreeCleanupState) => useWorktreeCleanup.setState({ ...state, loaded: true });
    const offs = [
      client.on('worktreeCleanup.changed', take),
      // What was shown as "would go" no longer holds.
      client.on('worktreeCleanup.finished', () => useWorktreeCleanup.setState({ preview: null, previewError: null })),
    ];
    void client.call('worktreeCleanup.get', {}).then(take, () => {});
    return () => offs.forEach((off) => off());
  }, [client]);
}

const clientNow = () => {
  const state = engineConnection.getSnapshot();
  if (state.status !== 'connected') throw new Error('Not connected to the engine');
  return state.client;
};
const why = (error: unknown) => (error instanceof Error ? error.message : String(error));

export async function saveCleanup(change: WorktreeCleanupChange): Promise<void> {
  try {
    useWorktreeCleanup.setState({ ...(await clientNow().call('worktreeCleanup.save', change)), preview: null, previewError: null });
  } catch (error) {
    toast(`Couldn't save it: ${why(error)}`);
  }
}

/** Looks at every project, after a fetch, for what would go now. Removes nothing. Sizes follow as they are measured. */
export async function lookAtCleanup(): Promise<void> {
  if (useWorktreeCleanup.getState().looking) return;
  useWorktreeCleanup.setState({ looking: true, previewError: null });
  try {
    const client = clientNow();
    // As long as the fetches of every project take.
    const preview = await client.call('worktreeCleanup.preview', {}, { timeoutMs: Infinity });
    useWorktreeCleanup.setState({ preview });
    const paths = preview.items.filter((i) => i.result === 'would').map((i) => i.path);
    // The engine takes 500 folders at once.
    for (let i = 0; i < paths.length; i += 500) {
      void client.call('worktrees.size', { paths: paths.slice(i, i + 500), refresh: false }).then(({ sizes }) => useWorktrees.getState().addSizes(sizes), () => {});
    }
  } catch (error) {
    useWorktreeCleanup.setState({ previewError: why(error) });
  } finally {
    useWorktreeCleanup.setState({ looking: false });
  }
}

/** Asks first, wherever it is run from: Settings, Upcoming or the palette. The confirmation is in `PaletteDialogs`. */
export const askToCleanUp = () => usePaletteBus.getState().showDialog({ kind: 'clean-up-worktrees' });

/** Runs the clean-up now, and says what went when it is done. Main's notification is for the runs that start by themselves. */
export async function cleanUpNow(): Promise<WorktreeCleanupRun | null> {
  try {
    const { run } = await clientNow().call('worktreeCleanup.runNow', {}, { timeoutMs: Infinity });
    toast(`${runLine(run)}.`, { data: { 'data-worktrees-cleaned-toast': true } });
    return run;
  } catch (error) {
    toast(`Couldn't clean up worktrees: ${why(error)}`);
    return null;
  }
}

/** Skip this run, or take it back; a skip can be undone from its toast. */
export async function skipCleanup(at: number, skip: boolean): Promise<void> {
  try {
    useWorktreeCleanup.setState(await clientNow().call('worktreeCleanup.skipNext', { at, skip }));
    if (skip) toast(skippedToast(at, 'Clean up worktrees'), { undo: () => void skipCleanup(at, false), data: { 'data-run-skipped-toast': true } });
  } catch (error) {
    toast(`Couldn't ${skip ? 'skip' : 'restore'} it: ${why(error)}`);
  }
}
