import { create } from 'zustand';
import type { RemoteSession } from '@seshboard/protocol/client';
import type { Elsewhere } from '../components/computers/sessionElsewhere.ts';

/** What each computer last said of a session its list doesn't have, by row id. Kept apart from the lists, so none of it reaches the sidebar. */
export const useRemoteElsewhere = create<{ found: ReadonlyMap<string, Elsewhere> }>()(() => ({ found: new Map() }));

export const keepElsewhere = (rowId: string, where: Elsewhere) => useRemoteElsewhere.setState((s) => ({ found: new Map(s.found).set(rowId, where) }));

/** A session in Done on another computer, once this window opened it; null for any other. */
export const openedInDone = (rowId: string): RemoteSession | null => {
  const where = useRemoteElsewhere.getState().found.get(rowId);
  return where?.kind === 'done' ? where.session : null;
};
