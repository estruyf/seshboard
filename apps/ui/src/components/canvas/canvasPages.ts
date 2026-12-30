/*
 * The canvases' pages (docs/canvases.md), one `<webview>` per session and canvas, kept at the end of the window's body
 * rather than in the panel, as the browser's pages are (`webPreviewPages.ts`): Electron drops a `<webview>`'s page when
 * it is removed, and the panel is removed whenever another panel or session comes to the front. Each page is drawn over
 * its panel's slot, in fixed position, and parked off screen while the slot isn't on show. So what you typed in a
 * canvas is still there when you come back to it.
 */

/** The slice of Electron's `<webview>` the pages use. Until its page is attached, each of these throws at once, also the ones with a promise. */
export interface CanvasWebview extends HTMLElement {
  reload(): void;
  insertCSS(css: string): Promise<string>;
  removeInsertedCSS(key: string): Promise<void>;
}

interface CanvasPage {
  element: CanvasWebview;
  url: string;
  partition: string;
  slot: HTMLElement | null;
  frame: number | null;
  /** When it was last on show: the pages kept are the ones shown most recently. */
  shownAt: number;
  /** The theme's colours in the page now (`insertCSS`'s key), to take out when the theme changes. */
  themeKey: string | null;
}

/** Where a page goes while its slot isn't on show: still running, out of sight. */
const PARKED = { left: '-100000px', top: '0px', width: '800px', height: '600px' };
/** At most this many pages stay alive in a window; the one shown longest ago goes first. */
export const CANVAS_PAGES_KEPT = 6;

const pages = new Map<string, CanvasPage>();

/** Seshboard's theme colours as CSS variables (`canvasThemeCss`), added to every canvas page. */
let themeCss = '';

/**
 * Puts the theme's colours in the page, in place of the ones it had. A page that isn't ready yet gets them on
 * `dom-ready`, which also comes after every reload and navigation, when the page lost them.
 */
function applyTheme(page: CanvasPage): void {
  const old = page.themeKey;
  page.themeKey = null;
  const element = page.element;
  // Both called inside a promise, so a throw is a rejection too: this runs in an effect, where one takes down the window.
  // A page that had the colours can be without its contents again.
  if (old) void Promise.resolve().then(() => element.removeInsertedCSS(old)).catch(() => {});
  if (!themeCss) return;
  const css = themeCss;
  Promise.resolve()
    .then(() => element.insertCSS(css))
    .then((key) => {
      if (css === themeCss && pages.get(element.dataset.canvasKey ?? '') === page) page.themeKey = key;
      else void element.removeInsertedCSS(key).catch(() => {});
    })
    // Not ready yet (no page loaded): dom-ready adds them.
    .catch(() => {});
}

/** The theme changed: every canvas page gets the new colours. */
export function setCanvasPagesTheme(css: string): void {
  if (css === themeCss) return;
  themeCss = css;
  for (const page of pages.values()) applyTheme(page);
}

/** A page's key: the session that shows it and the canvas. */
export const canvasPageKey = (sessionId: string, canvasId: string): string => `${sessionId}\n${canvasId}`;

/** A session went on under another id (/clear): its pages are the new one's, so they stay as they are, not loaded again. */
export function moveCanvasPages(from: string, to: string): void {
  const prefix = canvasPageKey(from, '');
  for (const [key, page] of [...pages]) {
    if (!key.startsWith(prefix)) continue;
    const next = canvasPageKey(to, key.slice(prefix.length));
    page.element.dataset.canvasKey = next;
    pages.delete(key);
    pages.set(next, page);
  }
}

/** Which pages go when there are more than `kept`: the parked ones shown longest ago. Pure, for its test. */
export function pagesToDrop(all: ReadonlyArray<{ key: string; shown: boolean; shownAt: number }>, kept = CANVAS_PAGES_KEPT): string[] {
  const over = all.length - kept;
  if (over <= 0) return [];
  return all
    .filter((page) => !page.shown)
    .sort((a, b) => a.shownAt - b.shownAt)
    .slice(0, over)
    .map((page) => page.key);
}

function place(page: CanvasPage): void {
  const slot = page.slot;
  const rect = slot?.isConnected && slot.checkVisibility({ visibilityProperty: true }) ? slot.getBoundingClientRect() : null;
  const next = rect && rect.width > 0 && rect.height > 0 ? { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` } : PARKED;
  const style = page.element.style;
  if (style.left !== next.left || style.top !== next.top || style.width !== next.width || style.height !== next.height) Object.assign(style, next);
}

/** Follows the slot while it is on show: a dragged panel edge, the log opening under the page, a resized window. */
function follow(page: CanvasPage): void {
  if (page.frame !== null) cancelAnimationFrame(page.frame);
  const step = () => {
    place(page);
    page.frame = page.slot ? requestAnimationFrame(step) : null;
  };
  step();
}

/**
 * Shows the canvas's page over `slot`, making it when there is none (or when the canvas now serves another address).
 * Returns what to call when the slot goes: the page is parked, not dropped.
 */
export function showCanvasPage(key: string, canvasId: string, url: string, partition: string, slot: HTMLElement): () => void {
  let page = pages.get(key);
  if (page && (page.url !== url || page.partition !== partition)) {
    dropCanvasPage(key);
    page = undefined;
  }
  if (!page) {
    const element = document.createElement('webview') as CanvasWebview;
    // The partition before the address, which attaches it. Main checks both (`webviewAllowed`).
    element.setAttribute('partition', partition);
    element.setAttribute('src', url);
    element.dataset.canvasPage = canvasId;
    element.dataset.canvasKey = key;
    // White under the page whatever the theme, as a browser draws it: a page without a background of its own expects that.
    Object.assign(element.style, { position: 'fixed', background: 'white', ...PARKED });
    const made: CanvasPage = { element, url, partition, slot: null, frame: null, shownAt: 0, themeKey: null };
    // A new document has none of the inserted CSS: each load gets the colours again.
    element.addEventListener('dom-ready', () => {
      made.themeKey = null;
      applyTheme(made);
    });
    document.body.append(element);
    page = made;
    pages.set(key, page);
  }
  const shown = page;
  shown.slot = slot;
  shown.shownAt = Date.now();
  follow(shown);
  for (const old of pagesToDrop([...pages].map(([k, p]) => ({ key: k, shown: p.slot !== null, shownAt: p.shownAt })))) dropCanvasPage(old);
  return () => {
    if (shown.slot !== slot) return;
    shown.slot = null;
    place(shown);
  };
}

export const canvasPageElement = (key: string): CanvasWebview | null => pages.get(key)?.element ?? null;

/** Loads a page again. One that isn't attached yet has its first load still to come, so there is nothing to do. */
export function reloadCanvasPage(key: string): void {
  try {
    pages.get(key)?.element.reload();
  } catch {
    // Not attached yet. A throw here would take down the window from an effect.
  }
}

/** Removes a page: its canvas closed, stopped or changed. */
export function dropCanvasPage(key: string): void {
  const page = pages.get(key);
  if (!page) return;
  if (page.frame !== null) cancelAnimationFrame(page.frame);
  page.slot = null;
  page.element.remove();
  pages.delete(key);
}

/** Removes the pages of canvases no session has open any more. */
export function keepCanvasPages(open: ReadonlySet<string>): void {
  for (const key of [...pages.keys()]) if (!open.has(key)) dropCanvasPage(key);
}
