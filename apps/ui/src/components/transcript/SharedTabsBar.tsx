import { useEffect, useState } from 'react';
import { Globe, LoaderCircle } from 'lucide-react';
import type { Contract, ResultOf } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { toast } from '../../state/toastStore.ts';
import { Button } from '../ui/Button.tsx';

type Tabs = ResultOf<Contract, 'companion.sharedTabs'>;

/** Only a live extension grant counts, not an open Browser panel or a connected extension. */
export function SharedTabsBar({ sessionId }: { sessionId: string }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [tabs, setTabs] = useState<Tabs>([]);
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

  if (!client || !tabs.length) return null;
  const stopSharing = async () => {
    if (stopping) return;
    setStopping(true);
    try {
      await client.call('companion.stopSharing', { sessionId });
    } catch (error) {
      toast(`Couldn't stop sharing: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setStopping(false);
    }
  };
  const full = tabs.filter((tab) => tab.mode === 'control').length;
  const mode = !full ? 'Read only' : full === tabs.length ? 'Full control' : `${full} full control, ${tabs.length - full} read only`;
  const details = tabs.map((tab) => `${tab.origin}: ${tab.mode === 'control' ? 'Full control' : 'Read only'}`);
  return (
    <div data-shared-tabs={tabs.length}
      className={`flex shrink-0 items-center gap-1.5 px-6 py-1 text-ui @max-[500px]:px-3 ${full ? 'bg-accent/15 text-accent-ink' : 'bg-text/6 text-muted'}`}>
      <div role="status" data-tooltip={details.join('\n')} className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5">
        <Globe size={14} aria-hidden className="shrink-0" />
        <span>{tabs.length === 1 ? 'Shared tab' : `${tabs.length} shared tabs`}</span>
        <span className="min-w-0 flex-1 truncate text-text">{tabs.map((tab) => tab.origin).join(', ')}</span>
        <span className="font-semibold">{mode}</span>
      </div>
      <Button size="sm" className="shrink-0" data-stop-sharing
        data-tooltip="Stop sharing all browser tabs with this session. The tabs stay open."
        disabled={stopping} aria-busy={stopping} onClick={() => void stopSharing()}
        icon={stopping ? <LoaderCircle size={14} aria-hidden className="animate-spin" /> : undefined}>
        {stopping ? 'Stopping…' : tabs.length === 1 ? 'Stop sharing' : 'Stop sharing all'}
      </Button>
    </div>
  );
}
