import { useEffect, useState } from 'react';
import type { RemoteSessionLookup, RemoteSessions } from '@seshboard/protocol/remote-client';
import { readsDone } from '../lib/inDone.ts';
import type { Client } from './Connected.tsx';

/** Where a session is that the list doesn't have, asked again when the list changes; null while `wanted` is off or no answer came yet. */
export function useLookup(client: Client, features: readonly string[], sessionId: string, sessions: RemoteSessions, wanted: boolean): RemoteSessionLookup | null {
  const [found, setFound] = useState<{ id: string; answer: RemoteSessionLookup } | null>(null);
  const key = wanted && readsDone(features) ? sessions.sessions.map((s) => s.id).sort().join(' ') : null;
  useEffect(() => {
    if (!client || key === null) return;
    let live = true;
    void client.call('session.lookup', { sessionId }).then((answer) => live && setFound({ id: sessionId, answer }), () => {});
    return () => {
      live = false;
    };
  }, [client, sessionId, key]);
  return wanted && found?.id === sessionId ? found.answer : null;
}
