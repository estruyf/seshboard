/** A message box the peek may sit on: the box's own rectangle and the top of the area around it (notices, actions, tray). */
export interface PeekAnchor {
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** The top of the box's area: the peek sits just above it. */
  areaTop: number;
  /**
   * Whether something covers the box: a view under a sheet (Settings stays over the view it opened from, which keeps its
   * layout, inert) or under reading mode. A covered box is no anchor: the peek would float over the sheet's content.
   */
  covered?: boolean;
}

/** Where the peek sits, as offsets from the window's right and bottom edges. */
export interface PeekPlace {
  right: number;
  bottom: number;
}

/** The gap the peek keeps from the window's edges. */
export const PEEK_MARGIN = 8;

/** Where the peek sits without a message box: the window's bottom right corner. */
export const PEEK_CORNER: PeekPlace = { right: 24, bottom: PEEK_MARGIN };

/** Whether a box is on screen: not covered, some of it inside the window, with a size. */
function onScreen(box: PeekAnchor, view: { width: number; height: number }): boolean {
  return !box.covered && box.right > box.left && box.bottom > box.top && box.right > 0 && box.left < view.width && box.bottom > 0 && box.top < view.height;
}

/**
 * Where the corner peek goes: above the area of the message box furthest right that is on screen, at the box's right
 * edge; the window's corner without one. Then it is moved back inside the window, so the whole bubble and face show
 * however the box sits (scrolled away, a short window, a narrow one), the whole face too, clear of the window's edge.
 */
export function peekPlace(anchors: readonly PeekAnchor[], view: { width: number; height: number }, size: { width: number; height: number }): PeekPlace {
  const box = anchors.filter((a) => onScreen(a, view)).sort((a, b) => b.right - a.right)[0];
  const wanted = box ? { right: Math.round(view.width - box.right), bottom: Math.round(view.height - box.areaTop) + 4 } : PEEK_CORNER;
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, Math.max(min, max)));
  return {
    right: clamp(wanted.right, PEEK_MARGIN, Math.round(view.width - size.width - PEEK_MARGIN)),
    bottom: clamp(wanted.bottom, PEEK_MARGIN, Math.round(view.height - size.height - PEEK_MARGIN)),
  };
}
