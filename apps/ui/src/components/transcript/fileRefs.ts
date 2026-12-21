import { defaultUrlTransform } from 'react-markdown';
import { LOCAL_FILE } from '@seshboard/protocol/client';

// The shapes of a path and the look-ups are shared with the remote app (packages/protocol/src/fileRefs.ts).
export { createPathResolver, fileRefFromHref, MISSING_TTL_MS, parseFileRef, type FileRef, type PathResolver } from '@seshboard/protocol/client';

/** `C:\` or `C:/` at the start: a Windows drive path, whose colon is not a line number. */
const DRIVE = /^[A-Za-z]:[\\/]/;

/**
 * A local path as a `file:` link: `/a b.ts` is `file:///a%20b.ts`, `C:\a.ts` is `file:///C:/a.ts`. `?` and `#` are
 * escaped too (`encodeURI` leaves them), as in a file name they would start a query or a fragment.
 */
export function fileUrl(path: string): string {
  const drive = /^[A-Za-z]:[\\/]/.test(path);
  return `file://${encodeURI(drive ? `/${path.replace(/\\/g, '/')}` : path).replace(/\?/g, '%3F').replace(/#/g, '%23')}`;
}

/** A tab or a line break is dropped from an address by a browser, so `/<tab>/host/x.png` would be `//host/x.png`. */
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * Whether an image's address is a file of this computer: `/Users/me/a.png` (one slash, not two), `C:/a.png`, `C:\a.png`,
 * `file:///a.png` or `file:///C:/a.png`. Never `//host/…`, `\\host\…`, `file://host/…` or a path under `/net/` (some Linux
 * setups mount remote hosts there). The address is also checked decoded, so `%5C%5Chost` or `%2F%2Fhost` don't make a share of
 * it, a drive's colon is followed by one separator, not two, and a control character (a browser drops tabs and line breaks) is no address.
 */
export function isLocalImage(url: string): boolean {
  if (CONTROL.test(url)) return false;
  let decoded: string;
  try {
    decoded = decodeURIComponent(url);
  } catch {
    return false;
  }
  if (CONTROL.test(decoded)) return false;
  return [url, decoded].every((value) => {
    // After `file://` the path starts with its own slash: `/a.png`, or `/C:/a.png` for a drive.
    const path = /^file:\/\/\//i.test(value) ? value.slice('file://'.length) : value;
    if (/^\/net(?:\/|$)/i.test(path)) return false;
    return /^\/(?![\\/])/.test(path) || /^\/?[A-Za-z]:[\\/](?![\\/])/.test(path);
  });
}

/**
 * Whether an image's address is a relative path (`docs/shot.png`, `../shot.png`), which `ReplyImage` reads from the session's
 * folder. Checked decoded too, as in `isLocalImage`, so `%5C%5Chost` is not one.
 */
export function isRelativeImage(url: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(url);
  } catch {
    return false;
  }
  return [url, decoded].every((value) => value !== '' && !CONTROL.test(value) && !/^[\\/?#]/.test(value) && !/^[a-z][a-z\d+.-]*:/i.test(value));
}

/**
 * The `urlTransform` of the Markdown in replies and previewed files. react-markdown's default empties every link whose
 * protocol it doesn't know: `file:///…`, and on Windows a drive path too (`C:/a.ts` reads as the protocol `C:`). Such a
 * link points nowhere and a click does nothing, so a link (`href`) to a file on this computer is kept, to become a file
 * link; everything else gets the default. An image (`src`) is kept only as an absolute `http(s)://` address, a path on this computer (`isLocalImage`) or a relative one (`isRelativeImage`): on
 * Windows a picture on a share connects to that server, whether written `file://host/x.png`, protocol-relative (`//host/x.png`) or with backslashes (`\\host\x.png`). A kept link is never followed as it is: a file link opens through the
 * engine, on a click, and the main process refuses to open any window that isn't http(s).
 */
export function fileUrlTransform(url: string, key?: string): string {
  if (key === 'src') return /^https?:\/\//i.test(url) ? defaultUrlTransform(url) : isLocalImage(url) || isRelativeImage(url) ? url : '';
  return key === 'href' && (LOCAL_FILE.test(url) || DRIVE.test(url)) ? url : defaultUrlTransform(url);
}
