/**
 * Files on this computer in the browser (docs/browser.md, Files in the browser). A file never loads as `file:`: main
 * serves it on its own scheme, `seshboard-file://<tag>/<path>`, where the tag is a keyed hash of a folder (made with a
 * secret only main holds) and the path is the file's absolute path. Main serves a file only when the tag is that of a
 * folder the file is in, so a page can reach its own folder (relative scripts, styles, pictures) but never guess the
 * address of a file elsewhere. Each folder is its own origin, the same on every run, so a page's storage stays.
 * Plain TypeScript, no `node:` imports: shared by main, the renderer and the tests.
 */

/** The scheme main serves files on. */
export const LOCAL_FILE_SCHEME = 'seshboard-file';

/** A folder's tag: 32 lowercase hex characters (the first half of an HMAC-SHA256). */
const TAG = /^[0-9a-f]{32}$/;

/** `C:\…` or `C:/…`, and the same after the slash a URL's path starts with (`/C:/…`). */
const DRIVE = /^[A-Za-z]:[\\/]/;
const URL_DRIVE = /^\/[A-Za-z]:\//;

/**
 * The address of the file at `path` (absolute, either separator) in the folder whose tag is `tag`: each segment encoded,
 * so `#`, `?`, `%` and spaces in names survive. A Windows path keeps its drive as the first segment (`/C:/…`).
 */
export function localFilePageUrl(tag: string, path: string): string {
  const segments = path.replace(/\\/g, '/').split('/').filter((segment, i) => segment !== '' || i === 0);
  const encoded = segments.map((segment, i) => (i === 0 && /^[A-Za-z]:$/.test(segment) ? segment : encodeURIComponent(segment)));
  const joined = encoded.join('/');
  return `${LOCAL_FILE_SCHEME}://${tag}${joined.startsWith('/') ? '' : '/'}${joined}`;
}

/** Whether `url` is a file page's address: the scheme, a well-formed tag and a path. */
export function isLocalFilePage(url: string | null | undefined): url is string {
  return typeof url === 'string' && localFilePageParts(url) !== null;
}

/**
 * A file page's tag and the file's path, as this platform's main reads it: `C:\a\b.html` for a drive path (backslashes,
 * as Windows writes them), `/Users/a/b.html` otherwise. Null for any other address, or a path with a `..` segment left.
 */
export function localFilePageParts(url: string): { tag: string; path: string } | null {
  if (!url.toLowerCase().startsWith(`${LOCAL_FILE_SCHEME}://`)) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const tag = parsed.hostname.toLowerCase();
  if (!TAG.test(tag) || parsed.username || parsed.password || parsed.port) return null;
  let raw: string;
  try {
    raw = decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }
  if (!raw.startsWith('/') || raw.split('/').some((segment) => segment === '..' || segment === '.') || raw.includes('\0')) return null;
  const path = URL_DRIVE.test(raw) ? raw.slice(1).replace(/\//g, '\\') : raw;
  return { tag, path };
}

/** A file page's file as a `file:` address (`file:///C:/a/b.html`), for copying and the system browser. Null for any other address. */
export function localFilePageAddress(url: string): string | null {
  const parts = localFilePageParts(url);
  return parts ? fileUrlOf(parts.path) : null;
}

/** `file:///C:/a%20b/c.html` for `C:\a b\c.html`, `file:///Users/a/c.html` for `/Users/a/c.html`. */
export function fileUrlOf(path: string): string {
  const forward = path.replace(/\\/g, '/');
  const encoded = forward.split('/').map((segment, i) => (i === 0 && /^[A-Za-z]:$/.test(segment) ? segment : encodeURIComponent(segment))).join('/');
  return `file://${encoded.startsWith('/') ? '' : '/'}${encoded}`;
}

/**
 * The absolute path typed in the address bar or given to the agent's `open`, or null when it isn't one: a `file:`
 * address (`file:///C:/a/b.html`, `file:///Users/a/b.html`), a drive path (`C:\a\b.html`, `C:/a/b.html`) or a POSIX
 * path (`/Users/a/b.html`). Surrounding quotes go, as a path copied from Explorer has them. A network path
 * (`\\server\share`, `file://server/share`) is not one. Main checks the file is there.
 */
export function localFileInput(text: string): string | null {
  const typed = text.trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1').trim();
  if (!typed) return null;
  if (/^file:/i.test(typed)) {
    let parsed: URL;
    try {
      parsed = new URL(typed);
    } catch {
      return null;
    }
    if (parsed.hostname && parsed.hostname.toLowerCase() !== 'localhost') return null;
    let raw: string;
    try {
      raw = decodeURIComponent(parsed.pathname);
    } catch {
      return null;
    }
    if (raw.includes('\0')) return null;
    return URL_DRIVE.test(raw) ? raw.slice(1).replace(/\//g, '\\') : raw.startsWith('/') ? raw : null;
  }
  if (DRIVE.test(typed)) return typed.replace(/\//g, '\\');
  if (typed.startsWith('/') && !typed.startsWith('//')) return typed;
  return null;
}

/**
 * Files a link offers to open in a browser (Seshboard's, or the system's): pages, pictures and plain documents a browser
 * shows itself. Never a program or a script the system would run when it opens it (`.bat`, `.exe`, `.command`).
 */
const BROWSER_FILE_EXTENSIONS = new Set(['.html', '.htm', '.xhtml', '.svg', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.bmp', '.ico']);

/** Whether a file link offers to open `path` in a browser: by the extension of its last segment, without case. */
export function opensInBrowser(path: string): boolean {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 && BROWSER_FILE_EXTENSIONS.has(name.slice(dot).toLowerCase());
}
