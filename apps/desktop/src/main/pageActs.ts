import type { WebContents } from 'electron';
import { siteOf, type AgentPageAct } from '@seshboard/protocol/client';
import { keepFocusScript, pageEvents, SELECT_ALL_SCRIPT, sendToPage } from './pageInput.ts';
import type { PageStream } from './pageStream.ts';

/** Text goes into a page by another path than keys and clicks, and overtakes one sent just before it. A millisecond was enough when measured. */
const TEXT_AFTER_MS = 5;
/** A page or window that hangs doesn't hold up what comes after. */
const ANSWER_MS = 2_000;

type ActedPage = Pick<WebContents, 'id' | 'isDestroyed' | 'getURL' | 'getZoomFactor' | 'sendInputEvent' | 'insertText' | 'executeJavaScript' | 'hostWebContents'>;

/** One take over of a session's page. */
interface Use {
  /** Where the mouse button is down now. */
  pressed: { stream: PageStream; x: number; y: number } | null;
}

export interface PageActsDeps {
  enabled(): boolean;
  /** The pictures of a session's page now. */
  stream(sessionId: string): PageStream | null;
  /** The window took the focus back from this page: what is typed there goes to the window. */
  keysToWindow(contentsId: number): void;
}

const soon = async <T>(work: Promise<T>): Promise<T | undefined> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), ANSWER_MS)));
  return Promise.race([work.catch(() => undefined), late]).finally(() => clearTimeout(timer));
};

/** What people on other computers do in the pages they took over, by session, until they no longer have them. */
export class PageActs {
  private readonly uses = new Map<string, Use>();

  constructor(private readonly deps: PageActsDeps) {}

  /** They no longer have the page: what still waits stays undone, and a mouse button that is down comes up. */
  end(sessionId: string): void {
    const use = this.uses.get(sessionId);
    this.uses.delete(sessionId);
    if (use?.pressed) void this.release(use, false);
  }

  /** False when it was not done: only in the page they see now, so nothing without a picture. */
  async act(sessionId: string, input: AgentPageAct): Promise<boolean> {
    let use = this.uses.get(sessionId);
    if (!use) this.uses.set(sessionId, (use = { pressed: null }));
    const stream = this.deps.stream(sessionId);
    // Always, and in the page it is down in: that one can have no picture any more, or another tab came in its place.
    if ('mouse' in input && input.mouse === 'up') {
      if (use.pressed?.stream === stream && stream?.live && stream.view.width) Object.assign(use.pressed, placeOf(input, stream));
      await this.release(use, true, input.clicks);
      return true;
    }
    if (!stream?.view.width) return false;
    const page = stream.page as unknown as ActedPage;
    /** Asked again after each wait: it can be taken back meanwhile, or the page can go or lead to another site. */
    const may = () =>
      this.uses.get(sessionId) === use && this.deps.enabled() && stream.live && !page.isDestroyed() && (input.site === undefined || ('mouse' in input && input.mouse !== 'down') || input.site === siteOf(page.getURL()));
    if (!may()) return false;
    if ('mouse' in input && input.mouse === 'drag') {
      // Its press was not done here.
      if (use.pressed?.stream !== stream) return false;
      Object.assign(use.pressed, placeOf(input, stream));
      if (stream.drag.move(pagePlace(use.pressed, page))) return true;
    }
    if ('mouse' in input && input.mouse === 'down') {
      // The page before this one, when the tab changed during a press.
      if (use.pressed) await this.release(use, false);
      const place = placeOf(input, stream);
      const [kept] = await Promise.all([this.keepFocus(page), soon(stream.drag.press(pagePlace(place, page)))]);
      if (!may() || !kept) {
        void stream.drag.release(pagePlace(place, page), false);
        return false;
      }
      use.pressed = { stream, ...place };
    }
    // From the page's last field it goes on in the window.
    if ('key' in input && input.key === 'Tab' && (!(await this.keepFocus(page, true)) || !may())) return false;
    for (const event of pageEvents(input, stream.view)) sendToPage(page, event);
    if ('text' in input) {
      await new Promise((resolve) => setTimeout(resolve, TEXT_AFTER_MS));
      if (!may()) return false;
      await soon(page.insertText(input.text));
    }
    if ('key' in input && input.key === 'SelectAll') await soon(page.executeJavaScript(SELECT_ALL_SCRIPT, true));
    return true;
  }

  /** Whoever types in the window there keeps the keyboard. False without the window's answer: then what follows would take it from them. */
  private async keepFocus(page: ActedPage, leaves = false): Promise<boolean> {
    const kept = await soon(Promise.resolve(page.hostWebContents?.executeJavaScript(keepFocusScript(page.id, leaves))));
    if (kept === true) this.deps.keysToWindow(page.id);
    return typeof kept === 'boolean';
  }

  /** The button comes up at its last place. What the page drags is only dropped (`drop`) when that person let go themselves. */
  private async release(use: Use, drop: boolean, clicks = 1): Promise<void> {
    const { pressed } = use;
    use.pressed = null;
    if (!pressed) return;
    const page = pressed.stream.page as unknown as ActedPage;
    if (page.isDestroyed()) return;
    const dropped = soon(pressed.stream.drag.release(pagePlace(pressed, page), drop));
    if (drop) await dropped;
    if (!page.isDestroyed()) sendToPage(page, { type: 'mouseUp', x: pressed.x, y: pressed.y, button: 'left', clickCount: clicks });
  }
}

const placeOf = (act: AgentPageAct, stream: PageStream): { x: number; y: number } => {
  const { x, y } = pageEvents(act, stream.view).at(-1) as { x: number; y: number };
  return { x, y };
};

/** DevTools counts a drag in the page's own pixels, an input event in the window's. */
const pagePlace = (at: { x: number; y: number }, page: ActedPage) => ({ x: at.x / page.getZoomFactor(), y: at.y / page.getZoomFactor() });
