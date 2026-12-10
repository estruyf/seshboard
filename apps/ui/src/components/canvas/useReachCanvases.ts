import { useEffect, useMemo, useState } from 'react';
import type { CanvasListed } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { reachCanvases } from '../../state/companionTools.ts';

const NONE: Array<{ root: string; canvas: CanvasListed }> = [];

/**
 * The canvases of the folders a companion reaches (#424), for the rail in its chat: each project's own, with the folder
 * it runs on. Read again when a canvas changes anywhere and when the window comes to the front; null roots (any other
 * session) read nothing.
 */
export function useReachCanvases(roots: readonly string[] | null): Array<{ root: string; canvas: CanvasListed }> {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const wanted = useMemo(() => (roots ?? []).join('\0'), [roots]);
  const [found, setFound] = useState(NONE);
  const [version, setVersion] = useState(0);
  useEffect(() => client?.on('canvases.changed', () => setVersion((v) => v + 1)), [client]);
  // A canvas added to one of its projects: read again when the window comes to the front, as a session's rail does.
  useEffect(() => {
    const reload = () => setVersion((v) => v + 1);
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, []);
  useEffect(() => {
    if (!client || !wanted) return setFound(NONE);
    let cancelled = false;
    const folders = wanted.split('\0');
    void Promise.all(folders.map((root) => client.call('canvases.list', { cwd: root }).then((r) => ({ root, canvases: r.canvases }), () => ({ root, canvases: [] as CanvasListed[] })))).then((lists) => {
      if (cancelled) return;
      const next = reachCanvases(lists);
      setFound(next.length ? next : NONE);
    });
    return () => {
      cancelled = true;
    };
  }, [client, wanted, version]);
  return found;
}
