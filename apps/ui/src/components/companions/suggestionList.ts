/**
 * The keys and placement of the `/` and `@` suggestion list (Add a source, a duty's sentence). Pure, so the tests run
 * without a page; `SuggestionList.tsx` puts it on screen.
 */

/** What a key press does while the list is open. */
export type SuggestionKeyAction = 'next' | 'previous' | 'pick' | 'close' | null;

export interface SuggestionKeyEvent {
  key: string;
  shiftKey?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
}

/**
 * As in the pipeline editor's `@` list: ↑ and ↓ move, Enter or Tab picks, Escape closes the list (and only the list).
 * ⌘↵ stays the dialog's, and Shift+Tab leaves the field as usual.
 */
export function suggestionKeyAction(event: SuggestionKeyEvent, open: boolean): SuggestionKeyAction {
  if (!open || event.isComposing || event.altKey) return null;
  if (event.metaKey || event.ctrlKey) return null;
  if (event.key === 'ArrowDown') return 'next';
  if (event.key === 'ArrowUp') return 'previous';
  if (event.key === 'Enter' && !event.shiftKey) return 'pick';
  if (event.key === 'Tab' && !event.shiftKey) return 'pick';
  if (event.key === 'Escape') return 'close';
  return null;
}

/** The highlighted item after a step, wrapping at both ends as the app's other lists do. */
export function stepActive(active: number, step: 1 | -1, count: number): number {
  if (count <= 0) return 0;
  return (((active + step) % count) + count) % count;
}

export interface AnchorRect {
  top: number;
  bottom: number;
  left: number;
  width: number;
}

export interface SuggestionPlacement {
  left: number;
  width: number;
  /** The list's top edge (below the field), or its bottom edge counted from the top of the window (above it). */
  top?: number;
  bottom?: number;
  maxHeight: number;
  above: boolean;
}

/** Space kept between the list and the field, and between the list and the window's edge. */
const GAP = 4;
const MARGIN = 8;

/**
 * Where the list goes: under the field when it fits (or when there is more room there), else above it, as tall as
 * `wanted` at most and never past the window, so it scrolls on its own instead of being cut off.
 */
export function placeSuggestions(anchor: AnchorRect, viewport: { width: number; height: number }, wanted: number): SuggestionPlacement {
  const below = viewport.height - anchor.bottom - GAP - MARGIN;
  const over = anchor.top - GAP - MARGIN;
  const above = below < wanted && over > below;
  const maxHeight = Math.max(0, Math.min(wanted, above ? over : below));
  const width = Math.min(anchor.width, viewport.width - 2 * MARGIN);
  const left = Math.max(MARGIN, Math.min(anchor.left, viewport.width - width - MARGIN));
  return above ? { left, width, bottom: viewport.height - anchor.top + GAP, maxHeight, above } : { left, width, top: anchor.bottom + GAP, maxHeight, above };
}
