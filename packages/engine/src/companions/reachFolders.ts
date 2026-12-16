import { existsSync, statSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import { isSameOrInside } from '@seshboard/protocol';

/**
 * The folders a companion reaches besides its projects (its reach "Its projects and these folders"): how one is
 * stored, which ones are too broad to add, and which folder a card's "Always allow" offers for a path outside. Pure
 * apart from `diskFolders`: the platform and home folder are parameters.
 */

const pathFor = (platform: string) => (platform === 'win32' ? win32 : posix);

/** A folder as stored: resolved (no `.` or `..`), without a trailing separator (but a drive's or the disk's root). */
export function normaliseFolder(folder: string, platform: string = process.platform): string {
  return pathFor(platform).resolve(folder.trim());
}

/** Whether a folder is a disk's root, the home folder or a folder above it: as a folder, Anywhere by another name. */
export function holdsEverything(folder: string, home: string, platform: string = process.platform): boolean {
  const path = pathFor(platform);
  const full = path.resolve(folder);
  return full === path.parse(full).root || (home !== '' && isSameOrInside(home, full));
}

/**
 * Folders in the home folder that hold many unrelated things: allowing one would be close to Anywhere. Relative to the
 * home folder, compared without case.
 */
const BROAD_IN_HOME = ['Desktop', 'Documents', 'Downloads', 'Library', 'Library/Application Support', 'Library/Caches', 'Library/Containers', 'Library/Group Containers', 'Library/Mobile Documents', 'Library/CloudStorage', 'Developer', 'Projects', 'Code', 'code', 'src', 'repos', 'git', 'GitHub', 'dev', 'workspace', 'Sites', 'Movies', 'Music', 'Pictures', 'Public', 'Applications', 'OneDrive', 'Dropbox', 'Google Drive', 'iCloud Drive', 'AppData', 'AppData/Local', 'AppData/Roaming', 'source', 'source/repos'];
/** The same outside the home folder: system folders a level deeper than the root that still hold everything. */
const BROAD_SYSTEM = ['/private/tmp', '/private/var', '/private/etc', '/var/folders', '/var/tmp', '/usr/local', '/usr/lib', '/usr/bin', '/usr/share', '/opt/homebrew', '/System/Library', '/Volumes'];

/**
 * Whether a folder is too broad to add to a companion's folders, by a card's "Always allow" or by hand: a disk's root,
 * the home folder or any folder above it, a folder right under the root (`/etc`, `/tmp`, `/Users`, `C:\Windows`), a
 * folder in the home folder that holds many unrelated things (`~/Documents`, `~/Developer`), a system folder that does
 * (`/usr/local`), or anything in a hidden folder at the top of the home folder (`~/.ssh`, `~/.aws`, `~/.config/gh`),
 * where logins and keys live.
 */
export function tooBroadFolder(folder: string, home: string, platform: string = process.platform): boolean {
  const path = pathFor(platform);
  const full = path.resolve(folder);
  if (holdsEverything(full, home, platform) || path.dirname(full) === path.parse(full).root) return true;
  const fold = (value: string) => (platform === 'win32' || platform === 'darwin' ? value.toLowerCase() : value);
  if (home && isSameOrInside(full, home)) {
    const rest = path.relative(home, full).split(path.sep);
    if (rest[0]?.startsWith('.')) return true;
    const relative = fold(rest.join('/'));
    return BROAD_IN_HOME.some((broad) => fold(broad) === relative);
  }
  if (platform === 'win32') return false;
  return BROAD_SYSTEM.some((broad) => fold(broad) === fold(full));
}

/** What `offerFolder` asks the disk: whether a path is a folder (null when it doesn't exist), and whether it holds `.git`. */
export interface FolderDisk {
  kind(path: string): 'folder' | 'file' | null;
  isRepoRoot(folder: string): boolean;
}

/** The disk as it is. */
export const diskFolders: FolderDisk = {
  kind: (path) => {
    const stat = statSync(path, { throwIfNoEntry: false });
    return stat ? (stat.isDirectory() ? 'folder' : 'file') : null;
  },
  // `.git` is a folder in a repository and a file in a worktree or submodule: both mark the root.
  isRepoRoot: (folder) => existsSync(pathFor(process.platform).join(folder, '.git')),
};

/**
 * The folder a card's "Always allow" offers for `outside`, a full path a companion's tool reached for, or null when
 * there is none it should offer:
 * 1. the path's own folder: the path when it is a folder, else the folder it is in (for a path that doesn't exist yet,
 *    such as a file to write, the nearest folder above it that does);
 * 2. widened to its git repository's root when it is in one, so one click covers the repository (unless that root is
 *    too broad, such as a home folder kept in git: then the folder of step 1);
 * 3. never one that is too broad (`tooBroadFolder`): then nothing is offered.
 */
export function offerFolder(outside: string, home: string, platform: string = process.platform, disk: FolderDisk = diskFolders): string | null {
  const path = pathFor(platform);
  let folder = path.resolve(outside);
  let kind = disk.kind(folder);
  while (kind === null && path.dirname(folder) !== folder) {
    folder = path.dirname(folder);
    kind = disk.kind(folder);
  }
  if (kind === 'file') folder = path.dirname(folder);
  for (let up = folder; ; up = path.dirname(up)) {
    if (disk.isRepoRoot(up)) {
      if (!tooBroadFolder(up, home, platform)) folder = up;
      break;
    }
    if (path.dirname(up) === up) break;
  }
  return tooBroadFolder(folder, home, platform) ? null : folder;
}
