import { asQuote } from './ask.ts';
/** A box on screen, in CSS pixels from the top left of the viewport. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Room kept between the pill and the screen's edges, and between the pill and the selection. */
const EDGE = 8;
const GAP = 10;

/**
 * Where the Quote pill over a selection goes: under the selection's last line, centred on it, so the phone's own menu
 * (Copy, Look Up), which shows above a selection, stays clear. When there is no room under it (the selection ends near
 * the bottom, or the keyboard is up), it goes above the first line. Always kept on screen.
 */
export function quotePillPlace(first: Box, last: Box, pill: { width: number; height: number }, viewport: { width: number; height: number }): { left: number; top: number } {
  const centre = last.left + last.width / 2;
  const left = Math.min(Math.max(EDGE, centre - pill.width / 2), Math.max(EDGE, viewport.width - pill.width - EDGE));
  const below = last.top + last.height + GAP;
  const top = below + pill.height <= viewport.height - EDGE ? below : Math.max(EDGE, first.top - GAP - pill.height);
  return { left, top };
}

/**
 * Where the Quote pill goes on a touch screen: docked at the bottom of the visible part of the conversation (`area`,
 * just above the message box), centred, away from the selection. The phone's own menu shows above the selection, or
 * under it when the selection is near the top, and the selection's handles sit right under it, so no place next to the
 * selection stays clear. When the selection's last line is in the dock's way, the pill docks at the top instead.
 */
export function quoteDockPlace(last: Box, pill: { width: number; height: number }, area: { left: number; top: number; width: number; height: number }): { left: number; top: number } {
  const left = area.left + Math.max(EDGE, (area.width - pill.width) / 2);
  const bottom = area.top + area.height - EDGE - pill.height;
  // The end handle hangs under the last line: keep the pill clear of it too.
  const blocks = last.top + last.height + GAP * 2 > bottom && last.top < bottom + pill.height;
  return { left, top: blocks ? area.top + EDGE : bottom };
}

/** What a selection quotes: its text without the blank lines around it; null when that leaves nothing. */
export function quotedText(selected: string): string | null {
  const text = selected.replace(/\r\n?/g, '\n').replace(/^\s*\n/, '').replace(/\s+$/, '');
  return text.trim() ? text : null;
}

/**
 * New session from a selection: the text as a Markdown quote, the session it came from by name under it, and an empty
 * line for what to do with it. Nothing starts until you send. Null when there is nothing to quote.
 */
export function newSessionPrompt(selected: string, title: string | null): string | null {
  const text = quotedText(selected);
  if (!text) return null;
  const name = (title ?? '').replace(/\s+/g, ' ').trim();
  return `${asQuote(text)}\n\n${name ? `From the session “${name}”` : 'From another session'}\n\n`;
}

/** New session's box with `added` after what it holds (a blank line between); as it was when it already ends with it. */
export function withNewSessionPrompt(draft: string, added: string): string {
  if (draft.includes(added.trim())) return draft;
  const before = draft.replace(/\s+$/, '');
  return before ? `${before}\n\n${added}` : added;
}
