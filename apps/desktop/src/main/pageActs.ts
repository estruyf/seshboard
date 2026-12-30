import type { WebContents } from 'electron';
import { siteOf, type AgentPageAct } from '@seshboard/protocol/client';
import { keepFocusScript, pageEvents, SELECT_ALL_SCRIPT, sendToPage, usedElsewhere } from './pageInput.ts';
import type { KeysFor } from './heldKeys.ts';
import type { PageStream } from './pageStream.ts';

/** Text goes into a page by another path than keys and clicks, and overtakes one sent just before it. A millisecond was enough when measured. */
const TEXT_AFTER_MS = 5;
/** A Tab that leaves the page takes a moment to move the focus in the window, and the next one waits for that. */
const TAB_MS = 10;
/** A page or window that hangs doesn't hold up what comes after. */
const ANSWER_MS = 2_000;

type ActedPage = Pick<WebContents, 'id' | 'isDestroyed' | 'getURL' | 'getZoomFactor' | 'sendInputEvent' | 'insertText' | 'mainFrame' | 'hostWebContents'>;

/** One take over of a session's page. */
interface Use {
  /** Where the mouse button is down now. */
  pressed: { stream: PageStream; x: number; y: number } | null;
  /** The pages it did something in, by contents id. */
  pages: Set<number>;
}

export interface PageActsDeps {
  enabled(): boolean;
  /** The pictures of a session's page now. */
  stream(sessionId: string): PageStream | null;
  /** The page in them is still the agent's, not one that someone here went to in its tab. */
  agents(sessionId: string): Promise<boolean>;
  /** This page is pressed next, and the window gives the keyboard back to who had it. */
  keepKeyboard(contentsId: number, to: KeysFor): Promise<void>;
}

const soon = async <T>(work: Promise<T>): Promise<T | undefined> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), ANSWER_MS)));
  return Promise.race([work.catch(() => undefined), late]).finally(() => clearTimeout(timer));
};

/**
 * Whoever types in the window keeps the keyboard, for a press (`press`) or a Tab main sends the page next. False without
 * the window's answer: then what follows would take it from them.
 */
export async function keepFocus(page: Pick<WebContents, 'id' | 'hostWebContents'>, press: boolean, keepKeyboard: PageActsDeps['keepKeyboard']): Promise<boolean> {
  const kept = await soon(Promise.resolve(page.hostWebContents?.executeJavaScript(keepFocusScript(page.id, press))));
  if (kept) await keepKeyboard(page.id, kept === true ? null : (kept as number));
  return kept !== undefined;
}

/** What people on other computers do in the pages they took over, by session, until they no longer have them. */
export class PageActs {
  private readonly uses = new Map<string, Use>();

  constructor(private readonly deps: PageActsDeps) {}

  /** They no longer have the page: what still waits stays undone, and a mouse button that is down comes up. */
  end(sessionId: string): void {
    const use = this.uses.get(sessionId);
    this.uses.delete(sessionId);
    if (!use) return;
    for (const id of use.pages) usedElsewhere.delete(id);
    void this.release(use, false);
  }

  /** False when it was not done: only in the page they see now, so nothing without a picture. */
  async act(sessionId: string, input: AgentPageAct): Promise<boolean> {
    let use = this.uses.get(sessionId);
    if (!use) this.uses.set(sessionId, (use = { pressed: null, pages: new Set() }));
    const stream = this.deps.stream(sessionId);
    // Always, and in the page it is down in: that one can have no picture any more, or another tab came in its place.
    if ('mouse' in input && input.mouse === 'up') {
      if (use.pressed?.stream === stream && stream?.live && stream.view.width) Object.assign(use.pressed, placeOf(input, stream));
      // On another site it lets go of nothing that was meant for it.
      const page = use.pressed?.stream.page as unknown as ActedPage | undefined;
      await this.release(use, !page || page.isDestroyed() || sameSite(input, page), input.clicks);
      return true;
    }
    if (!stream?.view.width) return false;
    const page = stream.page as unknown as ActedPage;
    /** Asked again after each wait: it can be taken back meanwhile, or the page can go or lead to another site. */
    const may = () =>
      this.uses.get(sessionId) === use && this.deps.enabled() && stream.live && !page.isDestroyed() && (('mouse' in input && input.mouse !== 'down') || sameSite(input, page));
    if (!may() || !(await this.deps.agents(sessionId)) || !may()) return false;
    use.pages.add(page.id);
    usedElsewhere.add(page.id);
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
      const caught = soon(stream.drag.press(pagePlace(place, page)));
      const press = stream.drag.presses;
      const [kept] = await Promise.all([keepFocus(page, true, this.deps.keepKeyboard), caught]);
      if (!may() || !kept) {
        if (stream.drag.presses === press && !page.isDestroyed()) void stream.drag.release(pagePlace(place, page), false);
        return false;
      }
      use.pressed = { stream, ...place };
    }
    // From the page's last field it goes on in the window.
    if ('key' in input && input.key === 'Tab' && (!(await keepFocus(page, false, this.deps.keepKeyboard)) || !may())) return false;
    for (const event of pageEvents(input, stream.view)) sendToPage(page, event);
    if ('key' in input && input.key === 'Tab') await new Promise((resolve) => setTimeout(resolve, TAB_MS));
    if ('text' in input) {
      await new Promise((resolve) => setTimeout(resolve, TEXT_AFTER_MS));
      if (!may()) return false;
      await soon(page.insertText(input.text));
    }
    if ('key' in input && input.key === 'SelectAll') {
      // The page's own `executeJavaScript` waits for a page that loads, and would run in the next one.
      await soon(page.mainFrame.executeJavaScript(SELECT_ALL_SCRIPT, true));
    }
    return true;
  }

  /** The button comes up. Only when that person let go themselves (`drop`) at its last place: elsewhere it neither clicks nor drops. */
  private async release(use: Use, drop: boolean, clicks = 1): Promise<void> {
    const { pressed } = use;
    use.pressed = null;
    if (!pressed) return;
    const page = pressed.stream.page as unknown as ActedPage;
    if (page.isDestroyed()) return;
    const dropped = soon(pressed.stream.drag.release(pagePlace(pressed, page), drop));
    if (drop) await dropped;
    if (!page.isDestroyed()) sendToPage(page, { type: 'mouseUp', ...(drop ? { x: pressed.x, y: pressed.y } : OUTSIDE), button: 'left', clickCount: clicks });
  }
}

/** Next to the page. */
const OUTSIDE = { x: -1, y: -1 };

const sameSite = (act: AgentPageAct, page: ActedPage): boolean => act.site === undefined || act.site === siteOf(page.getURL());

const placeOf = (act: AgentPageAct, stream: PageStream): { x: number; y: number } => {
  const { x, y } = pageEvents(act, stream.view).at(-1) as { x: number; y: number };
  return { x, y };
};

/** DevTools counts a drag in the page's own pixels, an input event in the window's. */
const pagePlace = (at: { x: number; y: number }, page: ActedPage) => ({ x: at.x / page.getZoomFactor(), y: at.y / page.getZoomFactor() });
