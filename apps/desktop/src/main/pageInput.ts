import type { KeyboardInputEvent, MouseInputEvent, MouseWheelInputEvent } from 'electron';
import type { AgentPageAct } from '@seshboard/protocol/remote-client';
import { keyEvents } from './browserAgentScripts.ts';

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
