import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { isGuess, nearPlaces, REMOTE_FEATURE_PROJECT_FILES, REMOTE_FILE_PATHS, watchPath, type ToolItems } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useComputers } from '../../state/computersStore.ts';
import { useFilePreview } from '../../state/filePreviewStore.ts';
import { callComputer } from '../computers/callComputer.ts';
import type { RemoteFileSession } from '../filePreview/remotePreview.ts';
import { useFileLinkActions } from './useFileLinkActions.tsx';
import { createPathResolver, fileUrl, type FileRef, type PathResolver } from './fileRefs.ts';

/** Looks paths up, on this computer or (`remote`) through the paired computer a session runs on. */
interface FileLinks {
  resolver: PathResolver;
  remote: RemoteFileSession | null;
}

const FileLinkContext = createContext<FileLinks | null>(null);

/** The session's folder, which a relative image in a reply (`ReplyImage`) is read from; null without one. */
export const SessionFolderContext = createContext<string | null>(null);

/** The paired computer a session runs on, which reads the images in its replies (never this one); null for a session here. */
export const ImageComputerContext = createContext<RemoteFileSession | null>(null);

/**
 * Lets the Markdown inside turn file paths into links that show in the file manager or open in the editor. Relative paths are
 * looked up from `cwd`, the session's folder, and then where its tools (`items`, the conversation) and its subagents worked. Without the engine
 * paths stay text.
 */
export function FileLinksProvider({ sessionId, cwd, items, children }: { sessionId: string; cwd: string | null; items: ToolItems; children: ReactNode }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  // Read when paths are looked up, so a new message doesn't start the resolver (and what it knows) over.
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const links = useMemo<FileLinks | null>(
    () =>
      client
        ? {
            resolver: createPathResolver((paths) => client.call('files.resolve', { cwd, paths, sessionId, near: nearPlaces(itemsRef.current) }).then((r) => r.paths), { isGuess: (path, found) => isGuess(cwd, path, found) }),
            remote: null,
          }
        : null,
    [client, cwd, sessionId],
  );
  return (
    <SessionFolderContext.Provider value={cwd}>
      <FileLinkContext.Provider value={links}>{children}</FileLinkContext.Provider>
    </SessionFolderContext.Provider>
  );
}

/**
 * The same for a session on a paired computer: that computer says which paths it would open (`files.resolve` of the
 * remote contract), and a link opens its file in the preview. From a computer that can't say (`REMOTE_FEATURE_PROJECT_FILES`)
 * paths stay text here: nothing on this computer is looked up for them.
 */
export function RemoteFileLinksProvider({ computerId, sessionId, children }: RemoteFileSession & { children: ReactNode }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const answers = useComputers((s) => s.status?.computers.find((c) => c.id === computerId)?.features.includes(REMOTE_FEATURE_PROJECT_FILES) ?? false);
  const links = useMemo<FileLinks | null>(
    () =>
      client && answers
        ? {
            resolver: createPathResolver((paths) => callComputer(client, computerId, 'files.resolve', { sessionId, paths }).then(({ opens }) => paths.map((path, i) => (opens[i] ? path : null))), { batchSize: REMOTE_FILE_PATHS }),
            remote: { computerId, sessionId },
          }
        : null,
    [client, answers, computerId, sessionId],
  );
  const computer = useMemo<RemoteFileSession>(() => ({ computerId, sessionId }), [computerId, sessionId]);
  return (
    <ImageComputerContext.Provider value={computer}>
      <FileLinkContext.Provider value={links}>{children}</FileLinkContext.Provider>
    </ImageComputerContext.Provider>
  );
}

/** Whether a paired computer says which paths open here (`RemoteFileLinksProvider`). */
export const useAsksComputer = (): boolean => Boolean(useContext(FileLinkContext)?.remote);

/** The path of the file `ref` names (absolute on this computer, as written for another one), or null while unknown or when there is none. */
function useResolvedPath(ref: FileRef | null): string | null {
  const resolver = useContext(FileLinkContext)?.resolver ?? null;
  const path = ref?.path ?? null;
  // Rows scroll in and out of the virtualised list: an answer we already have shows at once.
  const [resolved, setResolved] = useState(() => (resolver && path ? (resolver.peek(path) ?? null) : null));
  useEffect(() => {
    setResolved(resolver && path ? (resolver.peek(path) ?? null) : null);
    return resolver && path ? watchPath(resolver, path, setResolved) : undefined;
  }, [resolver, path]);
  return resolved;
}

/**
 * Inline code or a link in a reply that names a file: a link once the engine finds it, and  until then or
 * when it doesn't exist. A click shows the file in the file manager or opens it in the editor (at its line), as
 * Settings › Conversation says; Shift-click does the other, and the context menu has both.
 */
export function FileLink({ fileRef, fallback, children }: { fileRef: FileRef | null; fallback: ReactNode; children: ReactNode }) {
  const path = useResolvedPath(fileRef);
  const remote = useContext(FileLinkContext)?.remote ?? null;
  if (!path) return <>{fallback}</>;
  if (remote) {
    return (
      <RemoteFileLink path={path} remote={remote} line={fileRef?.line} endLine={fileRef?.endLine}>
        {children}
      </RemoteFileLink>
    );
  }
  return (
    <ResolvedFileLink path={path} line={fileRef?.line} endLine={fileRef?.endLine}>
      {children}
    </ResolvedFileLink>
  );
}

/** A file on a paired computer: a click opens it in the preview, read by that computer. Nothing on this computer is opened. */
export function RemoteFileLink({ path, remote, line, endLine, children }: { path: string; remote: RemoteFileSession; line?: number; endLine?: number; children: ReactNode }) {
  return (
    <a
      href={fileUrl(path)}
      className="text-link underline decoration-current/30 underline-offset-2 hover:decoration-current"
      data-tooltip="Preview"
      data-session-file-link={path}
      onClick={(event) => {
        event.preventDefault();
        useFilePreview.getState().openDialog(path, { ...remote, line, endLine });
      }}
    >
      {children}
    </a>
  );
}

function ResolvedFileLink({ path, line, endLine, children }: { path: string; line: number | undefined; endLine: number | undefined; children: ReactNode }) {
  const { action, tooltip, error, handlers, extras } = useFileLinkActions(path, line, endLine);
  return (
    <>
      <a
        href={fileUrl(path)}
        {...handlers}
        className={`underline decoration-current/30 underline-offset-2 hover:decoration-current ${error ? 'text-error' : 'text-link'}`}
        data-tooltip={error ?? tooltip}
        aria-description={tooltip}
        data-file-link={line ? `${path}:${line}` : path}
        data-file-link-action={action}
      >
        {children}
      </a>
      {extras}
    </>
  );
}
