import type { Contract, FilesTree, RpcClient } from '@seshboard/protocol/client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { callComputer } from '../computers/callComputer.ts';
import type { FilesThere } from '../computers/filesThere.ts';
import { awayCode } from '../filePreview/remotePreview.ts';
import { buildTree, openLazyFolders, type FileTreeNode, type FolderContents } from './fileTree.ts';

type Listing = Pick<FilesTree, 'files' | 'truncated'> & Partial<Pick<FilesTree, 'ignored' | 'closed'>>;

/** The project's files, cached per folder (and per switch) for this window so switching sessions or panels shows them at once. */
const listCache = new Map<string, Listing>();
const NONE: FolderContents = new Map();

/**
 * The Files panel's tree: the folder's files and, with `showIgnored`, the ignored files and the closed folders. A closed
 * folder's contents are read when it is opened, one level at a time. Read when the panel opens, again when `changes`
 * goes up (Claude adds or changes files) and when the window comes back, the open folders too. `there`: the folder of a
 * session on another computer, which never lists ignored files.
 */
export function useProjectTree(client: RpcClient<Contract> | null, cwd: string | null, options: { showIgnored: boolean; open: ReadonlySet<string>; changes: number; there?: FilesThere }) {
  const { showIgnored, open, changes, there } = options;
  const computerId = there?.computerId;
  const sessionId = there?.sessionId;
  const key = there ? `${computerId}:${sessionId}` : `${showIgnored ? 'all' : 'listed'}:${cwd}`;
  const [read, setRead] = useState<{ key: string; list: Listing } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [contents, setContents] = useState<{ key: string; folders: FolderContents }>({ key, folders: NONE });
  // The switch or the folder may have changed since: what belongs to the other one never shows.
  const list = read?.key === key ? read.list : (cwd !== null && listCache.get(key)) || null;
  const folders = contents.key === key ? contents.folders : NONE;

  const root = useMemo<FileTreeNode | null>(() => list && buildTree(list.files, list.closed ? { ignored: list.ignored ?? [], closed: list.closed, contents: folders } : undefined), [list, folders]);
  const now = useRef({ key, root, open });
  now.current = { key, root, open };

  const readFolder = useCallback(
    (path: string) => {
      if (!client || !cwd) return;
      const put = (value: FolderContents extends ReadonlyMap<string, infer V> ? V : never) =>
        setContents((c) => (now.current.key === key ? { key, folders: new Map(c.key === key ? c.folders : NONE).set(path, value) } : c));
      void client.call('files.folder', { cwd, path }).then(put, (e: unknown) => put({ failed: e instanceof Error ? e.message : String(e) }));
    },
    [client, cwd, key],
  );

  useEffect(() => {
    if (!client || cwd === null) return;
    let cancelled = false;
    const load = () => {
      const reading: Promise<Listing> = computerId && sessionId ? callComputer(client, computerId, 'files.list', { sessionId }) : client.call(showIgnored ? 'files.tree' : 'files.list', { cwd });
      void reading.then(
        (result) => {
          if (cancelled) return;
          listCache.set(key, result);
          setRead({ key, list: result });
          setError(null);
        },
        (e: unknown) => {
          // The list of a computer that can't be reached now stays: it is read again once that computer is back.
          if (cancelled || (computerId && listCache.has(key) && awayCode((e as { code?: unknown } | null)?.code))) return;
          setError(e instanceof Error ? e.message : String(e));
        },
      );
      // Open folders are read again and keep what they show until then; closed ones are read afresh when they open.
      const shown = new Set(now.current.root ? openLazyFolders(now.current.root, now.current.open).map((n) => n.path) : []);
      setContents((c) => (c.key === key ? { key, folders: new Map([...c.folders].filter(([path]) => shown.has(path))) } : c));
      for (const path of shown) readFolder(path);
    };
    load();
    window.addEventListener('focus', load);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', load);
    };
  }, [client, cwd, key, showIgnored, changes, readFolder, computerId, sessionId]);

  // A folder just opened (or open since last time) that nothing has read yet.
  useEffect(() => {
    if (!client || !root) return;
    const unread = openLazyFolders(root, open).filter((node) => node.lazy?.state === 'unread').map((node) => node.path);
    if (!unread.length) return;
    setContents((c) => {
      const next = new Map(c.key === key ? c.folders : NONE);
      for (const path of unread) next.set(path, 'loading');
      return { key, folders: next };
    });
    for (const path of unread) readFolder(path);
  }, [client, root, open, key, readFolder]);

  /** Forgets a folder that couldn't be read, so opening it again tries again. */
  const forget = useCallback(
    (path: string) =>
      setContents((c) => {
        const was = c.folders.get(path);
        if (typeof was !== 'object' || !('failed' in was)) return c;
        const next = new Map(c.folders);
        next.delete(path);
        return { ...c, folders: next };
      }),
    [],
  );

  return { root, truncated: list?.truncated ?? false, error, forget };
}
