import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { createPathResolver, isAbsolutePath, REMOTE_FILE_PATHS, watchPath, type PathResolver } from '@seshboard/protocol/remote-client';
import type { Client } from './Connected.tsx';

export interface FileOpener {
  open(path: string): void;
  /** Asks the computer which paths open; null for an older one, where only the paths of files that preview are links. */
  resolver: PathResolver | null;
  /** In an open file: its folder, which the links in it are read from. */
  baseDir?: string;
}

/**
 * Opens a path in Claude's text as a file of the session (`FileSheet`). Set by the session view when the computer reads
 * its sessions' files (`REMOTE_FEATURE_FILES`); null elsewhere, where a path stays text.
 */
export const FileOpenerContext = createContext<FileOpener | null>(null);

/** Reads an image of the session, as a data URL (`SessionFiles`). */
export interface FileImages {
  /** The image if it was read before, at once. */
  peek(path: string): string | null;
  load(path: string): Promise<string>;
}

/** The images in Claude's text, read by the computer; null where `FileOpenerContext` is, so their alt text shows. */
export const FileImageContext = createContext<FileImages | null>(null);

/** A path as the computer reads it: a relative one in an open file starts at that file's folder, one in Claude's text at the session's. */
export const pathFrom = (baseDir: string | undefined, path: string): string => (baseDir && !isAbsolutePath(path) && !path.startsWith('~') ? `${baseDir}/${path}` : path);

/** Asks the computer which of the paths in a session's text it opens (`files.resolve`), many at a time. Null unless `asks`. */
export function useFileResolver(client: Client, sessionId: string, asks: boolean): PathResolver | null {
  return useMemo(
    () =>
      client && asks
        ? createPathResolver((paths) => client.call('files.resolve', { sessionId, paths }).then(({ opens }) => paths.map((path, i) => (opens[i] ? path : null))), { batchSize: REMOTE_FILE_PATHS })
        : null,
    [client, sessionId, asks],
  );
}

/** Whether a path in the text is a link: the computer opens it, or (an older computer) it can only tell once you tap. */
export function useOpens(path: string): boolean {
  const opener = useContext(FileOpenerContext);
  const resolver = opener?.resolver ?? null;
  const [found, setFound] = useState(() => Boolean(resolver?.peek(path)));
  useEffect(() => {
    setFound(Boolean(resolver?.peek(path)));
    return resolver ? watchPath(resolver, path, (answer) => setFound(answer !== null)) : undefined;
  }, [resolver, path]);
  return opener !== null && (resolver === null || found);
}
