import { create } from 'zustand';
import { browserProfilePartition } from '@seshboard/protocol/client';
import { useWebPreview } from '../../state/webPreviewStore.ts';
import { noteVisit } from '../../state/browserHistory.ts';
import { PAGE_TAB_PREFERENCE, type PageNavigation, type PickedElement } from '@seshboard/protocol/bridge';
import { BROWSER_OWNER, nextZoom } from './browserTabs.ts';
import { crashReloadDelay } from './crashRecovery.ts';
import { throttled } from '../../lib/throttled.ts';
import { parked, pagePlace, type PageSize } from './pagePlace.ts';

/*
 * The web previews' pages, one `<webview>` per browser tab (`browserTabs.ts`), kept at the end of the window's body
 * rather than in the panel: the session view unmounts when you switch to another session, and Electron drops a
 * `<webview>`'s page when it is removed or moved. Each page is drawn over its panel's slot (`registerSlot`), in fixed
 * position, and parked off screen while the slot isn't on show (another tab in front, another session, a hidden pane).
 * A parked page draws nothing, so one whose picture is asked for is in the window meanwhile, too faint to see (`draw`).
 * Pages are keyed by tab id; the host keeps only the ones shown most recently (`livePages`). Why `<webview>` and not
 * `WebContentsView`, the workarounds that needs and when to move: docs/browser.md.
 */

/** The slice of Electron's `<webview>` element the pages use. Its methods throw until the page is attached. */
interface WebviewElement extends HTMLElement {
  loadURL(url: string): Promise<void>;
  canGoBack(): boolean;
  canGoForward(): boolean;
  goBack(): void;
  goForward(): void;
  goToIndex(index: number): void;
  reload(): void;
  reloadIgnoringCache(): void;
  stop(): void;
  getWebContentsId(): number;
  getURL(): string;
  openDevTools(): void;
  closeDevTools(): void;
  isDevToolsOpened(): boolean;
  setZoomFactor(factor: number): void;
  isLoadingMainFrame(): boolean;
  setAudioMuted(muted: boolean): void;
  findInPage(text: string, options?: { forward?: boolean; findNext?: boolean; matchCase?: boolean }): number;
  stopFindInPage(action: 'clearSelection' | 'keepSelection' | 'activateSelection'): void;
}

/** A failed load: where, and Chromium's words for why. */
export interface LoadFailure {
  url: string;
  description: string;
}

/** What a tab's page is doing, for its panel's toolbar. */
export interface PageState {
  loading: boolean;
  back: boolean;
  forward: boolean;
  failure: LoadFailure | null;
  /** The page's process went (`render-process-gone`): it shows nothing until it is reloaded. */
  crashed: boolean;
  /** Find in page: its bar is open, the matches of what was typed (null before a result), and a count that asks for the field's focus. */
  find: { open: boolean; matches: number; active: number; focus: number };
  /** Picking an element for the session's message (`pick`). */
  picking: boolean;
}

const IDLE: PageState = { loading: false, back: false, forward: false, failure: null, crashed: false, find: { open: false, matches: 0, active: 0, focus: 0 }, picking: false };

/** Chromium's code for a load that something else cut short (a new navigation): not a failure. */
const ERR_ABORTED = -3;

/**
 * A page's title, and its address as it moves within the page, reach the store at most this often: a page that ticks
 * (a timer in the title, an address rewritten as you scroll) would redraw the tab list and the toolbar every time.
 */
const NOTE_MS = 300;


export const usePreviewPages = create<{ pages: ReadonlyMap<string, PageState> }>()(() => ({ pages: new Map() }));

/** A tab's page as its toolbar shows it. */
export function usePageState(tabId: string | null): PageState {
  return usePreviewPages((s) => (tabId ? s.pages.get(tabId) : undefined)) ?? IDLE;
}

const setState = (sessionId: string, change: Partial<PageState>) =>
  usePreviewPages.setState((s) => ({ pages: new Map(s.pages).set(sessionId, { ...(s.pages.get(sessionId) ?? IDLE), ...change }) }));

class PreviewPage {
  readonly element: WebviewElement;
  ready = false;
  /** The `seq` of the address it was last asked to load (`SessionWeb.seq`). */
  loaded = -1;
  /** Its tab's browser profile (null: Default), which its partition is. */
  readonly profileId: string | null;
  private readonly off: Array<() => void> = [];

  constructor(
    private readonly sessionId: string,
    host: HTMLElement,
  ) {
    const element = document.createElement('webview') as WebviewElement;
    const tab = useWebPreview.getState().tabs.find((t) => t.id === sessionId);
    // The tab's browser profile, for good: a tab never changes profile, so its page never changes partition.
    this.profileId = tab?.profileId ?? null;
    // The partition and popups before the first address, which attaches it. Main's handler decides where a new window
    // goes (here or the browser); without `allowpopups` the page's links that open one would do nothing.
    element.setAttribute('partition', browserProfilePartition(this.profileId));
    element.setAttribute('allowpopups', '');
    // Which tab it is for: main gives it what it kept of the tab's page in another window (`keepPagesForMove`).
    element.setAttribute('webpreferences', `${PAGE_TAB_PREFERENCE}=${sessionId}`);
    element.dataset.webPreviewPage = sessionId;
    if (this.profileId) element.dataset.webPreviewProfile = this.profileId;
    if (tab) element.dataset.webPreviewOwner = tab.owner;
    // White under the page whatever the theme, as a browser draws it: a page without a background of its own expects that.
    Object.assign(element.style, { position: 'fixed', background: 'white', ...parked() });
    const on = (name: string, listener: (event: Event & Record<string, unknown>) => void) => {
      element.addEventListener(name, listener as EventListener);
      this.off.push(() => element.removeEventListener(name, listener as EventListener));
    };
    // Each also goes in the history (`noteVisit`): an address opened counts as a visit, a new title only names it. The
    // engine folds a reload, or a move to another anchor, into the tab's last visit.
    const visitTab = { id: sessionId, owner: tab?.owner ?? BROWSER_OWNER, profileId: this.profileId };
    const title = throttled<string>(NOTE_MS, (text) => {
      useWebPreview.getState().titled(sessionId, text);
      noteVisit(this.pageUrl(), text, false, visitTab);
    });
    const address = throttled<string>(NOTE_MS, (url) => {
      useWebPreview.getState().shown(sessionId, url);
      noteVisit(url, '', true, visitTab);
      this.sync();
    });
    this.off.push(title.cancel, address.cancel);
    const navigated = (event: Event & Record<string, unknown>) => {
      if (event.isMainFrame === false) return;
      address.push(event.url as string);
    };
    on('page-title-updated', (event) => title.push(String(event.title ?? '')));
    // The icon comes from main, fetched in the page's partition (`WebPreviewHost`, `favicon`).
    // A stopped page loads again by itself a few times (`crashReloadDelay`); past that it shows its notice.
    on('render-process-gone', () => {
      const now = Date.now();
      const delay = crashReloadDelay(this.crashes, now);
      this.crashes = [...this.crashes.filter((at) => now - at < 30_000), now];
      if (delay === null) return setState(sessionId, { crashed: true, loading: false });
      setState(sessionId, { loading: true });
      clearTimeout(this.restart);
      this.restart = setTimeout(() => this.reload(this.tab()?.url ?? null), delay);
    });
    // A click in the page gives the <webview> the focus but no mouse event: the app's menus and popovers close on one.
    on('focus', () => {
      element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    // A page that closes itself (a sign-in popup, opened as a tab, once the provider is done) closes its tab.
    // The New tab a last one leaves takes the focus only from the page itself, never from a message being typed.
    on('close', () => useWebPreview.getState().closeTab(sessionId, { quiet: document.activeElement !== element }));
    on('dom-ready', () => {
      this.ready = true;
      this.sync();
      // A session's page: main then offers its selection and elements for the session's message.
      const id = this.contentsId();
      const owner = this.tab()?.owner;
      if (id && owner && owner !== BROWSER_OWNER) window.seshboard?.markSessionPage(id);
      // Placed before it had an id: main hears it now.
      this.tellPlaced();
      // The tab's zoom and mute, on each new document: Chromium keeps zoom per site, the tab keeps its own.
      this.applyTab();
    });
    // Loading is the page's own document: an iframe that loads late doesn't keep the line going.
    on('did-start-loading', () => setState(sessionId, { loading: this.mainFrameLoading() }));
    on('did-stop-loading', () => {
      setState(sessionId, { loading: false });
      this.sync();
    });
    on('did-navigate', navigated);
    on('did-navigate-in-page', navigated);
    on('did-start-navigation', (event) => {
      if (event.isMainFrame && !event.isSameDocument) setState(sessionId, { failure: null, ...this.findCleared() });
    });
    // Chromium reports the count as it finds; the last report of a search is final.
    on('found-in-page', (event) => {
      const result = event.result as { matches: number; activeMatchOrdinal: number } | undefined;
      if (!result) return;
      const find = this.findState();
      setState(sessionId, { find: { ...find, matches: result.matches, active: result.activeMatchOrdinal } });
    });
    on('did-fail-load', (event) => {
      if (!event.isMainFrame || event.errorCode === ERR_ABORTED) return;
      setState(sessionId, { failure: { url: event.validatedURL as string, description: event.errorDescription as string } });
    });
    host.appendChild(element);
    this.element = element;
  }

  /** When it stopped lately (`render-process-gone`), for `crashReloadDelay`. */
  private crashes: number[] = [];
  private restart: ReturnType<typeof setTimeout> | undefined;

  /** The address the page is on now, which the tab's own may not have caught up with yet. */
  pageUrl(): string | null {
    try {
      return this.element.getURL() || null;
    } catch {
      return null;
    }
  }

  private tab() {
    return useWebPreview.getState().tabs.find((t) => t.id === this.sessionId);
  }

  mainFrameLoading(): boolean {
    try {
      return this.element.isLoadingMainFrame();
    } catch {
      return true;
    }
  }

  /** The tab's zoom and mute on the page now showing. */
  applyTab() {
    const tab = this.tab();
    if (!tab) return;
    this.call((e) => {
      e.setZoomFactor(tab.zoom);
      e.setAudioMuted(tab.muted);
    });
  }

  private sync() {
    try {
      setState(this.sessionId, { back: this.element.canGoBack(), forward: this.element.canGoForward() });
    } catch {
      // Not attached yet.
    }
  }

  private call(run: (element: WebviewElement) => void) {
    if (!this.ready) return;
    try {
      run(this.element);
    } catch {
      // Not attached yet.
    }
  }

  load(url: string) {
    setState(this.sessionId, { failure: null, crashed: false });
    if (!this.ready) this.element.setAttribute('src', url);
    else void this.element.loadURL(url).catch(() => {}); // A failure shows through did-fail-load.
  }

  /** Loads the page again; `hard` skips the cache, so changed scripts, styles and pictures come back fresh. */
  reload(url: string | null, hard = false) {
    setState(this.sessionId, { failure: null, crashed: false });
    if (this.ready) this.call((e) => (hard ? e.reloadIgnoringCache() : e.reload()));
    else if (url) this.load(url);
  }

  /**
   * Stops the load. Not behind `ready`: a page's first load is the one that most needs stopping, and it hasn't reached
   * `dom-ready` yet. The `<webview>` takes the call as soon as it is attached; before that there is nothing to stop.
   */
  stop = () => {
    try {
      this.element.stop();
    } catch {
      // Not attached yet.
    }
  };
  /** The page's developer tools, in a window of their own; again closes them. */
  devTools = () => this.call((e) => (e.isDevToolsOpened() ? e.closeDevTools() : e.openDevTools()));
  /** Zooms the page a step in (1) or out (-1) through Chrome's levels, or back to 100% (0), and keeps it with the tab. */
  zoom = (step: 1 | -1 | 0) => {
    const tab = this.tab();
    if (!tab) return;
    useWebPreview.getState().zoomTo(tab.id, nextZoom(tab.zoom, step));
    this.applyTab();
  };
  /** Mutes the page, or lets it play sound again, and keeps that with the tab. */
  mute = (muted: boolean) => {
    useWebPreview.getState().setMuted(this.sessionId, muted);
    this.applyTab();
  };
  private findState() {
    return usePreviewPages.getState().pages.get(this.sessionId)?.find ?? IDLE.find;
  }

  /** A navigation drops Chromium's matches; the bar stays open, empty of results. */
  private findCleared(): Pick<PageState, 'find'> {
    return { find: { ...this.findState(), matches: 0, active: 0 } };
  }

  /** Opens the find bar, or gives its field the focus again when it is open. */
  openFind = () => {
    const find = this.findState();
    setState(this.sessionId, { find: { ...find, open: true, focus: find.focus + 1 } });
  };

  /** Looks for `text` (a new word from the first match; the same word, `step` moves to the next or previous); an empty one clears. */
  find = (text: string, step: 'new' | 'next' | 'previous' = 'new') => {
    if (!text) return this.clearFind();
    this.call((e) => {
      e.findInPage(text, { forward: step !== 'previous', findNext: step !== 'new' });
    });
  };

  private clearFind() {
    this.call((e) => e.stopFindInPage('clearSelection'));
    setState(this.sessionId, this.findCleared());
  }

  /** Closes the find bar and clears the highlights; the page takes the keyboard back. */
  closeFind = () => {
    this.clearFind();
    setState(this.sessionId, { find: { ...this.findState(), open: false } });
    this.call((e) => e.focus());
  };

  /**
   * Pick an element on a session's page for its message: the page outlines what is under the pointer until a click
   * picks it. Null when the pick ends without one (Escape, `cancelPick`, a navigation), or one is running already.
   */
  async pick(): Promise<PickedElement | null> {
    const id = this.contentsId();
    const state = usePreviewPages.getState().pages.get(this.sessionId);
    if (!id || !window.seshboard || state?.picking) return null;
    setState(this.sessionId, { picking: true });
    try {
      return await window.seshboard.pickElement(id);
    } catch {
      return null;
    } finally {
      setState(this.sessionId, { picking: false });
    }
  }

  cancelPick = () => {
    const id = this.contentsId();
    if (id) window.seshboard?.cancelPick(id);
  };

  back = () => this.call((e) => e.goBack());
  forward = () => this.call((e) => e.goForward());
  /** Goes to an entry of the page's back and forward list (the menus on Back and Forward). */
  goToIndex = (index: number) => this.call((e) => e.goToIndex(index));

  /** The page's back and forward list, from main; null before it is attached or outside the app. */
  async navigation(): Promise<PageNavigation | null> {
    const id = this.contentsId();
    if (id === null || !window.seshboard?.pageNavigation) return null;
    try {
      return await window.seshboard.pageNavigation(id);
    } catch {
      return null;
    }
  }

  /**
   * Its `<webview>`'s contents id, or null before it is attached. Not only once `ready`: main sends a page's icon as
   * soon as the page declares it, often before `dom-ready` on a large page, and the icon would find no tab.
   */
  contentsId(): number | null {
    try {
      return this.element.getWebContentsId();
    } catch {
      return null;
    }
  }

  /** Over its slot now, for you to see. */
  placed = false;
  private drawnUntil = 0;
  /** Its size when it was last over its slot, kept out of sight. */
  private size: PageSize | undefined;

  /** Keeps it drawn for `ms` from now, also while its slot isn't on show; 0 ends that. */
  draw(ms: number) {
    this.drawnUntil = performance.now() + ms;
    placePages();
  }

  /** What main knows of `placed`: it refuses full screen to a page out of sight. */
  private told = false;
  private tellPlaced() {
    const id = this.placed === this.told ? null : this.contentsId();
    if (id === null) return;
    this.told = this.placed;
    window.seshboard?.setPageOnScreen(id, this.placed);
  }

  /** Over `rect`, or with null out of sight: parked off screen, or in the window but too faint to see (`draw`). */
  place(rect: DOMRect | null) {
    this.placed = rect !== null;
    if (rect) this.size = rect;
    const { faint, box: next } = pagePlace(rect, performance.now(), this.drawnUntil, this.size);
    // An attribute and not a style: `setPointer` has the pointer in the element's style (styles.css).
    if (this.element.hasAttribute('data-web-preview-faint') !== faint) this.element.toggleAttribute('data-web-preview-faint', faint);
    const style = this.element.style;
    if (style.left !== next.left || style.top !== next.top || style.width !== next.width || style.height !== next.height) Object.assign(style, next);
    this.tellPlaced();
    // In full screen a page covers the whole window, also one out of sight: it leaves it as it goes there.
    if (!rect && document.fullscreenElement === this.element) void document.exitFullscreen().catch(() => {});
  }

  /** While the panel is resized: the page would take the pointer as it crosses it. */
  setPointer(on: boolean) {
    this.element.style.pointerEvents = on ? '' : 'none';
  }

  destroy() {
    clearTimeout(this.restart);
    this.off.splice(0).forEach((off) => off());
    this.element.remove();
    usePreviewPages.setState((s) => {
      const pages = new Map(s.pages);
      pages.delete(this.sessionId);
      return { pages };
    });
  }
}

const pages = new Map<string, PreviewPage>();
const slots = new Map<string, HTMLElement>();
let host: HTMLElement | null = null;
/** A slot or its session view changing size (a drag, the sidebar folding) moves the page with it. */
let resized: ResizeObserver | null = null;
/** A look now and then, for a move nothing reports (a pane swapped, a view scrolled): only while there are pages. */
let fallback: ReturnType<typeof setInterval> | undefined;
const FALLBACK_MS = 400;

/** A tab's page, once the host made it. */
export const previewPage = (tabId: string): PreviewPage | undefined => pages.get(tabId);

/** The tab whose page has this contents id (the main process names pages by it). */
export function tabOfContents(contentsId: number): string | undefined {
  for (const [tabId, page] of pages) if (page.contentsId() === contentsId) return tabId;
  return undefined;
}

/** An owner's pages are about to go to another window: main keeps what they hold for the tabs' next pages. Before they are dropped. */
export function keepPagesForMove(owner: string): void {
  const tabs = new Set(useWebPreview.getState().tabs.filter((t) => t.owner === owner).map((t) => t.id));
  const kept = [...pages].flatMap(([tabId, page]) => {
    const contentsId = tabs.has(tabId) ? page.contentsId() : null;
    // The tab goes with the address its page is on: main gives a page back only at its own address (`NOTE_MS`).
    const url = contentsId === null || page.mainFrameLoading() ? null : page.pageUrl();
    if (url) useWebPreview.getState().shown(tabId, url);
    return contentsId === null ? [] : [{ tabId, contentsId }];
  });
  if (kept.length) window.seshboard?.keepBrowserPages(kept);
}

/** Makes or drops pages so there is one per tab in `wanted`. */
export function keepPages(wanted: ReadonlySet<string>): void {
  if (!host) {
    host = document.createElement('div');
    host.dataset.webPreviewHost = '';
    document.body.appendChild(host);
  }
  for (const [sessionId, page] of pages) {
    if (wanted.has(sessionId)) continue;
    page.destroy();
    pages.delete(sessionId);
  }
  for (const sessionId of wanted) if (!pages.has(sessionId)) pages.set(sessionId, new PreviewPage(sessionId, host));
  if (pages.size > 0) fallback ??= setInterval(placePages, FALLBACK_MS);
  else {
    clearInterval(fallback);
    fallback = undefined;
  }
  placePages();
}

/** The panel's slot for a session's page; null as it goes. The page is drawn over it while it is on show. */
export function registerSlot(sessionId: string, slot: HTMLElement | null): void {
  resized ??= new ResizeObserver(() => placePages());
  const before = slots.get(sessionId);
  if (before && before !== slot) {
    resized.unobserve(before);
    const view = before.closest('[data-current-session]');
    if (view) resized.unobserve(view);
  }
  if (slot) {
    slots.set(sessionId, slot);
    resized.observe(slot);
    const view = slot.closest('[data-current-session]');
    if (view) resized.observe(view);
  } else slots.delete(sessionId);
  placePages();
}

/** Where a slot is on screen, or null when it isn't (hidden, covered by the panel's own notice, or off screen). */
function slotRect(slot: HTMLElement | undefined): DOMRect | null {
  if (!slot?.isConnected || slot.dataset.covered !== undefined || !slot.checkVisibility({ visibilityProperty: true })) return null;
  const rect = slot.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.left < window.innerWidth ? rect : null;
}

/** Puts every page over its slot, or parks it. */
export function placePages(): void {
  for (const [sessionId, page] of pages) page.place(slotRect(slots.get(sessionId)));
}
