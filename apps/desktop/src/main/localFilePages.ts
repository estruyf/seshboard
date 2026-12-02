import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { localFilePageParts, localFilePageUrl } from '@seshboard/protocol/client';

/**
 * Files on this computer in the browser (docs/browser.md, Files in the browser): the addresses main hands out
 * (`seshboard-file://<tag>/<path>`, `localFiles.ts`) and the check on every request a page makes on that scheme.
 *
 * A file opens with its folder's tag, an HMAC of the folder's path under a secret kept in the app's folder, so the
 * address is the same on every run (the page keeps its storage) and can't be made without the secret. A request is
 * served only when its tag is that of a folder the file is in, after symbolic links are followed: a page reaches its
 * own folder and what is under it, nothing above it and no other folder. Plain Node, no Electron, so tests cover it.
 */
export class LocalFilePages {
  constructor(private readonly secret: Buffer) {}

  /** A folder's tag: the first 32 hex characters of HMAC-SHA256(secret, folder). */
  tag(folder: string): string {
    return createHmac('sha256', this.secret).update(folder).digest('hex').slice(0, 32);
  }

  /**
   * The address of the file at `input` (absolute), with the tag of the folder it is in. A folder opens its
   * `index.html`. An error, in words for the agent and the address bar, when there is no such file.
   */
  async pageFor(input: string): Promise<{ url: string } | { error: string }> {
    if (!isAbsolute(input)) return { error: `“${input}” isn’t a full path to a file on this computer.` };
    let file = resolve(input);
    const found = await stat(file).catch(() => null);
    if (!found) return { error: `There is no file at ${file}.` };
    if (found.isDirectory()) {
      const index = join(file, 'index.html');
      if (!(await stat(index).catch(() => null))?.isFile()) return { error: `${file} is a folder without an index.html. Open a file in it.` };
      file = index;
    } else if (!found.isFile()) {
      return { error: `${file} isn’t a file.` };
    }
    return { url: localFilePageUrl(this.tag(dirname(file)), file) };
  }

  /**
   * The file a request on the scheme may read, or null: its tag must be that of a folder the file is in (checked
   * from its own folder up), and the file, with links followed, must still be inside that folder. A folder serves
   * its `index.html`.
   */
  async fileFor(url: string): Promise<string | null> {
    const parts = localFilePageParts(url);
    if (!parts || !isAbsolute(parts.path)) return null;
    const file = resolve(parts.path);
    const root = this.rootOf(file, parts.tag);
    if (!root) return null;
    const [realFile, realRoot] = await Promise.all([realpath(file).catch(() => null), realpath(root).catch(() => null)]);
    if (!realFile || !realRoot || !inside(realRoot, realFile)) return null;
    const found = await stat(realFile).catch(() => null);
    if (found?.isFile()) return realFile;
    if (!found?.isDirectory()) return null;
    const index = join(realFile, 'index.html');
    return (await stat(index).catch(() => null))?.isFile() ? index : null;
  }

  /** The folder of `file` (or one above it) whose tag is `tag`, or null. */
  private rootOf(file: string, tag: string): string | null {
    const wanted = Buffer.from(tag, 'hex');
    let folder = dirname(file);
    for (;;) {
      const mine = Buffer.from(this.tag(folder), 'hex');
      if (mine.length === wanted.length && timingSafeEqual(mine, wanted)) return folder;
      const up = dirname(folder);
      if (up === folder) return null;
      folder = up;
    }
  }
}

/** Whether `path` is `root` or inside it (both resolved, real paths). */
function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * The secret for the tags, from `file` (made the first time, readable by this user only). Kept, so a file's address
 * and its page's storage stay the same after a restart.
 */
export function localFilePagesSecret(file: string): Buffer {
  try {
    const text = readFileSync(file, 'utf8').trim();
    if (/^[0-9a-f]{64}$/.test(text)) return Buffer.from(text, 'hex');
  } catch {
    // Not made yet.
  }
  const secret = randomBytes(32);
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, secret.toString('hex'), { mode: 0o600 });
  } catch {
    // Without the file the secret lasts this run: addresses change after a restart, nothing else breaks.
  }
  return secret;
}
