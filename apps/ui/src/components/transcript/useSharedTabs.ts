import { useEffect, useState } from 'react';
import type { Contract, ResultOf } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { toast } from '../../state/toastStore.ts';

export type SharedTabs = ResultOf<Contract, 'companion.sharedTabs'>;

/**
 * The tabs of your own browser the session may use, shared through the extension, and Stop sharing. Only a live
 * extension grant counts, not an open Browser panel or a connected extension.
 */
export function useSharedTabs(sessionId: string): { tabs: SharedTabs; stopping: boolean; stopSharing(): Promise<void> } {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [tabs, setTabs] = useState<SharedTabs>([]);
  const [stopping, setStopping] = useState(false);

  useEffect(() => {
    setTabs([]);
    if (!client) return;
    let awaitingSnapshot = true;
    const off = client.on('companion.sharedTabsChanged', (event) => {
      if (event.sessionId !== sessionId) return;
      awaitingSnapshot = false;
      setTabs(event.tabs);
    });
    void client.call('companion.sharedTabs', { sessionId }).then(
      (initial) => { if (awaitingSnapshot) setTabs(initial); },
      (error) => { if (awaitingSnapshot) console.warn('Could not load shared browser tabs', error); },
    );
    return () => {
      awaitingSnapshot = false;
      off();
    };
  }, [client, sessionId]);

  const stopSharing = async () => {
    if (stopping || !client) return;
    setStopping(true);
    try {
      await client.call('companion.stopSharing', { sessionId });
    } catch (error) {
      toast(`Couldn't stop sharing: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setStopping(false);
    }
  };
  return { tabs: client ? tabs : [], stopping, stopSharing };
}
