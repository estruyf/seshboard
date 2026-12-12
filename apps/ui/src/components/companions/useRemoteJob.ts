import { useEffect, useMemo, useState } from 'react';
import type { CatchUp, RemoteSession } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useComputers } from '../../state/computersStore.ts';
import { callComputer } from '../computers/callComputer.ts';
import { remoteSessionOf, threadSource } from './jobThreadSource.ts';

/**
 * A job on a paired computer, for its card's line (#424, board 16): its session as that computer lists it (its live
 * step, its note) and the catch-up card that computer wrote for its last turn, read again each time the session
 * changes. Nulls for a job on this computer, or while its computer is away.
 */
export function useRemoteJob(job: string | undefined): { session: RemoteSession | null; card: CatchUp | null } {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const computers = useComputers((s) => s.status?.computers);
  const lists = useComputers((s) => s.lists);
  const source = useMemo(() => (job ? threadSource(job, computers) : null), [job, computers]);
  const session = source ? remoteSessionOf(source, lists) : null;
  const [card, setCard] = useState<CatchUp | null>(null);
  const computerId = source?.kind === 'remote' ? source.computerId : null;
  const sessionId = source?.kind === 'remote' ? source.sessionId : null;
  // Read once its turn is over, again after each change; a working session's line is its step.
  const settled = session && session.status !== 'working' ? session.updatedAt : null;
  useEffect(() => {
    if (!client || !computerId || !sessionId || settled === null) return;
    let current = true;
    void callComputer(client, computerId, 'catchup.get', { sessionId }).then(
      (r) => current && setCard(r.catchUp),
      () => {},
    );
    return () => {
      current = false;
    };
  }, [client, computerId, sessionId, settled]);
  return { session, card: computerId ? card : null };
}
