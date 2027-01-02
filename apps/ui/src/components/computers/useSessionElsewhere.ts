import { useEffect } from 'react';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useComputers } from '../../state/computersStore.ts';
import { keepElsewhere, openedInDone, useRemoteElsewhere } from '../../state/remoteElsewhereStore.ts';
import { doneKey } from '../../state/remoteRows.ts';
import { remoteRowId, type RemoteRef } from '../../state/remoteSelection.ts';
import { callComputer } from './callComputer.ts';
import { elsewhereOf, olderElsewhere, type Elsewhere } from './sessionElsewhere.ts';

/**
 * Where a session of another computer is that its list doesn't have (`session.lookup`), asked again when that list
 * changes or the computer connects; what it said before stays meanwhile. Null while there is nothing to ask: no `ref`, no list
 * yet, or the list has it.
 */
export function useSessionElsewhere(ref: RemoteRef | null): Elsewhere | null {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const computerId = ref?.computerId ?? null;
  const sessionId = ref?.sessionId ?? null;
  const computer = useComputers((s) => s.status?.computers.find((c) => c.id === computerId) ?? null);
  const list = useComputers((s) => (computerId ? (s.lists.get(computerId) ?? null) : null));
  const done = useComputers((s) => (computerId ? s.done.get(computerId) : undefined));
  const rowId = ref ? remoteRowId(ref) : null;
  const found = useRemoteElsewhere((s) => (rowId ? s.found.get(rowId) : undefined));
  const missing = !!computer && !!list && !list.sessions.some((s) => s.id === sessionId);
  const connected = computer?.state === 'connected';
  // Only a connected computer says what it can do.
  const older = missing && connected && sessionId ? olderElsewhere(computer, sessionId, done) : null;
  const asks = missing && connected && !older;
  const key = asks ? doneKey(list) : null;
  useEffect(() => {
    if (!client || !computerId || !sessionId || !rowId || key === null) return;
    let live = true;
    void callComputer(client, computerId, 'session.lookup', { sessionId }).then(
      (answer) => live && keepElsewhere(rowId, elsewhereOf(answer)),
      // One that is open stays open: the connection may only have dropped.
      (e: Error) => live && !openedInDone(rowId) && keepElsewhere(rowId, { kind: 'failed', message: e.message }),
    );
    return () => {
      live = false;
    };
  }, [client, computerId, sessionId, rowId, key]);
  if (!missing) return null;
  return older ?? found ?? { kind: 'asking' };
}
