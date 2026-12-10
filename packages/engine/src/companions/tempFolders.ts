import { realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { posix, win32 } from 'node:path';
import { isLocalAbsolutePath, isSameOrInside } from '@seshboard/protocol';

/**
 * The system's temporary folders, which a companion always reaches whatever its Reach says: a build log in `/tmp` or a
 * `mktemp` file reaches no other project. `folders` are this computer's own (`$TMPDIR`, `%TEMP%`, `os.tmpdir()` and
 * their real paths); `/tmp`, `/private/tmp` and macOS's `/var/folders/…/T` count on every POSIX platform without them.
 * `realpath` follows symlinks, so a link in `/tmp` to another project doesn't count as the temporary folder.
 */
export interface TempScope {
  folders: readonly string[];
  realpath?(path: string): string;
}

/** The temporary folders every POSIX platform has. */
const POSIX_TEMP = ['/tmp', '/private/tmp'];
/** macOS's per-user temporary folder (`$TMPDIR`), under `/var` or its real path `/private/var`. */
const MAC_TEMP = /^(?:\/private)?\/var\/folders\/[^/]+\/[^/]+\/T(?:\/|$)/;

/** Whether a full, resolved path is in a temporary folder by its name alone. */
function namedTemp(full: string, platform: string, folders: readonly string[]): boolean {
  if (platform !== 'win32' && (POSIX_TEMP.some((dir) => isSameOrInside(full, dir)) || MAC_TEMP.test(full))) return true;
  return folders.some((dir) => isSameOrInside(full, dir));
}

/**
 * Whether a full, resolved path (no `..` left) is in one of the system's temporary folders, and still is once its
 * symlinks are followed (or then lands in a folder `alsoInside` accepts, such as its projects). Pure but for `realpath`.
 */
export function inTempFolder(full: string, platform: string, temp: TempScope, alsoInside: (path: string) => boolean = () => false): boolean {
  if (!namedTemp(full, platform, temp.folders)) return false;
  if (!temp.realpath) return true;
  const real = temp.realpath(full);
  return real === full || namedTemp(real, platform, temp.folders) || alsoInside(real);
}

/**
 * This computer's temporary folders from its environment (`TMPDIR`, or `TEMP` and `TMP` on Windows) and `os.tmpdir()`,
 * with their real paths. A value that isn't an absolute path, or is a drive or the root, the home folder or a folder
 * above it, is left out: a mistaken `TMPDIR=/` must not open the whole disk. Pure: everything is a parameter.
 */
export function tempFoldersFor(platform: string, env: Record<string, string | undefined>, osTemp: string, home: string, realpath: (path: string) => string = (p) => p): string[] {
  const path = platform === 'win32' ? win32 : posix;
  const names = platform === 'win32' ? [env.TEMP, env.TMP] : [env.TMPDIR];
  const found = new Set<string>();
  for (const value of [...names, osTemp]) {
    if (!value || !isLocalAbsolutePath(value, platform)) continue;
    const full = path.resolve(value);
    for (const dir of [full, realpath(full)]) {
      if (path.dirname(dir) === dir || (home && isSameOrInside(home, dir))) continue;
      found.add(dir);
    }
  }
  return [...found];
}

/** `path` with its symlinks followed, as far as it exists: a file not written yet keeps the rest of its name. */
export function realpathNear(path: string, platform: string = process.platform, real: (path: string) => string = realpathSync.native): string {
  const p = platform === 'win32' ? win32 : posix;
  const rest: string[] = [];
  let head = path;
  for (;;) {
    try {
      return rest.length ? p.join(real(head), ...[...rest].reverse()) : real(head);
    } catch {
      const parent = p.dirname(head);
      if (parent === head) return path;
      rest.push(p.basename(head));
      head = parent;
    }
  }
}

let systemScope: TempScope | null = null;

/** This computer's temporary folders, read once. */
export function systemTempScope(): TempScope {
  systemScope ??= {
    folders: tempFoldersFor(process.platform, process.env, tmpdir(), homedir(), (p) => realpathNear(p)),
    realpath: (p) => realpathNear(p),
  };
  return systemScope;
}
