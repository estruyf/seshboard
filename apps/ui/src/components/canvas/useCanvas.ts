import { useCallback, useEffect, useState } from 'react';
import type { CanvasListed } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';

/**
 * One canvas as it is for `cwd` (the project picked, or null), read again when a canvas changes and when the window
 * comes back to the front. `error` says why it can't be shown (off, gone, not for that project).
 */
export function useCanvas(cwd: string | null, id: string | null): { canvas: CanvasListed | null; error: string | null } {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [state, setState] = useState<{ canvas: CanvasListed | null; error: string | null }>({ canvas: null, error: null });
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    if (!client || !id) return setState({ canvas: null, error: null });
    let cancelled = false;
    client.call('canvases.get', { cwd, id }).then(
      (canvas) => !cancelled && setState({ canvas, error: null }),
      (e: Error) => !cancelled && setState({ canvas: null, error: e.message }),
    );
    return () => {
      cancelled = true;
    };
  }, [client, cwd, id, version]);
  useEffect(() => client?.on('canvases.changed', () => reload()), [client, reload]);
  useEffect(() => {
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, [reload]);
  return state;
}
