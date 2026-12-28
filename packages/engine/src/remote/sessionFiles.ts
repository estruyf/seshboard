import { lstat, realpath } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { expandHome, isLocalAbsolutePath, RpcError, sessionFileKind, type TranscriptMessage } from '@seshboard/protocol';
import { isOtherText } from '../system/filePreview.ts';
import { usuallySecret } from '../system/secretFiles.ts';
import { projectFiles } from './projectFiles.ts';

/**
 * Which files another device may preview from a session (`files.read`, `files.image` and `files.resolve` in the remote
 * contract). A path from a phone or another computer is never trusted, and a path Claude only names in a reply proves
 * nothing (a web page or a file it read can make it name any path), so only three kinds of file pass:
 *
 * - one of the session's project, inside the session's own folder, that git doesn't ignore and that doesn't usually hold
 *   secrets (`projectFiles.ts`);
 * - one Claude wrote with the Write tool in this session, and that call did not fail;
 * - one in this session's own scratchpad, `<temp>/claude-<user>/<project>/<session id>/scratchpad/…`.
 *
 * Anything else is NOT_FOUND, with the same words whether it exists or not, so a device learns nothing about the disk.
 */

/** The answer to every path a device may not read, missing or not. */
export const notShared = () => new RpcError('NOT_FOUND', 'That file is gone, or it can’t be opened from another device');

/** The paths Write calls of the transcript wrote, resolved: a call without a result yet, or with an error, wrote nothing. */
export function writtenPaths(messages: readonly TranscriptMessage[]): Set<string> {
  const writes = new Map<string, string>();
  const done = new Set<string>();
  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type === 'tool_use' && block.name === 'Write') {
        const path = (block.input as { file_path?: unknown } | null)?.file_path;
        if (typeof path === 'string' && isAbsolute(path)) writes.set(block.id, resolve(path));
      } else if (block.type === 'tool_result' && !block.isError) {
        done.add(block.toolUseId);
      }
    }
  }
  return new Set([...writes].filter(([id]) => done.has(id)).map(([, path]) => path));
}

/**
 * Whether `real` (a path with its links resolved) is a file inside the scratchpad of `sessionId` under one of `roots`
 * (the temp folders, resolved too). Claude Code names the folder after the session, so another session's never passes.
 */
export function inScratchpad(real: string, sessionId: string, roots: readonly string[]): boolean {
  return roots.some((root) => {
    const rest = relative(root, real);
    if (!rest || rest.startsWith('..') || isAbsolute(rest)) return false;
    const parts = rest.split(sep);
    // claude-<user>, the project's folder, the session's id, "scratchpad", and at least the file itself.
    return parts.length >= 5 && /^claude-[\w.-]+$/.test(parts[0]!) && parts[2] === sessionId && parts[3] === 'scratchpad';
  });
}

/** A session's folder from the top of its checkout (git's, with links resolved), with `/`; null when it isn't inside. */
export async function folderIn(top: string, folder: string | null): Promise<string | null> {
  const real = folder && top ? await realpath(folder).catch(() => null) : null;
  const rest = real === null ? null : relative(top, real);
  return rest === null || rest.split(sep)[0] === '..' || isAbsolute(rest) ? null : rest.split(sep).join('/');
}

/** A changed file on disk as it is now, to see later whether it was written since: its size and time, `-` when it is gone. */
export const fileStamp = (root: string, path: string): Promise<string> => lstat(join(root, path)).then((stat) => `${stat.size}:${stat.mtimeMs}`, () => '-');

/** The temp folders Claude Code keeps scratchpads in, with their links resolved (`/tmp` is `/private/tmp` on a Mac). */
export async function scratchpadRoots(): Promise<string[]> {
  const candidates = process.platform === 'win32' ? [tmpdir()] : ['/tmp', tmpdir()];
  const roots = await Promise.all(candidates.map((path) => realpath(path).catch(() => null)));
  return [...new Set(roots.filter((root): root is string => root !== null))];
}

/** A file a device may have: where to read it, and whether the session made it or it is the project's. */
export interface SharedFile {
  file: string;
  from: 'session' | 'project';
}

/** The session a device asks about. */
export interface SessionOfFiles {
  id: string;
  /** Where it works: its project's folder, or its worktree. Null when it has none. */
  folder: string | null;
  transcript(): Promise<readonly TranscriptMessage[]>;
  scratchpadRoots(): Promise<readonly string[]>;
  /** The home folder; tests pass their own. */
  home?: string;
}

/**
 * The file at `path` if the session made it (see above), or null. A link is refused even when Claude wrote the path: a
 * later command could swap the file for a link to anything on the disk.
 */
async function madeFile(asked: string, sessionId: string, written: ReadonlySet<string>, roots: readonly string[]): Promise<string | null> {
  const own = written.has(asked);
  // On Windows, looking at `\\server\share\…` connects to that server and sends it the user's Windows login.
  if (!own && !isLocalAbsolutePath(asked, process.platform)) return null;
  try {
    if (!(await lstat(asked)).isFile()) return null;
    return own || inScratchpad(await realpath(asked), sessionId, roots) ? asked : null;
  } catch {
    return null;
  }
}

/**
 * For each of `paths` (absolute, `~/…` or from the session's folder), the file a device may have, or null. A null never
 * says whether the file is missing or refused.
 */
export async function sessionFiles(paths: readonly string[], session: SessionOfFiles): Promise<Array<SharedFile | null>> {
  const home = session.home ?? homedir();
  const project = await projectFiles(paths, session.folder, home);
  if (project.every((file) => file !== null)) return project.map((file) => ({ file: file!, from: 'project' }));
  const [messages, roots] = await Promise.all([session.transcript(), session.scratchpadRoots()]);
  const written = writtenPaths(messages);
  return Promise.all(
    paths.map(async (path, i) => {
      if (project[i]) return { file: project[i], from: 'project' };
      const full = expandHome(path, home);
      if (path.includes('\0') || (!isAbsolute(full) && !session.folder)) return null;
      const made = await madeFile(isAbsolute(full) ? resolve(full) : resolve(session.folder!, full), session.id, written, roots);
      return made ? { file: made, from: 'session' } : null;
    }),
  );
}

/** Whether a device gets this file's plain text (`text`, of a type `previewKind` doesn't know): never an `.env` or a key the session wrote. */
export const sharesText = ({ file, from }: SharedFile): boolean => from === 'project' || !usuallySecret(file);

/** Whether `files.read` or `files.image` opens the file: an image, a type that previews, or other text. */
export async function opensThere(shared: SharedFile): Promise<boolean> {
  if (sessionFileKind(shared.file)) return true;
  return sharesText(shared) && (await isOtherText(shared.file).catch(() => false));
}
