/** The box of a page in the window, as styles. */
export interface PageBox {
  left: string;
  top: string;
  width: string;
  height: string;
}

/** A page's size, in pixels. */
export type PageSize = Pick<DOMRect, 'width' | 'height'>;

/** Where a page goes while its slot isn't on show: still running, out of sight, at the size it last had there. */
// Never larger than the window: Chromium draws only the part in it, so a small one's picture would be cut off (`draw`).
export const parked = ({ width, height }: PageSize = { width: 800, height: 600 }): PageBox => ({ left: '-100000px', top: '0px', width: `min(${width}px, 100vw)`, height: `min(${height}px, 100vh)` });

/**
 * Where a page goes: over its slot (`rect`), or without one parked off screen, or until `drawnUntil` in the window but
 * too faint to see (`data-web-preview-faint` in styles.css). A page you look at is never faint. `last`: the size it had
 * over its slot, which it keeps out of sight, so its layout doesn't change as you leave.
 */
export function pagePlace(rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'> | null, now: number, drawnUntil: number, last?: PageSize): { faint: boolean; box: PageBox } {
  if (rect) return { faint: false, box: { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` } };
  const faint = now < drawnUntil;
  const box = parked(last);
  return { faint, box: faint ? { ...box, left: '0px' } : box };
}
