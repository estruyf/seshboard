import { useEffect, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { CACHE_RESET_KEY, type CacheReset } from '@seshboard/protocol/client';
import { useEngineConnection } from '../engine/useEngine.ts';
import { cacheResetText } from '../lib/cacheResetText.ts';
import { fileManagerName } from '../lib/platform.ts';
import { usePreferences } from '../state/preferencesStore.ts';
import { toast } from '../state/toastStore.ts';
import { Button } from './ui/Button.tsx';
import { Notice } from './ui/Notice.tsx';

/** Says that the cache was damaged and made again, with what came back and where the old file is. It stays until you dismiss it, also across a restart. */
export function CacheResetNotice() {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const deletes = usePreferences((s) => s.prefs.deleteArchived.enabled);
  const [reset, setReset] = useState<CacheReset | null>(null);
  useEffect(() => {
    void client?.call('appState.get', { key: CACHE_RESET_KEY }).then(({ value }) => setReset(value as unknown as CacheReset | null), () => {});
  }, [client]);
  if (!client || !reset) return null;
  const dismiss = () => {
    setReset(null);
    void client.call('appState.set', { key: CACHE_RESET_KEY, value: null }).catch(() => {});
  };
  const show = () => void client.call('editors.open', { path: reset.file, editorId: 'finder' }).catch((e: Error) => toast(`Couldn't show the file: ${e.message}`, { tone: 'error' }));
  return (
    <div className="pointer-events-none fixed inset-x-0 top-14 z-50 flex justify-center px-4">
      {/* An opaque card under the tinted notice: it floats over the app, at the top, as it stays and the message box is below. */}
      <div className="pointer-events-auto max-w-lg rounded-lg bg-card shadow-lg" data-cache-reset>
        <Notice tone="caution" icon={<TriangleAlert size={14} aria-hidden />} onDismiss={dismiss}>
          <p className="font-medium">Seshboard's database was damaged, so it made a new one</p>
          <p className="text-muted">{cacheResetText(reset, deletes)}</p>
          <p className="mt-1 text-muted">The damaged file is still there:</p>
          <p className="font-mono text-meta break-all text-muted">{reset.file}</p>
          <Button size="sm" className="mt-2" onClick={show}>{`Show in ${fileManagerName()}`}</Button>
        </Notice>
      </div>
    </div>
  );
}
