import type { KeyboardInputEvent, MouseInputEvent, MouseWheelInputEvent, WebContents } from 'electron';
import type { AgentPageAct } from '@seshboard/protocol/remote-client';
import { keyEvents } from './browserAgentScripts.ts';
import { LOOK_MS } from './heldKeys.ts';

/** Pages someone on another computer uses now, by contents id: such a page gets no screen or mouse here (`pagePermissionAllowed`). */
export const usedElsewhere = new Set<number>();

let sending = false;

/** True while main sends a page such an event: Electron tells the page's listeners inside the call, and nobody here pressed anything. */
export const sentByMain = (): boolean => sending;

export function sendToPage(page: Pick<WebContents, 'sendInputEvent'>, event: MouseInputEvent | MouseWheelInputEvent | KeyboardInputEvent): void {
  sending = true;
  try {
    page.sendInputEvent(event);
  } finally {
    sending = false;
  }
}

/**
 * Runs in the window before a page of its is pressed, or gets Tab, for an agent or someone on another computer. Chromium
 * gives a pressed page the focus, and Tab from the page's last field goes on to a button of the window beside it: what
 * someone types here would go there. So what had the focus gets it back at once, and the window hears none of it: no menu
 * closes and no field thinks you left it. The page keeps its own field.
 *
 * It looks for half a second, and one that comes meanwhile makes it look longer: a press and Tabs can follow each other
 * faster than the focus moves. Two stops for Tab, one on each side of the page, tell a Tab that left the page from
 * someone here who moves the focus themselves, who keeps it where they put it.
 *
 * False when someone here is in the page itself, which keeps the keyboard. Else whose it is: true for the window, or the
 * contents id of another page.
 */
export const keepFocusScript = (contentsId: number, press: boolean): string => `(() => {
  const idOf = (el) => { try { return el?.tagName === 'WEBVIEW' ? el.getWebContentsId() : null; } catch { return null; } };
  const isPage = (el) => idOf(el) === ${contentsId};
  const kept = (window.keptFocus ??= new Map());
  let it = kept.get(${contentsId});
  if (!it) {
    kept.set(${contentsId}, (it = { at: document.activeElement, pressed: false, until: 0 }));
    const page = [...document.querySelectorAll('webview')].find(isPage);
    const stops = [0, 1].map(() => {
      const stop = document.createElement('span');
      stop.tabIndex = 0;
      stop.ariaHidden = 'true';
      stop.dataset.focusStop = '';
      stop.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;outline:none;pointer-events:none';
      return stop;
    });
    page?.before(stops[0]);
    page?.after(stops[1]);
    const ours = (el) => isPage(el) || el?.dataset?.focusStop === '';
    const quiet = (event) => (ours(event.target) || (event.target === it.at && (!event.relatedTarget || ours(event.relatedTarget)))) && event.stopImmediatePropagation();
    const kinds = ['focus', 'blur', 'focusin', 'focusout'];
    for (const kind of kinds) addEventListener(kind, quiet, true);
    it.look = () => {
      const now = document.activeElement;
      if (!ours(now)) it.at = now;
      // The page itself only once for a press: after that, someone here can have clicked in it.
      else if (now !== it.at && (!isPage(now) || it.pressed)) {
        if (isPage(now)) it.pressed = false;
        // By way of the window's document: straight to another page, or to nothing, the keyboard stays with this one.
        stops[0].focus({ preventScroll: true });
        it.at && it.at !== document.body && it.at.isConnected ? it.at.focus({ preventScroll: true }) : stops[0].blur();
      }
    };
    // A key that comes while a stop has the focus: what it types goes to what gets the focus back here.
    addEventListener('keydown', it.look, true);
    // Not on the focus event: a window that isn't in front has none.
    const timer = setInterval(() => {
      it.look();
      if (Date.now() < it.until) return;
      clearInterval(timer);
      for (const kind of kinds) removeEventListener(kind, quiet, true);
      removeEventListener('keydown', it.look, true);
      for (const stop of stops) stop.remove();
      kept.delete(${contentsId});
    }, 4);
  }
  // What the one before it moved goes back first: a second Tab would go on from there, past the stop.
  it.look();
  it.until = Date.now() + ${LOOK_MS};
  ${press ? 'it.pressed = true;' : ''}
  return !isPage(it.at) && (idOf(it.at) ?? true);
})()`;

/**
 * Runs in the window when someone here presses a page that already goes on as if it had the focus (`FocusedPages`): the
 * page hears of no change, so its `<webview>` has no `focus` event, on which the window's menus close.
 */
export const pressedScript = (contentsId: number): string => `(() => {
  const isPage = (el) => { try { return el.getWebContentsId() === ${contentsId}; } catch { return false; } };
  [...document.querySelectorAll('webview')].find(isPage)?.dispatchEvent(new FocusEvent('focus'));
})()`;

/** Select all in the page, in the field you are in there. Electron's own `selectAll` does nothing in a page without the focus. */
export const SELECT_ALL_SCRIPT = `(() => {
  let doc = document;
  while (doc.activeElement?.contentDocument) doc = doc.activeElement.contentDocument;
  doc.execCommand('selectAll');
})()`;

/** The input events for what someone on another computer does in the page (`AgentPageAct`), in a view of this size in its own pixels. Typed text and Select all aren't events. */
export function pageEvents(act: AgentPageAct, view: { width: number; height: number }): Array<MouseInputEvent | MouseWheelInputEvent | KeyboardInputEvent> {
  if ('text' in act || ('key' in act && act.key === 'SelectAll')) return [];
  if ('key' in act) return (keyEvents(act.key) ?? []).map((event) => (act.shift ? { ...event, modifiers: ['shift' as const] } : event));
  // The far edge is still in the page.
  const x = Math.min(Math.floor(act.x * view.width), view.width - 1);
  const y = Math.min(Math.floor(act.y * view.height), view.height - 1);
  // Electron's wheel turns the other way than the DOM's.
  if ('scroll' in act) return [{ type: 'mouseWheel', x, y, deltaX: -act.scroll.x, deltaY: -act.scroll.y, canScroll: true }];
  const move: MouseInputEvent = { type: 'mouseMove', x, y };
  if (act.mouse === 'move') return [move];
  if (act.mouse === 'drag') return [{ ...move, button: 'left', modifiers: ['leftbuttondown'] }];
  const press: MouseInputEvent = { type: act.mouse === 'down' ? 'mouseDown' : 'mouseUp', x, y, button: 'left', clickCount: act.clicks };
  // What the page shows under the pointer comes first, as with a hand on the mouse.
  return act.mouse === 'down' ? [move, press] : [press];
}
