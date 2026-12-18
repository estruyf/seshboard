import { useLayoutEffect, type MutableRefObject } from 'react';
import { useComputers } from '../../state/computersStore.ts';
import { remoteRows } from '../../state/remoteRows.ts';
import { useRows } from '../../state/rowsStore.ts';
import type { SessionRowData } from '../../state/sessionsStore.ts';
import { useSessionMenu, type QuickActionOptions } from '../sidebar/useSessionMenu.tsx';

/*
 * Done in a job's thread (#424) is the sidebar's Done on its session (`useSessionMenu`'s quick action): a session that
 * still works asks first (Stop and mark done), the toast says what was left behind, and its Undo reopens it. The job
 * follows its session's Done (`markedDoneAt`), so nothing else is kept in sync. Mounted only in a companion's chat, so
 * the session view doesn't follow the menu's stores.
 */

/** Marks a job's session Done as the sidebar does; false when there is no session row to mark (not indexed yet). */
export type JobDone = (job: string, options: QuickActionOptions) => boolean;

const NO_ORDER: string[] = [];

/** A job's row: its session here, or on the paired computer it runs on (that computer's list, Done there too). */
export function jobRowOf(job: string): SessionRowData | null {
  const local = useRows.getState().byId.get(job);
  // Only an indexed session has flags to set.
  if (local) return local.summary ? local : null;
  const { status, lists, done } = useComputers.getState();
  return remoteRows(status?.computers ?? [], lists, done).find((row) => row.id === job) ?? null;
}

export function JobDoneHost({ handle }: { handle: MutableRefObject<JobDone | null> }) {
  const menus = useSessionMenu(NO_ORDER);
  useLayoutEffect(() => {
    handle.current = (job, options) => {
      const row = jobRowOf(job);
      if (!row) return false;
      menus.quickAction('archive', row, options);
      return true;
    };
  });
  useLayoutEffect(() => () => void (handle.current = null), [handle]);
  return <>{menus.overlays}</>;
}
