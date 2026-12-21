import { REMOTE_FEATURE_STOP_ON_DONE } from '@seshboard/protocol/client';
import { create } from 'zustand';
import type { EngineClient } from '../../engine/connection.ts';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { isActiveHost, useHosts } from '../../state/hostsStore.ts';
import { stopRun, usePipelines } from '../../state/pipelinesStore.ts';
import { useComputers } from '../../state/computersStore.ts';
import { remoteRows } from '../../state/remoteRows.ts';
import { useRows } from '../../state/rowsStore.ts';
import { isRunRowId } from '../../state/runSelection.ts';
import { runGoesOn, treeRunsOf } from '../../state/runTree.ts';
import type { SessionRowData } from '../../state/sessionsStore.ts';
import { rowStatus } from '../../state/sidebarRows.ts';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { stopRemote } from '../computers/remoteActions.ts';

/** The session Stop and mark done asks about, and how to mark it done once it has stopped. */
const useStopArchive = create<{ request: { data: SessionRowData; archive: () => void } | null }>()(() => ({ request: null }));

/** Works, waits for you, or still runs background tasks (agents, commands): marking it done asks to stop it first. */
export function needsStop(data: SessionRowData): boolean {
  const status = rowStatus(data);
  // Another computer says its background tasks through the status; this one's host lists them.
  return status === 'running' || status === 'needs-you' || (data.remote ? status === 'background' : (useHosts.getState().hosts.get(data.id)?.backgroundTasks.length ?? 0) > 0);
}

/** Asks to stop the session, then runs `archive`. */
export const askStopArchive = (data: SessionRowData, archive: () => void) => useStopArchive.setState({ request: { data, archive } });

/** A session's sidebar row, of this computer or another (`sessionId` is then its `remoteRowId`). */
function rowOf(sessionId: string): SessionRowData | undefined {
  const local = useRows.getState().byId.get(sessionId);
  if (local) return local;
  const { status, lists, done } = useComputers.getState();
  return remoteRows(status?.computers ?? [], lists, done).find((row) => row.id === sessionId);
}

/**
 * Mark done from inside a session (the palette, the catch-up card, another computer's session menu): one that still
 * works asks to stop first, as the sidebar does. Marked done while it works, it would come back to the list when its
 * turn ends. A session on another computer goes by its `remoteRowId`.
 */
export function archiveOpenSession(sessionId: string, archive: () => void): void {
  const row = rowOf(sessionId);
  if (row && needsStop(row)) askStopArchive(row, archive);
  else archive();
}

/**
 * Stop, as the session's own Stop does: Claude's turn, or a pipeline's run that goes on. Its background tasks keep
 * running, unless `tasks` (Stop and archive: nothing may go on in a session that is put away).
 */
export async function stopSession(client: EngineClient | null, data: SessionRowData, tasks = false): Promise<void> {
  if (data.remote) return stopRemote(client, data.remote, tasks);
  for (const state of treeRunsOf(usePipelines.getState().runs.values(), data.id).filter(runGoesOn)) await stopRun(state.run.id);
  if (!isRunRowId(data.id) && isActiveHost(useHosts.getState().hosts.get(data.id))) await client?.call('session.interrupt', { sessionId: data.id, ...(tasks ? { stopTasks: true } : {}) });
}

/** A session (not a run's tree) on a computer that stops it itself when it is marked done. */
function stopsOnDone(target: NonNullable<SessionRowData['remote']>): boolean {
  if (target.runRow || target.treeRunId) return false;
  return useComputers.getState().status?.computers.find((c) => c.id === target.computerId)?.features.includes(REMOTE_FEATURE_STOP_ON_DONE) ?? false;
}

/** Waits until a session in Seshboard has stopped working (or a few seconds pass), so archiving comes after its last activity. */
function untilStopped(sessionId: string, timeoutMs = 5_000): Promise<void> {
  const busy = () => {
    const state = useHosts.getState().hosts.get(sessionId)?.state;
    return state === 'running' || state === 'starting' || state === 'needs-you';
  };
  if (!busy()) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    const unsubscribe = useHosts.subscribe(() => {
      if (!busy()) done();
    });
  });
}

/**
 * Archive on a session that works or waits for you asks first. Running in Seshboard (or on another computer), it is
 * stopped, then archived. Running in another app, nothing here can stop it: archiving says it keeps running there.
 * Always mounted, like the question about an unsent message.
 */
export function StopArchiveDialog() {
  const request = useStopArchive((s) => s.request);
  const hosts = useHosts((s) => s.hosts);
  const connection = useEngineConnection();
  if (!request) return null;
  const { data, archive } = request;
  const client = connection.status === 'connected' ? connection.client : null;
  const title = data.title.length > 60 ? `${data.title.slice(0, 59)}…` : data.title;
  const status = rowStatus(data);
  // Idle with background tasks: there is no turn to stop, and archiving ends the tasks itself (the engine does).
  const working = status === 'running' || status === 'needs-you';
  const state = status === 'needs-you' ? 'waiting for you' : working ? 'still working' : 'still running tasks in the background';
  const stoppable = data.remote ? !data.remote.elsewhere : isActiveHost(hosts.get(data.id));
  return (
    <ConfirmDialog
      title={stoppable ? 'Stop it and mark it done?' : 'Mark it done while it works?'}
      body={stoppable ? `“${title}” is ${state}. ${working ? 'It is stopped first, then moved to Done.' : 'They are stopped, then it is moved to Done.'}` : `“${title}” is ${state} in another app${data.remote ? ` on ${data.remote.computerName}` : ''}. It keeps running there after you mark it done.`}
      confirmLabel={stoppable ? 'Stop and mark done' : 'Mark done'}
      data={{ 'data-stop-archive-confirm': stoppable ? 'stop' : 'archive' }}
      onConfirm={async () => {
        // The row as it is now: a session that went idle, or started a turn, while the question was open.
        const now = data.remote ? data : (useRows.getState().byId.get(data.id) ?? data);
        const nowWorking = rowStatus(now) === 'running' || rowStatus(now) === 'needs-you';
        // A plain session on a computer that stops it before Done (`session.setFlags`): a stop of ours first would let
        // its Up next start in between.
        if (stoppable && (data.remote ? !stopsOnDone(data.remote) : nowWorking)) {
          await stopSession(client, data, true);
          if (!data.remote) await untilStopped(data.id);
        }
        archive();
      }}
      // Only its own: a confirm still stopping one session must not close the question asked about the next.
      onClose={() => useStopArchive.setState((s) => (s.request === request ? { request: null } : s))}
    />
  );
}
