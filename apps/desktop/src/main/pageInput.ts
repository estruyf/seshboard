import type { KeyboardInputEvent, MouseInputEvent, MouseWheelInputEvent, WebContents } from 'electron';
import type { AgentPageAct } from '@seshboard/protocol/remote-client';
import { keyEvents } from './browserAgentScripts.ts';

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
 * Runs in the window before a page of its is pressed for someone on another computer. Chromium gives a pressed page the
 * focus, and what someone types here would go on in that page. So what had the focus gets it back at once, and the
 * window hears none of it: no menu closes and no field thinks you left it. The page keeps its own field. True when it
 * does that: the keyboard itself can stay with the page (`keysToWindow`), so main sends its keys to the window.
 *
 * `leaves`: before Tab, which from the page's last field goes on to a button of the window, beside the page. Then the
 * focus comes back from wherever it went. Shorter, as someone here can also move it. The next Tab can come before it is
 * back: `keptFocus` is where it was.
 */
export const keepFocusScript = (contentsId: number, leaves = false): string => `(() => {
  const pressed = (el) => { try { return el?.tagName === 'WEBVIEW' && el.getWebContentsId() === ${contentsId}; } catch { return false; } };
  const at = window.keptFocus ?? document.activeElement;
  if (pressed(at)) return false;
  const left = () => { const now = document.activeElement; return ${leaves ? 'now !== at && !(now === document.body && !at?.isConnected)' : 'pressed(now)'}; };
  const quiet = (event) => ${leaves ? '' : '(event.target === at || pressed(event.target)) && '}event.stopImmediatePropagation();
  const kinds = ['focus', 'blur', 'focusin', 'focusout'];
  for (const kind of kinds) addEventListener(kind, quiet, true);
  ${leaves ? 'window.keptFocus = at;' : ''}
  const until = Date.now() + ${leaves ? 300 : 500};
  // Not on the event: a window that isn't in front has none.
  const look = setInterval(() => {
    const moved = left();
    if (!moved && Date.now() < until) return;
    clearInterval(look);
    if (moved) at && at !== document.body && at.isConnected ? at.focus({ preventScroll: true }) : document.activeElement?.blur();
    for (const kind of kinds) removeEventListener(kind, quiet, true);
    ${leaves ? 'delete window.keptFocus;' : ''}
  }, 4);
  return true;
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
