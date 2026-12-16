import { useCallback, useEffect, useState } from 'react';
import type { MyCanvas } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';

const NONE: MyCanvas[] = [];

/**
 * Your canvases (docs/canvases.md, #384), the ones that are off too, read again when one changes and when the window
 * comes back to the front: an agent may have written one meanwhile. `create` makes your canvases folder first.
 */
export function useMyCanvases(create = false): { folder: string | null; canvases: MyCanvas[]; loaded: boolean; reload(): void } {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [state, setState] = useState<{ folder: string | null; canvases: MyCanvas[]; loaded: boolean }>({ folder: null, canvases: NONE, loaded: false });
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    client.call('canvases.mine', { create }).then(
      (r) => !cancelled && setState({ folder: r.folder, canvases: r.canvases.length ? r.canvases : NONE, loaded: true }),
      () => !cancelled && setState((s) => ({ ...s, loaded: true })),
    );
    return () => {
      cancelled = true;
    };
  }, [client, create, version]);
  useEffect(() => client?.on('canvases.changed', () => reload()), [client, reload]);
  useEffect(() => {
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, [reload]);
  return { ...state, reload };
}
