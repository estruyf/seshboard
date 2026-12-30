import { browserNavigation, externalSchemeAllowed, isBrowserPartition, isCanvasPartition, isProfilePartition, isRemoteCanvasPartition, localPreviewUrl, webPageUrl, type BrowserProfileReset } from '@seshboard/protocol/client';

/**
 * What main does with a key typed in the web preview's page: hand it to the app (`forward`), reload the page, or go
 * back or ahead in the page's own history (`back`, `ahead`).
 */
export type PreviewKeyAction = 'forward' | 'reload' | 'hard-reload' | 'back' | 'ahead' | 'swallow' | null;

/** The slice of Electron's `Input` the rules read. */
export interface PreviewKeyInput {
  type: string;
  key: string;
  meta: boolean;
  control: boolean;
  alt: boolean;
  shift: boolean;
  /** The physical key (`KeyV`), for Paste and Match Style, whose `key` Option changes. */
  code?: string;
  /** Typing through an input method (IME): its keys are the page's. */
  isComposing?: boolean;
  /** The key held down. */
  isAutoRepeat?: boolean;
}

/**
 * The page's own editing keys, as T3 Code lists them: copy, cut, paste, select all, undo and redo, ⇧ for redo and
 * Paste and Match Style (⌥⇧⌘V on a Mac, Ctrl+⇧V elsewhere), and Ctrl+Y for redo on Windows only. Any other ⇧ or ⌥
 * combination is the app's (⌘⇧A, ⌘⇧C).
 */
export function isEditingKey(input: PreviewKeyInput, platform: NodeJS.Platform): boolean {
  const mac = platform === 'darwin';
  if (mac ? !input.meta || input.control : !input.control || input.meta) return false;
  const key = input.key.toLowerCase();
  // Option changes the key Paste and Match Style gives on a Mac (to ◊).
  if (mac && input.alt && input.shift && input.code === 'KeyV') return true;
  if (key === 'v' && input.shift) return input.alt === mac;
  if (input.alt) return false;
  if (key === 'z') return !input.shift || platform !== 'win32';
  if (input.shift) return false;
  return key === 'a' || key === 'c' || key === 'v' || key === 'x' || (key === 'y' && platform === 'win32');
}

/** AltGr on Windows and Linux arrives as Ctrl+Alt: with it a symbol (`@`, `{`, `\`) or a dead key is typed, not a shortcut. */
export function isAltGrCharacter(input: PreviewKeyInput, platform: NodeJS.Platform): boolean {
  return platform !== 'darwin' && input.control && input.alt && /^(?:[^a-zA-Z0-9]|Dead)$/u.test(input.key);
}

/**
 * A key typed in the page: ⌘R (Ctrl+R) reloads the page rather than the app and ⌘⇧R (Ctrl+Shift+R) skips its cache, other ⌘ (Ctrl) keys are the app's
 * shortcuts and go to it (⌘T, ⌘W and ⌘L among them, for the tabs), and everything else, editing keys included, stays
 * the page's. With the browser on, ⌘[ and ⌘] go back and ahead in the page.
 */
/** Keys whose `KeyboardEvent.key` differs from the name `sendInputEvent` takes. */
const KEY_CODES: Record<string, string> = {
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ' ': 'Space',
  Enter: 'Return',
};
/** Named keys passed on as they are. */
const NAMED_KEYS = new Set(['Backspace', 'Delete', 'Tab', 'Escape', 'Home', 'End', 'PageUp', 'PageDown', 'Insert']);

/**
 * A key typed in a page whose keys go to the window (the window took the focus from it, see `webPreview.ts`): the
 * events `sendInputEvent` takes for it there, a key down or up, and with a printable key down the character it types.
 * Null for a key with no such event (a modifier alone, a function key).
 */
export function keyForWindow(input: PreviewKeyInput): { type: 'keyDown' | 'keyUp'; keyCode: string; char: string | null; modifiers: Array<'shift' | 'control' | 'alt' | 'meta'> } | null {
  if (input.type !== 'keyDown' && input.type !== 'keyUp') return null;
  const keyCode = KEY_CODES[input.key] ?? (NAMED_KEYS.has(input.key) || [...input.key].length === 1 ? input.key : null);
  if (!keyCode) return null;
  const modifiers = [...(input.shift ? (['shift'] as const) : []), ...(input.control ? (['control'] as const) : []), ...(input.alt ? (['alt'] as const) : []), ...(input.meta ? (['meta'] as const) : [])];
  // A character only for a key that types one: not with ⌘ or Ctrl held (a shortcut), and not for a named key.
  const types = input.type === 'keyDown' && !input.meta && !input.control && ([...input.key].length === 1);
  return { type: input.type, keyCode, char: types ? input.key : null, modifiers };
}

export function previewKeyAction(input: PreviewKeyInput, platform: NodeJS.Platform, browser = false): PreviewKeyAction {
  if (input.type !== 'keyDown' || input.isComposing) return null;
  const mod = platform === 'darwin' ? input.meta : input.control;
  if (!mod || isAltGrCharacter(input, platform) || isEditingKey(input, platform)) return null;
  const key = input.key.toLowerCase();
  // A bare modifier press is not a shortcut yet.
  if (['meta', 'control', 'alt', 'shift'].includes(key)) return null;
  // Held down, a shortcut runs once: ⌘W kept down closes one tab, not one per repeat.
  if (input.isAutoRepeat) return 'swallow';
  if (key === 'r' && !input.alt) return input.shift ? 'hard-reload' : 'reload';
  if (browser && !input.shift && !input.alt && (key === '[' || key === ']')) return key === '[' ? 'back' : 'ahead';
  return 'forward';
}

/** The `<webview>` attributes main checks before one attaches, as `will-attach-webview` hands them over. */
export interface WebviewAttach {
  src?: string;
  partition?: string;
}

/** Whether a page's passkey requests can only wait (docs/browser.md, Passkeys): Windows has a passkey window of its own. */
export const lacksPasskeys = (platform: NodeJS.Platform): boolean => platform !== 'win32';

/** What every page in a `<webview>` runs with, whatever the tag asked for. */
export function guardPreferences(preferences: Electron.WebPreferences, partition: string): void {
  delete preferences.preload;
  preferences.sandbox = true;
  preferences.contextIsolation = true;
  preferences.nodeIntegration = false;
  // With it, Electron sends main's environment to the process of every frame, ads' too (docs/browser.md, Passkeys).
  preferences.nodeIntegrationInSubFrames = false;
  preferences.webSecurity = true;
  preferences.partition = partition;
  // The browser's pages have a canvas of their own, as in a browser: white, or dark for a page that says it is dark.
  // A see-through one (Electron's default) comes out black in a picture (pageStream.ts, browserShot.ts).
  if (!isCanvasPartition(partition) && !isRemoteCanvasPartition(partition)) preferences.transparent = false;
  // For the page alone: the app's window still goes full screen with a video in it (measured on macOS, Electron 44).
  preferences.disableHtmlFullscreenWindowResize = true;
}

/**
 * Whether a `<webview>` may attach: only the web preview's, in its own partition (or, with the browser on, a browser
 * profile's: `persist:browser-<uuid>` exactly, so main needs no database), on a local address (any web address with
 * the browser on), or still blank, before its first load. None with both the browser and previews off. Main forces the
 * rest of its preferences itself. A canvas's `<webview>` attaches in a canvas partition, on a local address only.
 */
export function webviewAllowed(params: WebviewAttach, browser = false, preview = true): boolean {
  // A project's canvas (docs/canvases.md): its own partition, and a page on this computer, whatever the browser's settings.
  if (isCanvasPartition(params.partition)) return !params.src || params.src === 'about:blank' || localPreviewUrl(params.src) !== null;
  // One of another computer's canvases: the port the engine opened for it, by number, and never a blank page first.
  if (isRemoteCanvasPartition(params.partition)) return remoteCanvasHome(params.src) !== null;
  if (!isBrowserPartition(params.partition) || (!browser && !preview)) return false;
  if (isProfilePartition(params.partition) && !browser) return false;
  if (!params.src || params.src === 'about:blank') return true;
  return (browser ? webPageUrl(params.src) : localPreviewUrl(params.src)) !== null;
}

/** The port here a canvas of another computer shows through (`http://127.0.0.1:<port>`), from its page's address; null for any other address. */
export function remoteCanvasHome(src: string | undefined): string | null {
  if (!src || !URL.canParse(src)) return null;
  const url = new URL(src);
  return url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port !== '' && !url.username && !url.password ? url.origin : null;
}

/** A name on the internet: no address by number, no name of this computer, and none only a local network knows. */
const isPublicName = (host: string): boolean => /\.[a-z][a-z0-9-]*\.?$/i.test(host) && !/(?:^|\.)(?:localhost|local|lan|home|internal|intranet|corp|arpa|test|invalid)\.?$/i.test(host);

/**
 * What a page of another computer's canvas may ask for from here (docs/canvases.md, On another device): its own canvas,
 * and the web over https. Never another port of this computer or a device on its network: that code was trusted on the
 * other computer, not on this one. Only https, so a name that leads to an address in here has no certificate for it.
 */
export function remoteCanvasRequest(url: string, home: string | null): boolean {
  if (!URL.canParse(url)) return false;
  const to = new URL(url);
  switch (to.protocol) {
    case 'data:':
    case 'blob:':
      return true;
    case 'http:':
    case 'ws:':
      return home !== null && to.port === new URL(home).port && (to.hostname === '127.0.0.1' || to.hostname === 'localhost');
    case 'https:':
    case 'wss:':
      return isPublicName(to.hostname);
    default:
      return false;
  }
}

/** Where a link or a new window of such a page goes: its own canvas stays in the page, a web page opens in the browser, anything else nowhere. */
export const remoteCanvasLeaves = (url: string, home: string | null): 'stay' | 'browser' | 'block' => {
  if (!/^https?:/i.test(url) || !URL.canParse(url)) return 'block';
  if (remoteCanvasRequest(url, home)) return new URL(url).protocol === 'http:' ? 'stay' : 'browser';
  return isPublicName(new URL(url).hostname) ? 'browser' : 'block';
};

/** What main clears of a browser profile's partition for Reset or Delete (`BrowserProfileReset`, less the history). */
export interface PartitionClearing {
  /** `clearStorageData`'s storages; none: nothing to clear there. */
  storages: Array<'cookies' | 'filesystem' | 'indexdb' | 'localstorage' | 'shadercache' | 'serviceworkers' | 'cachestorage'>;
  /** `clearAuthCache`: the passwords typed for HTTP sign-ins, which go with the logins. */
  authCache: boolean;
  /** `clearCache` and `clearCodeCaches`: the HTTP cache and compiled scripts. */
  cache: boolean;
}

/**
 * What a Reset with these parts ticked clears: logins are cookies and the HTTP auth cache; site data is what sites
 * store (local storage, IndexedDB, service workers, Cache Storage, file systems); cache is the HTTP, code and shader caches.
 */
export function partitionClearing(parts: Pick<BrowserProfileReset, 'cookies' | 'siteData' | 'cache'>): PartitionClearing {
  return {
    storages: [
      ...(parts.cookies ? (['cookies'] as const) : []),
      ...(parts.siteData ? (['localstorage', 'indexdb', 'serviceworkers', 'cachestorage', 'filesystem'] as const) : []),
      ...(parts.cache ? (['shadercache'] as const) : []),
    ],
    authCache: parts.cookies,
    cache: parts.cache,
  };
}

/**
 * Whether a cookie goes with a site's sign-out (Clear data for this site): a cookie for the site's host or for a domain
 * above it (`.github.com` for gist.github.com), never one for a sibling or a domain merely ending the same way.
 */
export function cookieOfSite(hostname: string, cookieDomain: string | undefined): boolean {
  const domain = (cookieDomain ?? '').replace(/^\./, '').toLowerCase();
  const host = hostname.toLowerCase();
  return domain !== '' && (host === domain || host.endsWith(`.${domain}`));
}

/**
 * The most bytes of a page's icon that are read, by its type: an SVG may be large (some sites put a photo inside one),
 * a PNG or GIF has its size checked in its header too (`iconTooLarge`), any other image stays small.
 */
export function faviconCap(type: string): number {
  if (type === 'image/svg+xml') return 4 * 1024 * 1024;
  if (type === 'image/png' || type === 'image/gif') return 1024 * 1024;
  return 256 * 1024;
}

/** The most pixels a side of a PNG or GIF icon may have: a few compressed bytes can say 20,000 × 20,000, which would take gigabytes to draw. */
export const FAVICON_MAX_SIDE = 4096;

/** A PNG or GIF whose header gives a side over `FAVICON_MAX_SIDE` (any other type: false, its size is capped by bytes). */
export function iconTooLarge(bytes: Uint8Array, type: string): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (type === 'image/png') return bytes.length < 24 || view.getUint32(16) > FAVICON_MAX_SIDE || view.getUint32(20) > FAVICON_MAX_SIDE;
  if (type === 'image/gif') return bytes.length < 10 || view.getUint16(6, true) > FAVICON_MAX_SIDE || view.getUint16(8, true) > FAVICON_MAX_SIDE;
  return false;
}

/**
 * The name a page's download is saved under in the Downloads folder: the name the page gave, cut to its last part and
 * cleared of characters no system takes, and numbered (`report (1).pdf`) while `taken` says a file has it, so a
 * download never replaces a file that is there.
 */
export function downloadFileName(suggested: string, taken: (name: string) => boolean): string {
  const last = suggested.split(/[\\/]/).pop() ?? '';
  const clean = last.replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '');
  const name = clean || 'download';
  if (!taken(name)) return name;
  const dot = name.lastIndexOf('.');
  const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let n = 1; ; n++) {
    const numbered = `${stem} (${n})${extension}`;
    if (!taken(numbered)) return numbered;
  }
}

/**
 * Whether the preview accepts a certificate Chromium refused: only for this computer, where a dev server's own
 * self-signed certificate (`vite --https`, `mkcert`) is normal and no one else is on the line.
 */
export function acceptsLocalCertificate(hostname: string): boolean {
  const host = hostname.includes(':') && !hostname.startsWith('[') ? `[${hostname}]` : hostname;
  return localPreviewUrl(`https://${host}/`) !== null;
}

/**
 * Whether a page needs the canvas drawn under it: a document Chromium shows itself (plain text, JSON, XML) takes the
 * light or dark scheme, so its text turns white in the dark, but the `<webview>` under it stays white. A browser paints
 * the canvas in the page's scheme; the preview does it with `CANVAS_CSS`. An HTML page, an image or a video draws its own.
 */
export function needsCanvas(contentType: string): boolean {
  const type = contentType.toLowerCase().split(';')[0]!.trim();
  if (type === 'text/html' || type === 'application/xhtml+xml' || type.startsWith('image/')) return false;
  return type.startsWith('text/') || /[/+](json|xml)$/.test(type);
}

/** The canvas in the page's own scheme, as a user style so any background of the page's own wins. */
export const CANVAS_CSS = ':root { background-color: Canvas; }';

/**
 * Where a navigation in the page goes: it stays in the page, opens in the browser (the system's), opens with the
 * system (an app's own link, with the browser on), or goes nowhere. Off, only local addresses stay; on, any web address.
 */
export function previewNavigation(url: string, browser = false): 'stay' | 'browser' | 'system' | 'block' {
  if (browser) return browserNavigation(url);
  if (localPreviewUrl(url) !== null) return 'stay';
  return /^https?:\/\//i.test(url) ? 'browser' : 'block';
}

/**
 * Where a new window the page asks for (`window.open`, `target=_blank`, a sign-in popup) goes. It is never a window:
 * with the browser on, a web address becomes a tab of the same owner and an app's link opens with the system; off, a
 * local address loads in the page itself and any other opens in the browser.
 */
export function popupTarget(url: string, browser = false, disposition?: string): 'tab' | 'window' | 'same' | 'browser' | 'system' | 'none' {
  // A window the page asks for with a size (`window.open` with features: a sign-in with Google, Stripe, MSAL) keeps
  // `window.opener`, which the sign-in reports back through; as a tab it would lose it. A link with target=_blank is a tab.
  if (browser) return webPageUrl(url) ? (disposition === 'new-window' ? 'window' : 'tab') : externalSchemeAllowed(url) ? 'system' : 'none';
  return localPreviewUrl(url) ? 'same' : 'browser';
}

/**
 * What a page may use without asking, as T3 Code allows it: writing to the clipboard (a site's Copy buttons),
 * fullscreen (over the app's window, so only for a page `onScreen`: a parked one would cover it too), pointer lock, and asking whether this computer is reachable (sign-in widgets
 * check first). Anything else, location, the camera, notifications, reading the clipboard, is refused.
 *
 * Local Network Access (a public page loading from this computer, such as SPFx's `debugManifestsFile` on
 * `https://localhost:4321`) needs nothing here in Electron 44: Chromium marks such a request (a public initiator, a
 * loopback or local target), but Electron's policy for it is Allow, so it goes through without a permission request,
 * even with every permission refused (checked with `--ip-address-space-overrides` and the DevTools protocol's
 * `localNetworkAccessRequestPolicy`). Should a later Electron enforce it, the permission for loopback is
 * `loopback-network`, allowed here; `local-network` (the LAN) and `local-network-access` stay refused.
 */
const PAGE_PERMISSIONS: ReadonlySet<string> = new Set(['clipboard-sanitized-write', 'fullscreen', 'pointerLock', 'loopback-network']);
/** What takes the screen or the mouse of whoever sits here: not for a page that someone on another computer uses (`usedElsewhere`). */
const HERE_ONLY: ReadonlySet<string> = new Set(['fullscreen', 'pointerLock']);
export const pagePermissionAllowed = (permission: string, onScreen: boolean, elsewhere = false): boolean =>
  PAGE_PERMISSIONS.has(permission) && (onScreen || permission !== 'fullscreen') && !(elsewhere && HERE_ONLY.has(permission));

/** The slice of Electron's `ContextMenuParams` the page's right-click menu reads. */
export interface PageMenuParams {
  linkURL: string;
  srcURL: string;
  mediaType: string;
  selectionText: string;
  isEditable: boolean;
  dictionarySuggestions: string[];
  editFlags: { canCut: boolean; canCopy: boolean; canPaste: boolean; canSelectAll: boolean };
}

/** What an entry of a page's right-click menu does, as main runs it (`runPageMenuEntry` in `webPreview.ts`). */
export type PageMenuEntryId = 'open-link' | 'copy-link' | 'copy-email' | 'copy-image' | 'copy-image-address' | 'cut' | 'copy' | 'paste' | 'select-all' | 'back' | 'forward' | 'reload' | 'hard-reload' | 'start-session' | 'quote' | 'add-element' | 'inspect';

/** One entry of a page's right-click menu, or a line. */
export type PageMenuEntry =
  | { id: 'spelling'; label: string; word: string }
  | { id: 'start-session'; label: string; enabled: boolean; action: string }
  | { id: Exclude<PageMenuEntryId, 'start-session'>; label: string; enabled: boolean }
  | 'separator';

/**
 * A page's right-click menu: spelling suggestions, then what was clicked (a link, an email address, an image), then
 * editing, or back, forward, reload and hard reload when nothing else applies, then the site actions offered on the page (`start`:
 * each one's id and name), then on a session's page what goes to its message (the selection, the element), then Inspect.
 */
export function pageMenuEntries(params: PageMenuParams, page: { browser: boolean; back: boolean; forward: boolean; session: boolean; start?: ReadonlyArray<{ action: string; label: string }> }): PageMenuEntry[] {
  const groups: PageMenuEntry[][] = [];
  if (params.isEditable && params.dictionarySuggestions.length) groups.push(params.dictionarySuggestions.slice(0, 5).map((word) => ({ id: 'spelling', label: word, word })));
  const mail = /^mailto:/i.test(params.linkURL);
  const link = !mail && webPageUrl(params.linkURL) !== null;
  if (link) groups.push([...(page.browser ? [{ id: 'open-link', label: 'Open link in new tab', enabled: true } as const] : []), { id: 'copy-link', label: 'Copy link address', enabled: true }]);
  if (mail) groups.push([{ id: 'copy-email', label: 'Copy email address', enabled: true }]);
  if (params.mediaType === 'image' && params.srcURL) groups.push([{ id: 'copy-image', label: 'Copy image', enabled: true }, { id: 'copy-image-address', label: 'Copy image address', enabled: true }]);
  if (params.isEditable) {
    groups.push([
      { id: 'cut', label: 'Cut', enabled: params.editFlags.canCut },
      { id: 'copy', label: 'Copy', enabled: params.editFlags.canCopy },
      { id: 'paste', label: 'Paste', enabled: params.editFlags.canPaste },
      { id: 'select-all', label: 'Select all', enabled: params.editFlags.canSelectAll },
    ]);
  } else if (params.selectionText.trim()) groups.push([{ id: 'copy', label: 'Copy', enabled: true }]);
  if (!groups.length) {
    groups.push([
      { id: 'back', label: 'Back', enabled: page.back },
      { id: 'forward', label: 'Forward', enabled: page.forward },
      { id: 'reload', label: 'Reload', enabled: true },
      { id: 'hard-reload', label: 'Hard reload', enabled: true },
    ]);
  }
  if (page.start?.length) groups.push(page.start.map(({ action, label }) => ({ id: 'start-session', label, enabled: true, action })));
  if (page.session) groups.push([...(params.selectionText.trim() ? [{ id: 'quote', label: 'Quote in message', enabled: true } as const] : []), { id: 'add-element', label: 'Add element to message', enabled: true }]);
  groups.push([{ id: 'inspect', label: 'Inspect', enabled: true }]);
  return groups.flatMap((group, i) => (i ? ['separator' as const, ...group] : group));
}


/** How long a tab's speaker stays after its page goes quiet, as in Chrome: music's quiet passages don't make it blink. */
export const AUDIBLE_HOLD_MS = 2000;

/**
 * Passes a page's sound on and off to `report`, but holds "off" for `holdMs`: Chromium reports a pause of a moment
 * as silence, so the tab's speaker would come and go with the music. Only a change is reported.
 */
export function audibleHold(report: (audible: boolean) => void, holdMs = AUDIBLE_HOLD_MS): { set(audible: boolean): void; dispose(): void } {
  let shown = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  return {
    set(audible) {
      clear();
      if (audible) {
        if (!shown) report((shown = true));
        return;
      }
      if (!shown) return;
      timer = setTimeout(() => {
        timer = null;
        report((shown = false));
      }, holdMs);
    },
    dispose: clear,
  };
}
