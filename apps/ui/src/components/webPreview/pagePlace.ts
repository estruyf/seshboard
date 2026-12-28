/** The box of a page in the window, as styles. */
export interface PageBox {
  left: string;
  top: string;
  width: string;
  height: string;
}

/** Where a page goes while its slot isn't on show: still running, out of sight. */
// Never larger than the window: Chromium draws only the part in it, so a small one's picture would be cut off (`draw`).
export const PARKED: PageBox = { left: '-100000px', top: '0px', width: 'min(800px, 100vw)', height: 'min(600px, 100vh)' };

/**
 * Where a page goes: over its slot (`rect`), or without one parked off screen, or until `drawnUntil` in the window but
 * too faint to see (`data-web-preview-faint` in styles.css). A page you look at is never faint.
 */
export function pagePlace(rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'> | null, now: number, drawnUntil: number): { faint: boolean; box: PageBox } {
  if (rect) return { faint: false, box: { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` } };
  const faint = now < drawnUntil;
  return { faint, box: faint ? { ...PARKED, left: '0px' } : PARKED };
}
