import { useCallback, useEffect, useRef, useState } from 'react';
import { heldMessages, type Contract, type RemoteMessage, type RpcClient } from '@seshboard/protocol/client';
import { callComputer, onComputerEvent } from './callComputer.ts';
import { applyUpdate, appendMessages, prependMessages } from './computerSessions.ts';
import { keepTranscript, keptTranscript } from './keptTranscripts.ts';

/** How many messages a read asks for at a time, as the remote session's page does. */
const PAGE = 100;

export interface RemoteTranscriptState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  messages: RemoteMessage[];
  /** Older messages wait on that computer: `loadEarlier` reads the page before the first one here. */
  hasMore: boolean;
  /** Why it couldn't be read (status `error`), with the RPC's code when it gave one. */
  error: { code?: string; message: string } | null;
  loadEarlier(): void;
}

/**
 * Watches a session on a paired computer, as its page does (`RemoteSessionView`): the last page first, then
 * `transcript.updated` over the paired channel. That computer watches one session per connection, so a page of another
 * of its sessions open here takes the watch: each change of the session's `updatedAt` (from its session list) also
 * reads what came after the last message here, so the conversation stays live either way. Nothing while `ref` is null.
 */
export function useRemoteTranscript(client: RpcClient<Contract> | null, ref: { computerId: string; sessionId: string } | null, updatedAt: number | null, watch = true): RemoteTranscriptState {
  const [messages, setMessages] = useState<RemoteMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [status, setStatus] = useState<RemoteTranscriptState['status']>('idle');
  const [error, setError] = useState<RemoteTranscriptState['error']>(null);
  const computerId = ref?.computerId ?? null;
  const sessionId = ref?.sessionId ?? null;
  const latest = useRef<RemoteMessage[]>([]);
  latest.current = messages;
  const more = useRef(false);
  more.current = hasMore;

  useEffect(() => {
    if (!client || !computerId || !sessionId) {
      setStatus('idle');
      return;
    }
    let current = true;
    /** An update came: the watch starts with all that is new, so a page landing after it has nothing to add. */
    let updated = false;
    // What it showed when you left it, at once; what came since is added to it.
    const kept = keptTranscript(computerId, sessionId);
    const held = heldMessages(kept?.messages ?? []);
    setMessages(kept?.messages ?? []);
    setHasMore(kept?.hasMore ?? false);
    setError(null);
    setStatus(kept ? 'ready' : 'loading');
    const off = onComputerEvent(client, computerId, 'transcript.updated', (update) => {
      if (!current || update.sessionId !== sessionId) return;
      updated = true;
      if (update.mode === 'replace') setHasMore(update.hasMore ?? false);
      setMessages((m) => applyUpdate(m, update));
    });
    void callComputer(client, computerId, 'transcript.get', { sessionId, limit: PAGE, ...(held ? { after: held.last } : {}) }).then(
      (page) => {
        if (!current) return;
        setStatus('ready');
        if (updated) return;
        const fresh = page.reset || !held;
        setMessages((m) => (fresh ? page.messages : appendMessages(m, page.messages)));
        if (fresh) setHasMore(page.hasMore);
      },
      (e: Error & { code?: string }) => {
        if (!current) return;
        setError({ ...(e.code ? { code: e.code } : {}), message: e.message });
        setStatus('error');
      },
    );
    // A companion on that computer needs the connection's one watch for its chat and relays.
    if (watch) void callComputer(client, computerId, 'transcript.watch', { sessionId, ...(held ? { held } : {}) }).catch(() => {});
    return () => {
      current = false;
      off();
      keepTranscript(computerId, sessionId, { messages: latest.current, hasMore: more.current });
      if (watch) void callComputer(client, computerId, 'transcript.unwatch', { sessionId }).catch(() => {});
    };
  }, [client, computerId, sessionId, watch]);

  // What came since the last message here, each time its session list says it changed.
  useEffect(() => {
    if (!client || !computerId || !sessionId || status !== 'ready' || updatedAt === null) return;
    const last = latest.current.at(-1);
    let current = true;
    void callComputer(client, computerId, 'transcript.get', { sessionId, limit: PAGE, ...(last ? { after: last.uuid } : {}) }).then(
      (page) => {
        if (!current) return;
        // `reset`: the message it resumed from is gone (a rewind or compaction): the page is the conversation's end.
        setMessages((m) => (page.reset || !last ? page.messages : appendMessages(m, page.messages)));
        if (page.reset) setHasMore(page.hasMore);
      },
      () => {},
    );
    return () => {
      current = false;
    };
    // Only a change of `updatedAt` reads again; the read that follows a load covers the rest.
  }, [updatedAt]);

  const loadEarlier = useCallback(() => {
    const first = latest.current[0];
    if (!client || !computerId || !sessionId || !first) return;
    void callComputer(client, computerId, 'transcript.get', { sessionId, before: first.uuid, limit: PAGE }).then(
      (page) => {
        setMessages((m) => prependMessages(m, page.messages));
        setHasMore(page.hasMore);
      },
      () => {},
    );
  }, [client, computerId, sessionId]);

  return { status, messages, hasMore, error, loadEarlier };
}
