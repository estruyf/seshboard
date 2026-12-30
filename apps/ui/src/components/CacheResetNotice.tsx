import { useEffect, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { CACHE_RESET_KEY, type CacheReset } from '@seshboard/protocol/client';
import { useEngineConnection } from '../engine/useEngine.ts';
import { cacheResetText } from '../lib/cacheResetText.ts';
import { fileManagerName } from '../lib/platform.ts';
import { toast } from '../state/toastStore.ts';
import { Button } from './ui/Button.tsx';
import { Notice } from './ui/Notice.tsx';

/** Says that the cache was damaged and made again, with what came back and where the old file is, or that it needs a restart for that. It stays until you dismiss it, so it takes a place of its own under the title bar and covers nothing. */
export function CacheResetNotice() {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [reset, setReset] = useState<CacheReset | null>(null);
  useEffect(() => {
    void client?.call('appState.get', { key: CACHE_RESET_KEY }).then(({ value }) => setReset(value as unknown as CacheReset | null), () => {});
    // Only the running engine knows of damage it just met: it may not be able to store the notice.
    return client?.on('cache.damaged', () => setReset({ file: '', kept: true, lost: [], off: [], state: 'restart' }));
  }, [client]);
  if (!client || !reset) return null;
  const dismiss = () => {
    setReset(null);
    void client.call('appState.set', { key: CACHE_RESET_KEY, value: null }).catch(() => {});
  };
  const show = () => void client.call('editors.open', { path: reset.file, editorId: 'finder' }).catch((e: Error) => toast(`Couldn't show the file: ${e.message}`, { tone: 'error' }));
  const { title, text } = cacheResetText(reset);
  return (
    <div className="shrink-0 px-3 pb-2" data-cache-reset>
      <Notice
        tone="caution"
        icon={<TriangleAlert size={14} aria-hidden />}
        onDismiss={dismiss}
        actions={reset.state !== 'restart' && <Button size="sm" onClick={show}>{`Show in ${fileManagerName()}`}</Button>}
      >
        <p className="font-medium">{title}</p>
        <p className="text-muted">{text}</p>
        {reset.state !== 'restart' && <p className="text-muted">The damaged file is still there: <span className="font-mono text-meta break-all">{reset.file}</span></p>}
      </Notice>
    </div>
  );
}
