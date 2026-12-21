import { useEffect, useState } from 'react';
import { createFileImageCache } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { callComputer } from '../computers/callComputer.ts';
import type { RemoteFileSession } from './remotePreview.ts';

/** Images already read, so scrolling back shows them at once. A file is read again after a few seconds, another computer's after a minute (it crosses the tunnel). */
const here = createFileImageCache({ size: 40, maxAgeMs: 5_000 });
const there = createFileImageCache({ size: 40, maxAgeMs: 60_000 });

/**
 * The image in a file as a data URL, through the engine (the renderer never loads `file://`), or through the other
 * computer for a file of its session (`remote`), which gives only images of its project and images the session made. `error`: why it can't be read.
 */
export function useFileImage(path: string, remote: RemoteFileSession | null): { url: string | null; error: string | null } {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const key = remote ? `${remote.computerId}:${remote.sessionId}:${path}` : path;
  const cache = remote ? there : here;
  const [state, setState] = useState<{ key: string; url: string | null; error: string | null }>(() => ({ key, url: cache.peek(key), error: null }));
  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    cache
      .load(key, () => (remote ? callComputer(client, remote.computerId, 'files.image', { sessionId: remote.sessionId, path }) : client.call('files.image', { path })))
      .then(
        (url) => !cancelled && setState({ key, url, error: null }),
        (error: Error) => !cancelled && setState({ key, url: null, error: error.message }),
      );
    return () => {
      cancelled = true;
    };
  }, [client, key, cache, path, remote]);
  // Tagged with its key, so another image never shows the previous one.
  return state.key === key ? state : { url: cache.peek(key), error: null };
}
