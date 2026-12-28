import { create } from 'zustand';
import { usePanelDrafts } from './panelDraftsStore.ts';

export interface RemoteCommit {
  committing: boolean;
  /** What the hooks said when it failed. */
  failed: string | null;
}

const NONE: RemoteCommit = { committing: false, failed: null };

/** The commit of each session on another computer, by row: hooks there can take minutes, and Changes can close meanwhile. */
const useRemoteCommits = create<{ rows: ReadonlyMap<string, RemoteCommit> }>()(() => ({ rows: new Map() }));

export const remoteCommit = (rowId: string): RemoteCommit => useRemoteCommits.getState().rows.get(rowId) ?? NONE;
export const useRemoteCommit = (rowId: string): RemoteCommit => useRemoteCommits((s) => s.rows.get(rowId) ?? NONE);

const put = (rowId: string, commit: RemoteCommit) => useRemoteCommits.setState((s) => ({ rows: new Map(s.rows).set(rowId, commit) }));

/** Commits with the message in the form, one at a time; once it is through, the message goes. */
export async function runRemoteCommit(rowId: string, message: string, commit: (message: string) => Promise<void>): Promise<void> {
  if (remoteCommit(rowId).committing) return;
  put(rowId, { committing: true, failed: null });
  try {
    await commit(message.trim());
    usePanelDrafts.getState().clear(rowId, 'commit', message);
    put(rowId, NONE);
  } catch (error) {
    put(rowId, { committing: false, failed: (error as Error).message });
  }
}

/** Nothing is left to commit there: a message for work that was committed another way must not wait for the next change. */
export function nothingToCommit(rowId: string): void {
  if (remoteCommit(rowId).committing) return;
  usePanelDrafts.getState().write(rowId, 'commit', '');
  if (remoteCommit(rowId).failed) put(rowId, NONE);
}
