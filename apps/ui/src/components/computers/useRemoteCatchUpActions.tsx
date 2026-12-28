import { useState } from 'react';
import { useSessions } from '../../state/sessionsStore.ts';
import { archiveOpenSession } from '../sidebar/StopAndArchive.tsx';
import type { CatchUp, Computer, Contract, GitChanges, RpcClient } from '@seshboard/protocol/client';
import { useCatchUp } from '../../state/catchUpStore.ts';
import { useDrafts } from '../../state/draftsStore.ts';
import { moveOn, passOrderNow } from '../../state/catchUpPass.ts';
import { remoteRowId } from '../../state/remoteSelection.ts';
import type { CatchUpActions } from '../catchUp/useCatchUpActions.tsx';
import { CommitDialog } from '../git/CommitDialog.tsx';
import { commitCount, commitNote } from './changesThere.ts';
import { setRemoteFlags } from './remoteActions.ts';

/**
 * What the catch-up's buttons and keys do in a session on another computer, as `useCatchUpActions` does here: Review
 * changes opens its Changes panel, Commit commits there (`changes.commit`, never a push), Reply puts you in its message
 * box, Archive changes it there.
 */
export function useRemoteCatchUpActions({
  card,
  client,
  computer,
  draftKey,
  changes,
  changesOpen,
  onChanges,
  onCommit,
}: {
  card: CatchUp | null;
  client: RpcClient<Contract>;
  computer: Computer;
  draftKey: string;
  changes: GitChanges | null;
  changesOpen: boolean;
  onChanges(open: boolean): void;
  /** Commits there; rejects with what git or its hooks said. */
  onCommit(message: string): Promise<void>;
}): CatchUpActions {
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sessionId = card?.sessionId ?? '';

  const run: CatchUpActions['run'] = (id) => {
    setError(null);
    switch (id) {
      case 'review':
        return onChanges(!changesOpen);
      case 'commit':
        return setCommitting(true);
      case 'reply':
        return useDrafts.getState().requestFocus(draftKey);
      case 'archive': {
        // As here: a session still working there asks to stop first, then on to the next session to go
        // through, worked out while this one is still listed.
        const rowId = remoteRowId({ computerId: computer.id, sessionId });
        archiveOpenSession(rowId, () => {
          const order = passOrderNow();
          setRemoteFlags(client, computer.id, sessionId, { archived: true, pinned: false });
          if (useSessions.getState().selectedId === rowId) moveOn(rowId, 'done', order);
        });
        return;
      }
    }
  };

  const overlays =
    committing && card ? (
      <CommitDialog
        branch={changes?.branch ?? null}
        files={changes ? commitCount(computer, changes.files) : card.signals.diff?.files ?? 0}
        note={commitNote(computer, changes?.files)}
        onCommit={onCommit}
        onClose={() => setCommitting(false)}
      />
    ) : null;

  return { run, fold: (collapsed) => card && useCatchUp.getState().setCollapsed(card, collapsed), overlays, error };
}
