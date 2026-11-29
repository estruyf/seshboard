import { useEffect, useMemo, useState } from 'react';
import type { CanvasListed } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';

const NONE: CanvasListed[] = [];

/**
 * Canvases a session's panel shows on another project than the session's (open_canvas with a project, or the panel's
 * picker): each as it runs there, read again when the engine says a canvas changed.
 */
export function useCanvasesAt(entries: ReadonlyArray<{ cwd: string; id: string }>): CanvasListed[] {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const wanted = useMemo(() => entries.map((e) => `${e.cwd}\n${e.id}`).join('\0'), [entries]);
  const [state, setState] = useState<CanvasListed[]>(NONE);
  const [version, setVersion] = useState(0);
  useEffect(() => client?.on('canvases.changed', () => setVersion((v) => v + 1)), [client]);
  useEffect(() => {
    if (!client || !wanted) return setState(NONE);
    let cancelled = false;
    const pairs = wanted.split('\0').map((pair) => pair.split('\n') as [string, string]);
    void Promise.all(pairs.map(([cwd, id]) => client.call('canvases.get', { cwd, id }).catch(() => null))).then((found) => {
      if (!cancelled) setState(found.filter((c): c is CanvasListed => c !== null));
    });
    return () => {
      cancelled = true;
    };
  }, [client, wanted, version]);
  return state;
}
