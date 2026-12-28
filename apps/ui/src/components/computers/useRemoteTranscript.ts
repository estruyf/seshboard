import { useCallback, useEffect, useRef, useState } from 'react';
import { appendMessages, applyUpdate, NO_CONVERSATION, readOn, withEarlier, withNewest, type Contract, type RemoteConversation, type RemoteMessage, type RpcClient } from '@seshboard/protocol/client';
import { callComputer, onComputerEvent } from './callComputer.ts';
import { forgetTranscript, keepTranscript, keptTranscript } from './keptTranscripts.ts';

/** How many messages a read asks for at a time, as the remote session's page does. */
const PAGE = 100;

export interface RemoteTranscriptState {
  /** `loading`: what `messages` has is what this window kept, until that computer sends it as it is now. */
  status: 'idle' | 'loading' | 'ready' | 'error';
  messages: RemoteMessage[];
  /** Older messages wait on that computer: `loadEarlier` reads the page before the first one here. */
  hasMore: boolean;
  /** Why it couldn't be read (status `error`), with the RPC's code when it gave one. */
  error: { code?: string; message: string } | null;
  loadEarlier(): void;
}

/**
 * Watches a session on a paired computer, as its page does (`RemoteSessionView`): what this window kept, the last page, then
 * `transcript.updated` over the paired channel. That computer watches one session per connection, so a page of another
 * of its sessions open here takes the watch: each change of the session's `updatedAt` (from its session list) also
 * reads what came after the last message here, so the conversation stays live either way. Nothing while `ref` is null.
 */
export function useRemoteTranscript(client: RpcClient<Contract> | null, ref: { computerId: string; sessionId: string } | null, updatedAt: number | null, watch = true): RemoteTranscriptState {
  const [conversation, setConversation] = useState(NO_CONVERSATION);
  const { messages, hasMore } = conversation;
  const [status, setStatus] = useState<RemoteTranscriptState['status']>('idle');
  const [error, setError] = useState<RemoteTranscriptState['error']>(null);
  const computerId = ref?.computerId ?? null;
  const sessionId = ref?.sessionId ?? null;
  const latest = useRef<RemoteConversation>(conversation);
  latest.current = conversation;

  useEffect(() => {
    if (!client || !computerId || !sessionId) {
      setStatus('idle');
      return;
    }
    let current = true;
    /** A `replace` came: a page landing after it was read earlier, and may miss what came since. */
    let replaced = false;
    /** That computer sent it, so it is worth keeping. */
    let loaded = false;
    setConversation(keptTranscript(computerId, sessionId) ?? NO_CONVERSATION);
    setError(null);
    setStatus('loading');
    const arrived = () => {
      loaded = true;
      setError(null);
      setStatus('ready');
    };
    const off = onComputerEvent(client, computerId, 'transcript.updated', (update) => {
      if (!current || update.sessionId !== sessionId) return;
      if (update.mode === 'replace') {
        replaced = true;
        arrived();
      }
      setConversation((c) => applyUpdate(c, update));
    });
    void callComputer(client, computerId, 'transcript.get', { sessionId, limit: PAGE }).then(
      (page) => {
        if (!current) return;
        arrived();
        if (!replaced) setConversation((c) => withNewest(c, page));
      },
      (e: Error & { code?: string }) => {
        if (!current) return;
        // Not shared with this computer any more: what this window kept goes too.
        if (e.code === 'NOT_FOUND' || e.code === 'FORBIDDEN') {
          forgetTranscript(computerId, sessionId);
          setConversation(NO_CONVERSATION);
        } else if (replaced) return;
        setError({ ...(e.code ? { code: e.code } : {}), message: e.message });
        setStatus('error');
      },
    );
    // A companion on that computer needs the connection's one watch for its chat and relays.
    if (watch) void callComputer(client, computerId, 'transcript.watch', { sessionId }).catch(() => {});
    return () => {
      current = false;
      off();
      if (loaded) keepTranscript(computerId, sessionId, latest.current);
      if (watch) void callComputer(client, computerId, 'transcript.unwatch', { sessionId }).catch(() => {});
    };
  }, [client, computerId, sessionId, watch]);

  // What came since the last message here, each time its session list says it changed.
  useEffect(() => {
    if (!client || !computerId || !sessionId || status !== 'ready' || updatedAt === null) return;
    const last = latest.current.messages.at(-1);
    let current = true;
    const get = (after?: string) => callComputer(client, computerId, 'transcript.get', { sessionId, limit: PAGE, ...(after ? { after } : {}) });
    const land = (page: Awaited<ReturnType<typeof get>>) => {
      // `reset`: the message it resumed from is gone (a rewind or compaction): the page is the conversation's end.
      if (current) setConversation((c) => (page.reset || !last ? page : { ...c, messages: appendMessages(c.messages, page.messages) }));
      return current;
    };
    void (last ? readOn(get, last.uuid, land) : get().then(land)).catch(() => {});
    return () => {
      current = false;
    };
    // Only a change of `updatedAt` reads again; the read that follows a load covers the rest.
  }, [updatedAt]);

  const loadEarlier = useCallback(() => {
    const first = latest.current.messages[0];
    if (!client || !computerId || !sessionId || !first) return;
    void callComputer(client, computerId, 'transcript.get', { sessionId, before: first.uuid, limit: PAGE }).then(
      (page) => {
        setConversation((c) => withEarlier(c, first.uuid, page));
      },
      () => {},
    );
  }, [client, computerId, sessionId]);

  return { status, messages, hasMore, error, loadEarlier };
}
