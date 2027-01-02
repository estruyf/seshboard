import { useEffect, useState } from 'react';
import { companionChatAccess } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useComputers } from '../../state/computersStore.ts';
import { sameRemote, type RemoteRef } from '../../state/remoteSelection.ts';
import { callComputer } from './callComputer.ts';
import type { CompanionChatState } from './computerOverview.ts';
import { ComputerView, type PaneProps } from './ComputerView.tsx';
import { RemoteRunRowPane } from './RemoteRunRowPane.tsx';
import { RemoteSessionView } from './RemoteSessionView.tsx';
import { useSessionElsewhere } from './useSessionElsewhere.ts';

const NO_PROMPTS: never[] = [];

/** The main area's `remote` view: a computer's page. Its sessions open in panes (`RemotePane`). */
export function RemoteView() {
  const pageId = useComputers((s) => s.pageId);
  return <ComputerView computerId={pageId} />;
}

/**
 * A pane showing a session on another computer (its leaf in the layout is `remoteRowId`): the session, a run row of
 * it (`RemoteRunRowPane`: a run started from New session there, keyed by the run's id), or its computer's page while
 * it is starting, the computer is away before the first list, or it is no longer there. One in Done there opens too: a
 * companion's finished job is what people go back to read.
 */
export function RemotePane({ remote, pane }: { remote: RemoteRef; pane: PaneProps }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const starting = useComputers((s) => s.starting);
  const computer = useComputers((s) => s.status?.computers.find((c) => c.id === remote.computerId) ?? null);
  const list = useComputers((s) => s.lists.get(remote.computerId) ?? null);
  const listed = list?.sessions.find((s) => s.id === remote.sessionId) ?? null;
  const runRow = listed ? null : (list?.runs?.find((state) => state.run.id === remote.sessionId && !state.run.parentSessionId) ?? null);
  const chat = useCompanionChat(remote, client !== null && computer?.state === 'connected');
  const fresh = sameRemote(starting, remote);
  const elsewhere = useSessionElsewhere(listed || runRow || chat || fresh ? null : remote);
  const session = listed ?? (elsewhere?.kind === 'done' ? elsewhere.session : null);
  if (client && computer && runRow) return <RemoteRunRowPane key={`${computer.id}:${runRow.run.id}`} client={client} computer={computer} state={runRow} pane={pane} />;
  if (!client || !computer || !session) return <ComputerView computerId={remote.computerId} elsewhere={elsewhere} sessionId={remote.sessionId} starting={fresh} companionChat={chat} pane={pane} />;
  const prompts = list?.prompts.filter((p) => p.sessionId === session.id) ?? NO_PROMPTS;
  return <RemoteSessionView key={`${computer.id}:${session.id}`} client={client} computer={computer} session={session} done={!listed} prompts={prompts} pane={pane} />;
}

/** How long a reopened chat may take to reach the list here before the pane says it can't open it. */
const REOPEN_WAIT_MS = 8_000;

/** When each companion's chat was last reopened from here, so a render doesn't reopen it again right away. */
const reopened = new Map<string, number>();

/**
 * A companion's chat on an older computer (before `REMOTE_FEATURE_COMPANION_CHATS`) that went to Done there, idle past
 * its archive days: that computer reads it and takes messages only once it is listed, so it is reopened there
 * (`session.setFlags`, as Reopen does), and its list brings it here. Null for any other session.
 */
function useCompanionChat(remote: RemoteRef, connected: boolean): CompanionChatState | null {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const list = useComputers((s) => s.lists.get(remote.computerId) ?? null);
  const features = useComputers((s) => s.status?.computers.find((c) => c.id === remote.computerId)?.features ?? null);
  const access = list && features ? companionChatAccess(list, remote.sessionId, features) : null;
  const name = list?.companions?.find((c) => c.sessionId === remote.sessionId)?.name ?? null;
  const key = `${remote.computerId}:${remote.sessionId}`;
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (access !== 'reopen' || !connected || !client) return;
    if (Date.now() - (reopened.get(key) ?? 0) < REOPEN_WAIT_MS) return;
    reopened.set(key, Date.now());
    let timer: ReturnType<typeof setTimeout> | undefined;
    callComputer(client, remote.computerId, 'session.setFlags', { sessionId: remote.sessionId, archived: false }).then(
      // Its list comes with the change; one that still leaves it out (past the most it lists) never opens it.
      () => void (timer = setTimeout(() => setFailed(true), REOPEN_WAIT_MS)),
      () => setFailed(true),
    );
    return () => clearTimeout(timer);
  }, [access, connected, client, key, remote.computerId, remote.sessionId]);
  if (!access || access === 'listed' || !name) return null;
  return { name, state: access === 'reopen' && connected && !failed ? 'opening' : 'missing' };
}
