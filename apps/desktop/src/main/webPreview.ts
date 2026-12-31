import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, net, session, shell, webContents, type DownloadItem, type Session, type WebContents } from 'electron';
import { IpcChannel, PAGE_TAB_PREFERENCE, type WebPreviewEvent, type WebPreviewKeys } from '@seshboard/protocol/bridge';
import { isBrowserPartition, isCanvasPartition, isRemoteCanvasPartition, isLocalAbsolutePath, LOCAL_FILE_SCHEME, localPreviewUrl, opensInBrowser, siteActionsFor, webPageUrl, WEB_PREVIEW_PARTITION, type SiteAction, type StartFromPageRequest } from '@seshboard/protocol/client';
import { KeptPages, pageHolds, type GivenPage, type KeptPage } from './keptPages.ts';
import { FocusedPages } from './focusedPages.ts';
import { HeldKeys, type KeysFor } from './heldKeys.ts';
import type { LocalFilePages } from './localFilePages.ts';
import { pageDebuggers } from './pageDebugger.ts';
import { pressedScript, sentByMain, usedElsewhere } from './pageInput.ts';
import { cancelPick, elementAt, pickElement, PICKER_WORLD } from './pagePicker.ts';
import { acceptsLocalCertificate, audibleHold, cookieOfSite, downloadFileName, faviconCap, guardPreferences, partitionClearing, iconTooLarge, keyForWindow, CANVAS_CSS, lacksPasskeys, needsCanvas, pageMenuEntries, type PageMenuEntryId, pagePermissionAllowed, popupTarget, previewKeyAction, previewNavigation, remoteCanvasHome, remoteCanvasLeaves, remoteCanvasRequest, webviewAllowed } from './webPreviewRules.ts';

/**
 * Pages whose keys go to their window (`keysToWindow`): the window's document took the focus from them, which Chromium
 * doesn't count as the keyboard leaving the page. Their contents ids.
 */
const keysToWindow = new Set<number>();

/** What is typed while Chromium has given a page main pressed the keyboard, and the window hasn't given it back yet. */
const heldKeys = new HeldKeys((contentsId, to) => {
  const keeper = webContents.fromId(to);
  return Boolean(webContents.fromId(contentsId)?.focusedFrame) || (keeper?.getType() === 'webview' && !keeper.focusedFrame);
});
/** Types this key in the page or window with that contents id, as the keyboard would. */
const typeIn = (input: Electron.Input) => {
  const key = keyForWindow(input);
  return (to: number): void => {
    const target = webContents.fromId(to);
    if (!key || !target || target.isDestroyed()) return;
    target.sendInputEvent({ type: key.type, keyCode: key.keyCode, modifiers: key.modifiers });
    if (key.char) target.sendInputEvent({ type: 'char', keyCode: key.char, modifiers: key.modifiers });
  };
};
/** The pages main pressed while someone was in the window. */
const focusedPages = new FocusedPages(pageDebuggers);

/** Main presses this page next, and `to` keeps the keyboard (`keepFocusScript`): the page goes on as if it had the focus. */
export const keepKeyboard = async (contentsId: number, to: KeysFor): Promise<void> => {
  const guest = webContents.fromId(contentsId);
  if (!guest?.hostWebContents) return;
  const keeper = to ?? guest.hostWebContents.id;
  await focusedPages.keep(guest);
  // From here the window has it for real, also when it took it from the page before (a palette over it).
  keysToWindow.delete(contentsId);
  heldKeys.hold(contentsId, keeper);
};

/** Nothing is done in this page any more: it hears that it doesn't have the focus. */
export const letFocusGo = (contentsId: number): void => {
  const guest = webContents.fromId(contentsId);
  if (guest) void focusedPages.end(guest);
};

/** A press gives the page the focus just after main hears of it. Then the page notices nothing of `letFocusGo`. */
const PRESSED_MS = 100;

/** Pages over their panel (`setPageOnScreen`), not parked out of sight. */
const pagesOnScreen = new WeakSet<WebContents>();
/** Pages of a session's tabs (`markSessionPage`), not the Browser view's: their menu sends to the session's message. Contents ids. */
const sessionPages = new Set<number>();

/** A page of this window's, by contents id: a `<webview>` it hosts, or null. */
function guestOf(host: WebContents, contentsId: unknown): WebContents | null {
  if (typeof contentsId !== 'number') return null;
  const guest = webContents.fromId(contentsId);
  return guest && guest.getType() === 'webview' && guest.hostWebContents === host ? guest : null;
}

/** Pages on their way to another window (`keepBrowserPages`). */
const keptPages = new KeptPages();
/** New pages that get what was kept of their tab. */
const restoring = new WeakMap<WebContents, GivenPage>();

/** By then a page's own history has what was typed, also for a tab behind: what it was given goes. */
const HISTORY_SAVED_MS = 60_000;

/** How long turning the cache off may take before the page loads as a new one. */
const CACHE_OFF_MS = 3_000;

/**
 * Loads what was kept of a tab's page in its new one: the page in front loads with its scroll position and typed text,
 * and Back and Forward work as before. Chromium takes a restored page, and all it fetches while it loads, from its cache
 * without asking the server. The page's cache is off until it is loaded, or it would show older data than it did (what a
 * frame from another site fetches still comes from the cache: that frame is a debugger target of its own).
 */
async function restorePage(guest: WebContents, page: KeptPage): Promise<void> {
  const { url } = page.entries[page.index]!;
  // Whether the page is still there. A window that closes fails the calls below while its pages are half gone, and using
  // one then crashes the app (Electron 44): a turn later `isDestroyed` is right.
  const there = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    return !guest.isDestroyed();
  };
  let release: (() => void) | null = null;
  let fresh = false;
  try {
    release = pageDebuggers.take(guest);
    if (release) {
      const off = guest.debugger.sendCommand('Network.enable', { maxTotalBufferSize: 0 }).then(() => guest.debugger.sendCommand('Network.setCacheDisabled', { cacheDisabled: true }));
      off.catch(() => {});
      fresh = await Promise.race([off.then(() => true), new Promise<false>((resolve) => setTimeout(resolve, CACHE_OFF_MS, false))]);
    }
  } catch {
    // Something else holds the page, or it went.
  }
  if (!(await there())) return;
  if (guest.getURL() || guest.isLoadingMainFrame()) {
    // Sent somewhere else meanwhile: it keeps that.
    restoring.delete(guest);
  } else {
    // Once: at the first document, or when the load ends before it (Stop).
    const arrived = () => {
      const given = restoring.get(guest);
      if (given?.first !== null) return;
      given.first = guest.navigationHistory.getEntryAtIndex(guest.navigationHistory.getActiveIndex())?.pageState;
      setTimeout(() => restoring.delete(guest), HISTORY_SAVED_MS).unref();
    };
    guest.once('dom-ready', arrived);
    if (fresh) await guest.navigationHistory.restore({ entries: page.entries, index: page.index }).catch(() => {});
    if (!(await there())) return;
    // A page that can't be reached says so itself; one that couldn't be restored loads as a new page.
    if (!guest.getURL()) await guest.loadURL(url).catch(() => {});
    if (!(await there())) return;
    arrived();
  }
  if (!release) return;
  // `network` can have joined meanwhile: it keeps the connection, not the cache off.
  await guest.debugger.sendCommand('Network.setCacheDisabled', { cacheDisabled: false }).catch(() => {});
  if (await there()) release();
}

/** What the guards need from the app. */
export interface WebPreviewGuardDeps {
  /** Opens an address outside the app: an outside page in the browser, an app's link with the system (a smoke run records it instead). */
  openExternal(url: string): void;
  /** Settings › General › Enable browser: any web page and tabs. Read on every check, so a change applies at once. */
  browser(): boolean;
  /** Settings › New sessions › Allow browser previews: a session's dev server beside the conversation. */
  preview(): boolean;
  /** Ask before a page opens another app (`slack:`, `vscode:`): off in a smoke run, where nobody answers. */
  askFirst: boolean;
  /** Where pages' downloads go: the Downloads folder, or a folder in the throwaway profile in a smoke run. */
  downloadsDir(): string;
  /** Settings › Browser › Site actions, read when a page's menu opens. */
  siteActions(): SiteAction[];
  /** The page menu's site action: New session in the main window, from the page. */
  startFromPage(request: StartFromPageRequest): void;
  /** Files on this computer in the browser (`localFilePages.ts`): served on `seshboard-file:` in every browser profile's partition. */
  localFiles: LocalFilePages;
  /** You tapped, clicked or typed in a canvas's page (its origin), at most once a second: `host.send` needs one. */
  canvasTouched(origin: string): void;
  /** The preload of the browser's pages (`src/preload/page.ts`). */
  pagePreload: string;
}

/** Files pages downloaded this run: the only paths Show in Finder will reveal. */
const downloaded = new Set<string>();
/** Paths of downloads still running, which a second download of the same name must not take. */
const downloading = new Set<string>();
let nextDownloadId = 1;

/**
 * Saves a page's download in the Downloads folder, under a name no file there has yet (`downloadFileName`), and tells
 * the page's window when it starts and ends.
 */
function saveDownload(item: DownloadItem, contents: WebContents, host: WebContents, deps: WebPreviewGuardDeps): void {
  const dir = deps.downloadsDir();
  mkdirSync(dir, { recursive: true });
  const name = downloadFileName(item.getFilename(), (candidate) => downloading.has(join(dir, candidate)) || existsSync(join(dir, candidate)));
  const path = join(dir, name);
  item.setSavePath(path);
  downloading.add(path);
  const base = { kind: 'download' as const, contentsId: contents.id, id: nextDownloadId++, name, path, url: webPageUrl(item.getURL()) ?? webPageUrl(contents.getURL()) ?? '' };
  send(host, { ...base, state: 'started' });
  item.once('done', (_event, state) => {
    downloading.delete(path);
    if (state === 'completed') downloaded.add(path);
    send(host, { ...base, state: state === 'completed' ? 'done' : state === 'cancelled' ? 'cancelled' : 'failed' });
  });
}

/** The sessions of the partitions pages use (the Default profile's and each browser profile's), once guarded. */
const guardedSessions = new Map<string, Session>();

/** A session one of the browser's pages uses (`guardPartition` ran on it), for the agent's checks. */
export const isBrowserSession = (candidate: Session): boolean => [...guardedSessions.values()].includes(candidate);

/**
 * The guards a partition's session needs before its first page (`installWebPreviewGuards`): a few harmless permissions
 * (`pagePermissionAllowed`), downloads into the Downloads folder, and Chromium's verdict on certificates except a dev server's on this computer.
 * Run once per partition: the Default profile's at start, a browser profile's the first time one of its pages attaches.
 * Only for a partition `isBrowserPartition` or `isCanvasPartition` accepts.
 */
/** The sessions of canvases' partitions (docs/canvases.md), to tell a canvas's page from a browser tab's when it attaches. */
const canvasSessions = new WeakSet<Session>();
/** The port each canvas of another computer shows through now, by its partition's session. */
const remoteCanvasHomes = new WeakMap<Session, string>();

/** Input that is yours in a page: what Chromium itself counts as a user's activation, and no moves or scrolls. */
const TOUCHES = new Set(['mouseDown', 'keyDown', 'rawKeyDown', 'touchStart', 'gestureTap']);

/**
 * Tells the engine when you use a canvas's page (docs/canvases.md, Sending a message). From the input as the browser
 * process got it, so the page's own scripts can't make one up.
 */
function reportTouches(guest: WebContents, touched: (origin: string) => void): void {
  let last = 0;
  guest.on('input-event', (_event, input) => {
    const now = Date.now();
    if (!TOUCHES.has(input.type) || now - last < 1_000) return;
    last = now;
    try {
      touched(new URL(guest.getURL()).origin);
    } catch {
      // No page yet.
    }
  });
}

function guardPartition(partition: string, deps: WebPreviewGuardDeps): Session {
  const known = guardedSessions.get(partition);
  if (known) return known;
  const pageSession = session.fromPartition(partition);
  guardedSessions.set(partition, pageSession);
  // In every page and sign-in window of the partition, not in their frames: it gives a page nothing (docs/browser.md, Passkeys).
  if (lacksPasskeys(process.platform)) pageSession.registerPreloadScript({ type: 'frame', filePath: deps.pagePreload });
  // A few harmless ones are allowed (`pagePermissionAllowed`); the check answers as the request does.
  // A canvas's page and a sign-in window have no place the window reports (`setPageOnScreen`).
  const onScreen = (contents: WebContents | null) => isCanvasPartition(partition) || isRemoteCanvasPartition(partition) || contents?.getType() !== 'webview' || pagesOnScreen.has(contents);
  pageSession.setPermissionRequestHandler((contents, permission, callback) => callback(pagePermissionAllowed(permission, onScreen(contents), usedElsewhere.has(contents.id))));
  pageSession.setPermissionCheckHandler((contents, permission) => pagePermissionAllowed(permission, onScreen(contents), contents !== null && usedElsewhere.has(contents.id)));
  pageSession.on('will-download', (event, item, contents) => {
    // Only a page in a window: anything else (a page that is gone) has nobody to tell where the file went.
    const host = contents?.hostWebContents;
    if (!host || host.isDestroyed()) return event.preventDefault();
    saveDownload(item, contents, host, deps);
  });
  // A dev server's self-signed certificate on this computer is fine; anywhere else Chromium's verdict stands (-3).
  pageSession.setCertificateVerifyProc((request, callback) => callback(request.errorCode !== 0 && acceptsLocalCertificate(request.hostname) ? 0 : -3));
  // A canvas of another computer: it reaches that canvas and the web, nothing else on this computer or its network. Redirects come by here too.
  if (isRemoteCanvasPartition(partition)) pageSession.webRequest.onBeforeRequest((request, callback) => callback({ cancel: !remoteCanvasRequest(request.url, remoteCanvasHomes.get(pageSession) ?? null) }));
  // Files on this computer, in the browser's partitions only (a canvas's page never reads files this way).
  if (isBrowserPartition(partition)) pageSession.protocol.handle(LOCAL_FILE_SCHEME, (request) => localFileResponse(request, deps));
  return pageSession;
}

/**
 * A request a page makes on `seshboard-file:`: the file, when its tag is that of a folder it is in (`LocalFilePages`),
 * with the browser on; never from the cache, so a page the agent just rewrote shows its changes on a reload.
 */
async function localFileResponse(request: Request, deps: WebPreviewGuardDeps): Promise<Response> {
  const file = deps.browser() ? await deps.localFiles.fileFor(request.url) : null;
  if (!file) return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  const found = await net.fetch(pathToFileURL(file).href);
  const headers = new Headers(found.headers);
  headers.set('cache-control', 'no-store');
  return new Response(found.body, { status: found.status, headers });
}

/**
 * The web preview's `<webview>` (a session's dev server beside the conversation, or with the browser on any web
 * page, in tabs), checked here: one attaches only in a partition of its own (the Default profile's, or a browser
 * profile's: docs/browser.md, Browser profiles), on an allowed address, sandboxed, without Node and with no preload but the partition's; its
 * page stays on allowed addresses (`previewNavigation`); a new window it asks for becomes a tab or goes to the browser
 * (`popupTarget`), never a window; its permission requests are refused, its downloads go to the Downloads folder; and the app's shortcuts typed in
 * it reach the app. Call once, before the first window.
 */
export function installWebPreviewGuards(deps: WebPreviewGuardDeps): void {
  guardPartition(WEB_PREVIEW_PARTITION, deps);

  // A file on this computer, from the address bar or a file link: its page's address (`seshboard-file:`), or why not.
  ipcMain.handle(IpcChannel.browserFilePage, async (event, path: unknown) => {
    if (event.sender.getType() !== 'window') return { error: 'Not from a window.' };
    if (!deps.browser()) return { error: 'The browser is off. Turn it on in Settings › General.' };
    if (typeof path !== 'string' || !isLocalAbsolutePath(path, process.platform)) return { error: 'That isn’t a full path to a file on this computer.' };
    return deps.localFiles.pageFor(path);
  });
  // A file link's Open in default browser: only pages and pictures (`opensInBrowser`), never a program the system would run.
  ipcMain.handle(IpcChannel.browserFileExternal, async (event, path: unknown) => {
    if (event.sender.getType() !== 'window' || typeof path !== 'string' || !isLocalAbsolutePath(path, process.platform) || !opensInBrowser(path)) return false;
    if (!existsSync(path)) return false;
    await shell.openExternal(pathToFileURL(path).href);
    return true;
  });

  // A page's keys go to its window (the palette took the focus from it), or, with null, every page of that window's are its own again.
  ipcMain.on(IpcChannel.webPreviewKeysToWindow, (event, contentsId: unknown) => {
    if (event.sender.getType() !== 'window') return;
    if (typeof contentsId !== 'number') {
      for (const id of keysToWindow) if (webContents.fromId(id)?.hostWebContents === event.sender || !webContents.fromId(id)) keysToWindow.delete(id);
      return;
    }
    const guest = webContents.fromId(contentsId);
    if (!guest || guest.getType() !== 'webview' || guest.hostWebContents !== event.sender) return;
    // Not `event.sender.focus()` (T3 Code calls it before a command that moves focus): here the focus has moved
    // already, and that call gives the keyboard and the document's focus back to the page.
    keysToWindow.add(contentsId);
  });

  // A session's page: its menu offers Quote in message and Add element to message.
  ipcMain.on(IpcChannel.webPreviewSessionPage, (event, contentsId: unknown) => {
    const guest = event.sender.getType() === 'window' ? guestOf(event.sender, contentsId) : null;
    if (!guest || sessionPages.has(guest.id)) return;
    const id = guest.id;
    sessionPages.add(id);
    guest.once('destroyed', () => sessionPages.delete(id));
  });
  // A browser moves to another window: what its pages hold, for their tabs' next pages.
  ipcMain.on(IpcChannel.keepBrowserPages, (event, pages: unknown) => {
    event.returnValue = null;
    if (event.sender.getType() !== 'window' || !Array.isArray(pages)) return;
    for (const page of pages) {
      const { tabId, contentsId } = (page ?? {}) as { tabId?: unknown; contentsId?: unknown };
      const guest = guestOf(event.sender, contentsId);
      if (typeof tabId !== 'string' || !guest || guest.isDestroyed()) continue;
      const history = guest.navigationHistory;
      keptPages.keep(tabId, pageHolds({ session: guest.session, entries: history.getAllEntries(), index: history.getActiveIndex() }, guest.getURL(), restoring.get(guest)));
    }
  });
  // Whether a page is over its panel, or parked out of sight.
  ipcMain.on(IpcChannel.webPreviewOnScreen, (event, contentsId: unknown, onScreen: unknown) => {
    const guest = event.sender.getType() === 'window' ? guestOf(event.sender, contentsId) : null;
    if (!guest) return;
    if (onScreen === true) pagesOnScreen.add(guest);
    else pagesOnScreen.delete(guest);
  });
  // Pick an element on a session's page, for its message; null when the pick ends without one.
  ipcMain.handle(IpcChannel.webPreviewPickElement, (event, contentsId: unknown) => {
    const guest = event.sender.getType() === 'window' ? guestOf(event.sender, contentsId) : null;
    return guest && sessionPages.has(guest.id) ? pickElement(guest) : null;
  });
  ipcMain.on(IpcChannel.webPreviewCancelPick, (event, contentsId: unknown) => {
    if (event.sender.getType() === 'window' && guestOf(event.sender, contentsId)) cancelPick(contentsId as number);
  });
  // A page's back and forward list, for the menus on Back and Forward (a long press or a right click).
  ipcMain.handle(IpcChannel.webPreviewNavigation, (event, contentsId: unknown) => {
    const guest = event.sender.getType() === 'window' ? guestOf(event.sender, contentsId) : null;
    if (!guest || guest.isDestroyed()) return null;
    const history = guest.navigationHistory;
    return { entries: history.getAllEntries().map((entry) => ({ url: entry.url, title: entry.title })), index: history.getActiveIndex() };
  });

  ipcMain.on(IpcChannel.webPreviewShowDownload, (event, path: unknown) => {
    if (event.sender.getType() === 'window' && typeof path === 'string' && downloaded.has(path)) shell.showItemInFolder(path);
  });

  // Clear data for this site (its cookies, which sign you out, and its storage), or everything the pages keep, in a
  // browser profile's partition (the Default one's when none is given).
  ipcMain.handle(IpcChannel.webPreviewClearData, async (event, origin: unknown, partition: unknown) => {
    if (!deps.browser() || event.sender.getType() !== 'window') return;
    if (partition != null && !isBrowserPartition(partition)) return;
    const previewSession = guardPartition(isBrowserPartition(partition) ? partition : WEB_PREVIEW_PARTITION, deps);
    keptPages.clear();
    if (typeof origin !== 'string') {
      await previewSession.clearStorageData();
      await previewSession.clearCache();
      await previewSession.clearAuthCache();
      return;
    }
    const page = webPageUrl(origin);
    if (!page) return;
    const { origin: siteOrigin, hostname } = new URL(page);
    await previewSession.clearStorageData({ origin: siteOrigin });
    for (const cookie of await previewSession.cookies.get({})) {
      if (!cookieOfSite(hostname, cookie.domain)) continue;
      const url = `${cookie.secure ? 'https' : 'http'}://${(cookie.domain ?? hostname).replace(/^\./, '')}${cookie.path ?? '/'}`;
      await previewSession.cookies.remove(url, cookie.name).catch(() => {});
    }
  });

  // Reset or Delete of a browser profile: what its partition keeps, the parts ticked (`partitionClearing`). The window
  // closed or parked its pages first, so they don't write back. The partition's folder stays on disk, empty.
  ipcMain.handle(IpcChannel.webPreviewResetPartition, async (event, partition: unknown, parts: unknown) => {
    if (!deps.browser() || event.sender.getType() !== 'window' || !isBrowserPartition(partition)) return;
    const ticked = (parts ?? {}) as Record<string, unknown>;
    const clearing = partitionClearing({ cookies: ticked.cookies === true, siteData: ticked.siteData === true, cache: ticked.cache === true });
    const pageSession = guardPartition(partition, deps);
    keptPages.clear();
    if (clearing.storages.length) await pageSession.clearStorageData({ storages: clearing.storages });
    if (clearing.authCache) await pageSession.clearAuthCache();
    if (clearing.cache) {
      await pageSession.clearCache();
      await pageSession.clearCodeCaches({});
    }
  });

  // ⌘W (Ctrl+W) in the browser's address bar closes the tab, not the window: the window's renderer says when it has focus.
  const addressFocus = new Set<number>();
  ipcMain.on(IpcChannel.webPreviewAddressFocus, (event, focused: unknown) => {
    if (focused === true) addressFocus.add(event.sender.id);
    else addressFocus.delete(event.sender.id);
  });

  // What was kept for the page about to attach, until its contents are made (at once, after `will-attach-webview`).
  let attaching: KeptPage | null = null;
  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() === 'webview' && attaching) {
      restoring.set(contents, { page: attaching, first: null });
      attaching = null;
    }
    if (contents.getType() !== 'window') return;
    contents.on('will-attach-webview', (event, preferences, params) => {
      if (!webviewAllowed(params, deps.browser(), deps.preview())) {
        event.preventDefault();
        return;
      }
      // The tab's browser profile, checked by `webviewAllowed`; its session is guarded before the page's first request.
      const partition = isBrowserPartition(params.partition) || isCanvasPartition(params.partition) || isRemoteCanvasPartition(params.partition) ? params.partition : WEB_PREVIEW_PARTITION;
      const pageSession = guardPartition(partition, deps);
      if (isCanvasPartition(partition)) canvasSessions.add(pageSession);
      if (isRemoteCanvasPartition(partition)) remoteCanvasHomes.set(pageSession, remoteCanvasHome(params.src)!);
      const { [PAGE_TAB_PREFERENCE]: tabId } = preferences as Record<string, unknown>;
      guardPreferences(preferences, partition);
      attaching = typeof tabId === 'string' && isBrowserPartition(partition) ? keptPages.take(tabId, pageSession, params.src) : null;
      // With the browser off, Back must not lead to a site it was on before.
      if (attaching && !deps.browser() && !attaching.entries.every(({ url }) => webviewAllowed({ partition, src: url }, false, deps.preview()))) attaching = null;
      // Its first load is the restored page: Electron restores only into a page that loaded nothing yet.
      if (attaching) params.src = '';
    });
    // A canvas's page is guarded as a preview with the browser off: it stays on this computer, and other links open in the browser.
    contents.on('did-attach-webview', (_event, guest) => {
      guardPage(contents, guest, canvasSessions.has(guest.session) || remoteCanvasHomes.has(guest.session) ? { ...deps, browser: () => false } : deps);
      if (canvasSessions.has(guest.session)) reportTouches(guest, deps.canvasTouched);
      const kept = restoring.get(guest);
      if (kept) void restorePage(guest, kept.page);
    });
    const id = contents.id;
    contents.on('destroyed', () => addressFocus.delete(id));
    // A reload drops the window's state: the address bar that had the focus is gone too.
    contents.on('did-navigate', () => addressFocus.delete(id));
    contents.on('before-input-event', (event, input) => {
      heldKeys.first(id);
      // A shortcut is the window's, wherever it is typed.
      if (!input.meta && !input.control && heldKeys.sendBetween((page) => guestOf(contents, page) !== null, typeIn(input))) return event.preventDefault();
      if (!addressFocus.has(id) || input.type !== 'keyDown' || !deps.browser()) return;
      const mod = process.platform === 'darwin' ? input.meta : input.control;
      if (!mod || input.shift || input.alt || input.key.toLowerCase() !== 'w') return;
      event.preventDefault();
      contents.send(IpcChannel.webPreviewKeys, { contentsId: 0, keys: { key: input.key, code: input.code, metaKey: input.meta, ctrlKey: input.control, altKey: input.alt, shiftKey: input.shift } } satisfies WebPreviewKeys);
    });
  });
}

/** How many of a page's icons are tried before it goes without. */
const FAVICON_TRIES = 4;

/** An icon over this many bytes is sent to the window shrunk: a 40px PNG (main's for PNG and JPEG, the window's for SVG). */
const SMALL_ICON_BYTES = 12 * 1024;

/** The response's body, or null once it passes `cap` bytes: read as it comes, so a page can't make main hold more. */
async function readCapped(response: Response, cap: number): Promise<Buffer | null> {
  if (Number(response.headers.get('content-length') ?? 0) > cap || !response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    size += value.byteLength;
    if (size > cap) {
      void reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
}

/** A page's icon as a small `data:` image, or null when it can't be had, isn't an image or is too large. */
async function faviconData(guest: WebContents, url: string, signal: AbortSignal): Promise<string | null> {
  try {
    const response = await guest.session.fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]) });
    const type = (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (!response.ok || !type.startsWith('image/')) return null;
    const bytes = await readCapped(response, faviconCap(type));
    if (!bytes || bytes.length === 0 || iconTooLarge(bytes, type)) return null;
    if (bytes.length > SMALL_ICON_BYTES && (type === 'image/png' || type === 'image/jpeg')) {
      const image = nativeImage.createFromBuffer(bytes);
      if (image.isEmpty()) return null;
      const { width, height } = image.getSize();
      return (width >= height ? image.resize({ width: 40, quality: 'good' }) : image.resize({ height: 40, quality: 'good' })).toDataURL();
    }
    return `data:${type};base64,${bytes.toString('base64')}`;
  } catch {
    return null;
  }
}

function send(host: WebContents, event: WebPreviewEvent): void {
  if (!host.isDestroyed()) host.send(IpcChannel.webPreviewEvent, event);
}

/** A question about another app is on screen: a page that asks again meanwhile gets no.*/
let asking = false;

/**
 * Opens an app's link (`slack:`, `vscode:`) a page asked for, after asking you: a page's script could otherwise open
 * any app without a click. Cancel is the default, so an Enter typed in the page can't answer it; one question at a time.
 */
async function openAppLink(host: WebContents, url: string, deps: WebPreviewGuardDeps): Promise<void> {
  if (!deps.askFirst) return deps.openExternal(url);
  if (asking) return;
  asking = true;
  try {
    const scheme = url.slice(0, url.indexOf(':'));
    const owner = BrowserWindow.fromWebContents(host);
    const options = {
      type: 'question' as const,
      buttons: ['Open', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: `Open this ${scheme} link?`,
      detail: `A page in the browser wants to open another app:\n\n${url.length > 300 ? `${url.slice(0, 300)}…` : url}`,
    };
    const { response } = owner ? await dialog.showMessageBox(owner, options) : await dialog.showMessageBox(options);
    if (response === 0) deps.openExternal(url);
  } finally {
    asking = false;
  }
}

/** Runs an entry of a page's right-click menu against the page (the smoke run calls it too, as the menu can't be clicked). */
export function runPageMenuEntry(host: WebContents, guest: WebContents, params: Pick<Electron.ContextMenuParams, 'x' | 'y' | 'linkURL' | 'srcURL' | 'selectionText'>, id: Exclude<PageMenuEntryId, 'start-session'> | 'spelling', word?: string) {
  if (guest.isDestroyed()) return;
  switch (id) {
    case 'spelling':
      return word && guest.replaceMisspelling(word);
    case 'open-link':
      return send(host, { kind: 'popup', contentsId: guest.id, url: webPageUrl(params.linkURL)! });
    case 'copy-link':
      return clipboard.writeText(params.linkURL);
    case 'copy-email':
      return clipboard.writeText(params.linkURL.replace(/^mailto:/i, ''));
    case 'copy-image':
      return guest.copyImageAt(params.x, params.y);
    case 'copy-image-address':
      return clipboard.writeText(params.srcURL);
    case 'cut':
      return guest.cut();
    case 'copy':
      return guest.copy();
    case 'paste':
      return guest.paste();
    case 'select-all':
      return guest.selectAll();
    case 'back':
      return guest.navigationHistory.goBack();
    case 'forward':
      return guest.navigationHistory.goForward();
    case 'reload':
      return guest.reload();
    case 'hard-reload':
      return guest.reloadIgnoringCache();
    case 'quote':
      return send(host, { kind: 'quote', contentsId: guest.id, text: params.selectionText, url: webPageUrl(guest.getURL()) ?? guest.getURL() });
    case 'add-element':
      return void elementAt(guest, params.x, params.y).then((element) => element && send(host, { kind: 'element', contentsId: guest.id, element }));
    case 'inspect':
      return guest.inspectElement(params.x, params.y);
  }
}

/** A page of a session's tab (`markSessionPage`): its menu offers Quote in message and Add element to message. */
export const isSessionPage = (contentsId: number): boolean => sessionPages.has(contentsId);

/** A page's right-click menu (`pageMenuEntries`), run here against the page, over `owner` (the page's window, or a sign-in window's own). */
function showPageMenu(host: WebContents, guest: WebContents, params: Electron.ContextMenuParams, deps: WebPreviewGuardDeps, owner = BrowserWindow.fromWebContents(host)): void {
  const url = guest.getURL();
  const offered = deps.browser() ? siteActionsFor(url, deps.siteActions()) : [];
  const entries = pageMenuEntries(params, { browser: deps.browser(), back: guest.navigationHistory.canGoBack(), forward: guest.navigationHistory.canGoForward(), session: sessionPages.has(guest.id), start: offered.map((action) => ({ action: action.id, label: action.name })) });
  const run = (id: Exclude<PageMenuEntryId, 'start-session'> | 'spelling', word?: string) => runPageMenuEntry(host, guest, params, id, word);
  // A site action leaves the page for New session, which main opens, with the page's title and the selection.
  const start = (action: string) => deps.startFromPage({ url, action, title: guest.getTitle(), selection: params.selectionText });
  const menu = Menu.buildFromTemplate(
    entries.map((entry) =>
      entry === 'separator'
        ? { type: 'separator' as const }
        : entry.id === 'spelling'
          ? { label: entry.label, click: () => run('spelling', entry.word) }
          : entry.id === 'start-session'
            ? { label: entry.label, click: () => start(entry.action) }
            : { label: entry.label, enabled: entry.enabled, click: () => run(entry.id) },
    ),
  );
  menu.popup(owner ? { window: owner } : {});
}

/**
 * Resolves with the mouse's back (3) or forward (4) button once it is pressed in a page: a listener in a world of our
 * own, apart from the page's scripts. Only a real press: a page must not step through the app's places by itself. One
 * waits at a time, or one press would count twice: a newer one ends the one before, with null. So does leaving the page:
 * Electron keeps a listener for the answer until it comes.
 */
const SIDE_BUTTON = `new Promise((resolve) => {
  window.__seshboardSide?.(null);
  const end = window.__seshboardSide = (button) => {
    removeEventListener('mouseup', onUp, true);
    removeEventListener('pagehide', onLeave);
    window.__seshboardSide = null;
    resolve(button);
  };
  const onUp = (event) => {
    if (!event.isTrusted || (event.button !== 3 && event.button !== 4)) return;
    event.preventDefault();
    end(event.button);
  };
  const onLeave = (event) => event.isTrusted && end(null);
  addEventListener('mouseup', onUp, true);
  addEventListener('pagehide', onLeave);
})`;
/** The isolated world `SIDE_BUTTON` runs in, the picker's too. */
const SESHBOARD_WORLD = PICKER_WORLD;

function guardPage(host: WebContents, guest: WebContents, deps: WebPreviewGuardDeps): void {
  /** Where an address leads from this page; a canvas of another computer stays on its own port. */
  const remoteCanvas = remoteCanvasHomes.has(guest.session);
  const navigation = (url: string) => (remoteCanvas ? remoteCanvasLeaves(url, remoteCanvasHomes.get(guest.session)!) : previewNavigation(url, deps.browser()));
  // No connections around the requests main checks (WebRTC's go straight to an address).
  if (remoteCanvas) guest.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  // Leaving the page: an outside page opens in the browser, an app's link with the system (after asking), anything else goes nowhere.
  const leave = (url: string) => {
    const where = navigation(url);
    if (where === 'browser') deps.openExternal(url);
    else if (where === 'system') void openAppLink(host, url, deps);
  };
  guest.setWindowOpenHandler(({ url, disposition }) => {
    if (remoteCanvas) {
      if (navigation(url) === 'stay') void guest.loadURL(url);
      else leave(url);
      return { action: 'deny' };
    }
    switch (popupTarget(url, deps.browser(), disposition)) {
      case 'window':
        // A real window, sandboxed, in the page's own session, so a sign-in reaches back to the page that opened it.
        return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 680, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } } };
      case 'tab':
        send(host, { kind: 'popup', contentsId: guest.id, url: webPageUrl(url)! });
        break;
      case 'same':
        void guest.loadURL(localPreviewUrl(url)!);
        break;
      case 'browser':
        deps.openExternal(url);
        break;
      case 'system':
        void openAppLink(host, url, deps);
        break;
    }
    return { action: 'deny' };
  });
  // A sign-in window: no windows of its own, and it stays on web pages; an app's link from it asks first too.
  guest.on('did-create-window', (popup) => {
    popup.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    popup.webContents.on('will-navigate', (event, url) => {
      if (previewNavigation(url, deps.browser()) === 'stay') return;
      event.preventDefault();
      leave(url);
    });
    popup.webContents.on('context-menu', (_event, params) => showPageMenu(host, popup.webContents, params, deps, popup));
  });
  guest.on('context-menu', (_event, params) => showPageMenu(host, guest, params, deps));
  // Which tab plays sound, for its speaker mark (and Mute); held through music's quiet moments so it doesn't blink.
  const sound = audibleHold((audible) => send(host, { kind: 'audio', contentsId: guest.id, audible }));
  guest.on('audio-state-changed', (event) => sound.set(event.audible));
  guest.once('destroyed', () => sound.dispose());
  // The mouse's back and forward buttons in a page go through its own list, and at its end through the app's places.
  const followSideButtons = async (): Promise<void> => {
    const button: unknown = await guest.executeJavaScriptInIsolatedWorld(SESHBOARD_WORLD, [{ code: SIDE_BUTTON }]);
    if (guest.isDestroyed() || (button !== 3 && button !== 4)) return;
    const history = guest.navigationHistory;
    if (button === 3 && history.canGoBack()) history.goBack();
    else if (button === 4 && history.canGoForward()) history.goForward();
    else send(host, { kind: 'history', contentsId: guest.id, direction: button === 3 ? -1 : 1 });
    return followSideButtons();
  };
  guest.on('dom-ready', () => {
    // It ends with the page.
    void followSideButtons().catch(() => {});
    // A text, JSON or XML response in the dark: its canvas in its own scheme, or white text sits on the white page.
    void guest.executeJavaScriptInIsolatedWorld(SESHBOARD_WORLD, [{ code: 'document.contentType' }])
      .then((type: unknown) => typeof type === 'string' && needsCanvas(type) && !guest.isDestroyed() ? guest.insertCSS(CANVAS_CSS, { cssOrigin: 'user' }) : undefined)
      .catch(() => {});
  });
  guest.on('will-navigate', (event, url) => {
    if (navigation(url) === 'stay') return;
    event.preventDefault();
    leave(url);
  });
  // A sign-in that redirects to its provider: with the browser off, the page stays and the provider opens in the browser.
  guest.on('will-redirect', (event, url, _inPlace, isMainFrame) => {
    if (!isMainFrame || navigation(url) === 'stay') return;
    event.preventDefault();
    leave(url);
  });
  // The page's icon, for its tab: fetched here in the page's own partition (its cookies, its referrer rules) and handed
  // to the window as a `data:` image, so the app's window never loads anything from the page's site itself.
  // The page's candidates in turn: a site's first one can be broken (a template left unfilled, a 404), and the next works.
  // A newer list stops the older fetch (only the newest icon counts); the same list again fetches nothing.
  let fetching: AbortController | null = null;
  let lastList = '';
  guest.on('page-favicon-updated', (_event, favicons) => {
    if (!deps.browser()) return;
    const urls = [...new Set(favicons.map((icon) => webPageUrl(icon)).filter((icon): icon is string => icon !== null))].slice(0, FAVICON_TRIES);
    const list = urls.join('\n');
    if (list === lastList) return;
    lastList = list;
    fetching?.abort();
    const controller = new AbortController();
    fetching = controller;
    void (async () => {
      for (const url of urls) {
        const data = await faviconData(guest, url, controller.signal);
        if (guest.isDestroyed() || controller.signal.aborted) return;
        if (data) return send(host, { kind: 'favicon', contentsId: guest.id, url: data });
      }
    })();
  });
  // A page that goes elsewhere asks for its icon again, even the same one.
  guest.on('did-navigate', () => {
    lastList = '';
  });
  guest.once('destroyed', () => fetching?.abort());
  guest.once('destroyed', () => {
    keysToWindow.delete(guest.id);
    // A turn later: a window that closes is half gone now.
    setImmediate(() => heldKeys.drop(guest.id));
    void focusedPages.end(guest);
  });
  // A click in the page gives it the keyboard again, whatever the window's document says.
  guest.on('before-mouse-event', (_event, mouse) => {
    if (mouse.type !== 'mouseDown' || sentByMain()) return;
    keysToWindow.delete(guest.id);
    heldKeys.drop(guest.id);
    if (!focusedPages.has(guest.id)) return;
    if (!host.isDestroyed()) host.executeJavaScript(pressedScript(guest.id)).catch(() => {});
    setTimeout(letFocusGo, PRESSED_MS, guest.id);
  });
  guest.on('before-input-event', (event, input) => {
    // Meant for the page: in the window it would land in the message box, or run a shortcut.
    if (sentByMain()) return;
    heldKeys.first(guest.id);
    const pass = typeIn(input);
    if (heldKeys.send(guest.id, pass)) return event.preventDefault();
    // The window has the focus: what is typed here goes there, as the keyboard would if Chromium had moved it.
    if (keysToWindow.has(guest.id)) {
      event.preventDefault();
      return pass(host.id);
    }
    // Someone here came into the page without a press (Tab): it has the focus for real.
    letFocusGo(guest.id);
    const action = previewKeyAction(input, process.platform, deps.browser());
    if (!action) return;
    event.preventDefault();
    if (action === 'swallow') return;
    if (action === 'reload') return guest.reload();
    if (action === 'hard-reload') return guest.reloadIgnoringCache();
    if (action === 'back') return guest.navigationHistory.canGoBack() && guest.navigationHistory.goBack();
    if (action === 'ahead') return guest.navigationHistory.canGoForward() && guest.navigationHistory.goForward();
    if (host.isDestroyed()) return;
    const keys: WebPreviewKeys = {
      contentsId: guest.id,
      keys: { key: input.key, code: input.code, metaKey: input.meta, ctrlKey: input.control, altKey: input.alt, shiftKey: input.shift },
    };
    host.send(IpcChannel.webPreviewKeys, keys);
  });
}
