import { useMemo, type ReactNode } from 'react';
import { createFileImageCache } from '@seshboard/protocol/remote-client';
import type { Client } from './Connected.tsx';
import { FileImageContext, FileOpenerContext, type FileImages, type FileOpener } from './fileOpener.ts';

/** A few, as each can be 3 MB; read again after a minute, for one Claude wrote again under the same name. */
const cache = createFileImageCache({ size: 12, maxAgeMs: 60_000 });

/** Lets Claude's text inside open the session's files (`opener`) and show its images (`images`). `opener` is null for a computer that doesn't read them, and in a companion's own app, which gets its images only. */
export function SessionFiles({ client, computerId, sessionId, opener, images: reads, children }: { client: Client; computerId: string; sessionId: string; opener: FileOpener | null; images: boolean; children: ReactNode }) {
  const images = useMemo<FileImages | null>(() => {
    if (!reads) return null;
    const key = (path: string) => `${computerId}:${sessionId}:${path}`;
    return {
      peek: (path) => cache.peek(key(path)),
      // A new client (back after it was away) makes a new object, so an image that failed is asked for again.
      load: (path) => (client ? cache.load(key(path), () => client.call('files.image', { sessionId, path })) : Promise.reject(new Error('Not connected'))),
    };
  }, [client, computerId, sessionId, reads]);
  return (
    <FileOpenerContext.Provider value={opener}>
      <FileImageContext.Provider value={images}>{children}</FileImageContext.Provider>
    </FileOpenerContext.Provider>
  );
}
