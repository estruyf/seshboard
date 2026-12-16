import { chmodSync, lstatSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Deletes a folder and everything in it, read-only files too. Git marks the objects of a clone read-only, and on Windows
 * Electron's `rmSync` refuses those with EPERM (plain Node's deletes them, so a unit test there doesn't show it): make
 * the files writable, then try once more. `remove` is for the tests.
 */
export function removeTree(dir: string, remove: (dir: string) => void = (path) => rmSync(path, { recursive: true, force: true })): void {
  try {
    remove(dir);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'EPERM' && code !== 'EACCES') throw error;
    makeWritable(dir);
    remove(dir);
  }
}

/** Never through a link: what it points to is not ours. */
function makeWritable(path: string): void {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat || stat.isSymbolicLink()) return;
  if (!stat.isDirectory()) return chmodSync(path, 0o666);
  for (const name of readdirSync(path)) makeWritable(join(path, name));
}
