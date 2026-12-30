/**
 * The web preview: a session's running dev server, shown in a `<webview>` beside the conversation. Only local
 * addresses load there; anything else (an outside link, `window.open`, a sign-in redirect) opens in the browser.
 * Plain TypeScript, for the engine (which finds the addresses in a command's output), main (which checks every
 * navigation) and the renderer (the address bar).
 */

import { isLocalFilePage, localFilePageAddress, localFilePageParts } from './localFiles.ts';

/**
 * The page's own storage, never the app's: it can't read Seshboard's, and sign-ins last between runs. One for all
 * projects, as a browser has.
 */
export const WEB_PREVIEW_PARTITION = 'persist:web-preview';

/**
 * A browser profile's partition (docs/browser.md, Browser profiles): its own cookies, storage and cache, apart from
 * every other profile's. The built-in Default profile (null) is `WEB_PREVIEW_PARTITION`, so its sign-ins stay.
 */
export const browserProfilePartition = (profileId: string | null | undefined): string => (profileId ? `persist:browser-${profileId}` : WEB_PREVIEW_PARTITION);

/** A browser profile's partition as main accepts it: `persist:browser-` and a lowercase UUID, nothing else. */
const PROFILE_PARTITION = /^persist:browser-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A canvas's partition (docs/canvases.md): one per project and canvas, from a hash the engine makes, so main needs no database. */
export const canvasPartition = (hash: string): string => `persist:canvas-${hash}`;

const CANVAS_PARTITION = /^persist:canvas-[0-9a-f]{32}$/;

/**
 * The partition of a canvas that runs on another computer: one per computer and canvas, apart from the canvases of this
 * one. Main lets its page reach that canvas and the web, and no other address on this computer or its network.
 */
export const remoteCanvasPartition = (hash: string): string => `persist:remote-canvas-${hash}`;

const REMOTE_CANVAS_PARTITION = /^persist:remote-canvas-[0-9a-f]{32}$/;

/** Whether this is exactly the partition of a canvas on another computer. */
export function isRemoteCanvasPartition(partition: unknown): partition is string {
  return typeof partition === 'string' && REMOTE_CANVAS_PARTITION.test(partition);
}

/** Whether this is exactly a canvas's partition. Its page stays on this computer, whatever the browser's settings. */
export function isCanvasPartition(partition: unknown): partition is string {
  return typeof partition === 'string' && CANVAS_PARTITION.test(partition);
}

/** Whether a page may use this partition: the Default profile's, or exactly a browser profile's. */
export function isBrowserPartition(partition: unknown): partition is string {
  return partition === WEB_PREVIEW_PARTITION || (typeof partition === 'string' && PROFILE_PARTITION.test(partition));
}

/** Whether this is an extra browser profile's partition (not the Default one). */
export const isProfilePartition = (partition: unknown): partition is string => typeof partition === 'string' && PROFILE_PARTITION.test(partition);

/** The phone width the toolbar's toggle shows the page at. */
export const WEB_PREVIEW_PHONE_WIDTH = 390;

/** Hosts that are this computer. `0.0.0.0` and `[::]` (a server listening on every interface) become `localhost`. */
const isLocalHost = (host: string) => host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '[::1]';
const ANY_INTERFACE = new Set(['0.0.0.0', '[::]']);

/**
 * `url` as the preview loads it, or null when it may not: http(s) to `localhost`, `*.localhost`, `127.0.0.1` or
 * `[::1]`, with `0.0.0.0` turned into `localhost`. Main uses it for every navigation, redirect and new window.
 */
export function localPreviewUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  // Credentials in the address would let `localhost@evil.example` read as local to a person; refuse them.
  if (parsed.username || parsed.password) return null;
  if (ANY_INTERFACE.has(parsed.hostname)) parsed.hostname = 'localhost';
  return isLocalHost(parsed.hostname.toLowerCase()) ? parsed.href : null;
}

/**
 * `url` as the browser (Settings › General › Enable browser) loads it, or null when it may not: http(s) to any
 * host, without credentials in the address, and a file page main serves (`seshboard-file:`, see `localFiles.ts`), whose
 * tag only main can make. Everything else (`file:`, `javascript:`, `data:`, an app's own scheme) never loads in the page.
 */
export function webPageUrl(url: string): string | null {
  if (isLocalFilePage(url)) return url;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  // `github.com@evil.example` would read as GitHub to a person; refuse it.
  if (parsed.username || parsed.password) return null;
  return parsed.href;
}

/**
 * Schemes that never leave the page for the system either: they reach this computer's files or run code
 * (`search-ms:` and `ms-msdt:` were both ways in on Windows). Any other scheme is an app's link (`vscode:`, `slack:`).
 */
const BLOCKED_SCHEMES = new Set([
  'file', 'javascript', 'data', 'blob', 'about', 'chrome', 'chrome-extension', 'devtools', 'view-source', 'filesystem',
  'ws', 'wss', 'ftp', 'smb', 'afp', 'nfs', 'jar', 'search-ms', 'search', 'ms-msdt', 'ms-officecmd', 'ms-cxh', 'ms-cxh-full',
  'shell', 'res', 'its', 'mk', 'ms-its', 'hcp', 'help', 'vbscript', 'x-apple-systempreferences', 'applescript',
]);

/** An app's link the system may open (`vscode:`, `slack:`, `mailto:`), or false for anything else. */
export function externalSchemeAllowed(url: string): boolean {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url.trim())?.[1]?.toLowerCase();
  return !!scheme && scheme !== 'http' && scheme !== 'https' && !BLOCKED_SCHEMES.has(scheme) && url.length <= 2048;
}

/** Where a navigation in the browser goes: it stays in the page, opens with the system (an app's link), or goes nowhere. */
export function browserNavigation(url: string): 'stay' | 'system' | 'block' {
  if (webPageUrl(url)) return 'stay';
  return externalSchemeAllowed(url) ? 'system' : 'block';
}

/** Hosts the address bar reaches over http: this computer's own names. Every other host gets https. */
const LOCAL_NAME = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|[^/:?#]+\.localhost)(:\d+)?([/?#]|$)/i;

/**
 * What was typed in the address bar: `5173` and `:5173` are a port on localhost. With `anyHost` off (the web preview),
 * a bare `localhost:3000/docs` gets `http://` and only local addresses load. With it on (the browser), a bare host gets
 * `https://` (`localhost` and `*.localhost` get `http://`) and any web address loads; text with a space or without a
 * dot is not an address (the address bar doesn't search). Null for anything that won't load.
 */
export function addressBarUrl(input: string, options: { anyHost?: boolean } = {}): string | null {
  const text = input.trim();
  if (!text) return null;
  const port = /^:?(\d{1,5})(\/.*)?$/.exec(text);
  if (port) return Number(port[1]) > 0 && Number(port[1]) < 65536 ? localPreviewUrl(`http://localhost:${port[1]}${port[2] ?? '/'}`) : null;
  if (!options.anyHost) return localPreviewUrl(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`);
  if (/\s/.test(text)) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return webPageUrl(text);
  if (LOCAL_NAME.test(text)) return localPreviewUrl(`http://${text}`);
  const host = text.split(/[/?#]/)[0]!.replace(/:\d+$/, '');
  if (!host.includes('.') || host.startsWith('.') || host.endsWith('.')) return null;
  return webPageUrl(`https://${text}`);
}

/** An address as the toolbar and the offers show it: no scheme, no trailing slash on the root; a file page as its file's path. */
export function shortUrl(url: string): string {
  const file = localFilePageParts(url);
  if (file) return file.path;
  return url.replace(/^https?:\/\//, '').replace(/^([^/?#]+)\/$/, '$1');
}

/**
 * What a copy from the address bar puts on the clipboard, as a browser does: a selection from the start of the short
 * address gets its scheme back (the whole of it, the full address), so other apps see a link. Null: copy the selection
 * as it is (typed text, or a part from the middle).
 */
export function copiedAddress(url: string, shown: string, start: number, end: number): string | null {
  // A file page's path is what it shows; all of it copies as its `file:` address, never the scheme main serves it on.
  if (isLocalFilePage(url)) return start === 0 && end >= shown.length && shown === shortUrl(url) ? localFilePageAddress(url) : null;
  if (start !== 0 || end <= start || shown !== shortUrl(url)) return null;
  if (end >= shown.length) return url;
  const scheme = /^https?:\/\//.exec(url)?.[0];
  return scheme ? scheme + shown.slice(0, end) : null;
}

/** Chromium's error names for a failed load in plain words; anything else keeps Chromium's. */
const LOAD_ERRORS: Record<string, string> = {
  ERR_NAME_NOT_RESOLVED: "The site's address can't be found.",
  ERR_INTERNET_DISCONNECTED: 'This computer is offline.',
  ERR_CONNECTION_REFUSED: 'Nothing answered at this address.',
  ERR_CONNECTION_RESET: 'The connection was reset.',
  ERR_CONNECTION_TIMED_OUT: 'The site took too long to answer.',
  ERR_TIMED_OUT: 'The site took too long to answer.',
  ERR_ADDRESS_UNREACHABLE: "This address can't be reached.",
  ERR_CERT_AUTHORITY_INVALID: "The site's certificate isn't trusted.",
  ERR_CERT_COMMON_NAME_INVALID: "The site's certificate is for another address.",
  ERR_CERT_DATE_INVALID: "The site's certificate has expired.",
  ERR_SSL_PROTOCOL_ERROR: "A secure connection couldn't be made.",
  ERR_TOO_MANY_REDIRECTS: 'The site redirects in a loop.',
  ERR_BLOCKED_BY_RESPONSE: 'The site refuses to be shown inside another app.',
};
export const loadErrorText = (description: string): string => LOAD_ERRORS[description.trim()] ?? (description || 'The page could not load.');
