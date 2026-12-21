/*
 * A single tap on a message, on a phone: it shows what you can do with the message. A long press stays the phone's own,
 * which selects text (Quote over a selection needs it). Pure, with tests.
 */

/** A finger that rests this long is a long press; one that moves this far scrolls or swipes. */
const TAP_MS = 400;
const TAP_MOVE = 8;

/** What was so when the finger came down. */
export interface TapStart {
  x: number;
  y: number;
  at: number;
  /** The mouse has the ⋯; its clicks select words and place the cursor. */
  mouse: boolean;
  /** Text was selected, or a menu was open: this tap puts that away and does nothing else. */
  busy: boolean;
}

/** Whether the finger that went up here tapped. `selected`: text is selected now, so the touch made or moved a selection. */
export const isTap = (start: TapStart | null, end: { x: number; y: number; at: number; selected: boolean }): boolean =>
  start !== null && !start.mouse && !start.busy && !end.selected && end.at - start.at < TAP_MS && Math.hypot(end.x - start.x, end.y - start.y) <= TAP_MOVE;
