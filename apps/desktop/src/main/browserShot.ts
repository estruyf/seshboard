import { BLOCKED, blockedResult, type BrowserToolResult } from '@seshboard/protocol/bridge';

/*
 * The browser tool `screenshot` (docs/browser.md, Agents in the browser): what to try, in order, and what to say when
 * nothing gave a picture. Pure, so it is tested without Electron.
 *
 * `capturePage` copies the page's last frame from the compositor. A page with nothing drawn has no frame to copy and
 * Electron rejects with the name of Chromium's copy error (`UnknownVizError`, `VizSentEmptyBitmap`) or gives an empty
 * image: the page has not painted since it was shown, or the window is minimized or hidden. The DevTools protocol's
 * `Page.captureScreenshot` asks the page for a new frame first and keeps it visible while it copies. So it is the
 * fallback for a page on screen, and comes first for one that isn't, whose last frame may be an old one. None of those
 * error names is for the agent: it gets a sentence that says what to do.
 */

/** One way to take the picture. `repaint`: ask for a full repaint, wait for it, then `capture` again. */
export type ShotAttempt = 'capture' | 'repaint' | 'devtools';

/** Why an attempt gave no picture. */
export type ShotFailure = 'not-drawn' | 'gone' | 'busy' | 'other';

/** Where the page is when the screenshot is asked for. */
export interface ShotPlace {
  /** The page is over its slot in the window, so not drawn too faint to see (null: the window didn't say). */
  onScreen: boolean | null;
  /** The window is minimized, or hidden. */
  windowHidden: boolean;
}

/** Electron's `capturePage` rejections that mean the compositor had no frame of the page to copy. */
const NOT_DRAWN = new Set(['UnknownVizError', 'VizSentEmptyBitmap', 'EmbeddingTokenChanged', 'Not implemented', 'empty', 'timeout']);

/** The attempts for a page in `place`, in order. A page on screen may only need to paint once more. */
export function shotAttempts(place: ShotPlace): ShotAttempt[] {
  return place.onScreen && !place.windowHidden ? ['capture', 'repaint', 'devtools'] : ['devtools', 'capture'];
}

/**
 * What an attempt's error says. `message` is Electron's rejection, `empty` for an empty image, `timeout` when it
 * didn't answer, `debugger` when someone else's debugger holds the page (the DevTools attempt can't run).
 */
export function shotFailure(message: string): ShotFailure {
  const text = message.trim();
  if (NOT_DRAWN.has(text)) return 'not-drawn';
  if (text === 'Frame Gone' || /destroyed|crashed|gone/i.test(text)) return 'gone';
  if (text === 'debugger') return 'busy';
  return 'other';
}

/** The panel itself is what is missing: the conversation's card can show it (`blocked.ts`). A window that is hidden, or a page that went away, is not. */
const panelHidden = (place: ShotPlace, errors: readonly string[]): boolean => place.onScreen === false && !place.windowHidden && !errors.map(shotFailure).includes('gone');

/** What the agent gets when no attempt gave a picture: the panel's card, or only a sentence. */
export const shotRefusal = (place: ShotPlace, errors: readonly string[]): BrowserToolResult => (panelHidden(place, errors) ? blockedResult('browser-hidden') : { text: shotFailureText(place, errors), error: true });

/** The sentence the agent gets when no attempt gave a picture. `errors` are the attempts' messages, in order. */
export function shotFailureText(place: ShotPlace, errors: readonly string[]): string {
  const failures = errors.map(shotFailure);
  const fallback = 'snapshot and read still read the page.';
  if (failures.includes('gone')) return 'The page went away while Seshboard took the picture. Use open to load it again.';
  if (place.windowHidden) return `Seshboard’s window is minimized or hidden, so the page is not drawn. Show the window and try again. ${fallback}`;
  if (panelHidden(place, errors)) return BLOCKED['browser-hidden'].agentText;
  // A cause the agent may act on, as Electron said it; the compositor's own names never.
  const other = errors.find((error) => shotFailure(error) === 'other');
  if (other) return `The screenshot failed: ${other.trim()}. ${fallback}`;
  return `The page did not draw a picture just now. Try again in a moment, or bring Seshboard’s window to the front. ${fallback}`;
}

/** The slice of a page's `WebContents` that `answered` needs. */
export interface LoadingPage {
  getURL(): string;
  isWaitingForResponse(): boolean;
  isDestroyed(): boolean;
}

/**
 * Whether the page has something to draw, waiting up to `ms` for it: one that was dropped to save memory loads again
 * for its picture, and DevTools gives no picture of a page asked before its site answered, not even later.
 */
export async function answered(page: LoadingPage, ms: number): Promise<boolean> {
  const until = performance.now() + ms;
  while (!page.isDestroyed() && (!page.getURL() || page.isWaitingForResponse())) {
    if (performance.now() > until) return false;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return true;
}

/**
 * Puts a picture on white, in place, as the panel shows the page: one without a background of its own is transparent,
 * which JPEG makes black. `pixels` are Electron's (four bytes each, the last its opacity, the colours multiplied by it).
 */
export function onWhite(pixels: Uint8Array): void {
  for (let i = 0; i < pixels.length; i += 4) {
    const missing = 255 - pixels[i + 3]!;
    if (missing === 0) continue;
    for (let c = i; c < i + 3; c++) pixels[c] = Math.min(255, pixels[c]! + missing);
    pixels[i + 3] = 255;
  }
}
