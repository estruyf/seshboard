import type { SimulatorChrome } from '@seshboard/protocol/client';
import type { Rect, Size } from './screenPoint.ts';

/*
 * The device's bezel around the Simulator panel's screen, and how a turned simulator's live view is shown. SimDeck's
 * video stays upright when the simulator turns (the app is drawn on its side in it, on iOS and Android), and on iOS
 * SimDeck reports no turn, so the panel counts the quarter turns it made and turns the whole device (bezel and screen)
 * by them, as SimDeck's own page does on iOS. Its screenshots do turn, so a picture is never turned. A point on the
 * turned screen goes back to the upright screen's 0 to 1 point with `uprightPoint`. Pure, with tests.
 */

export type RotateDirection = 'left' | 'right';

/** The parts of the engine's chrome the layout needs. */
export type FrameChrome = Pick<SimulatorChrome, 'width' | 'height' | 'screen'>;

export interface FrameLayout {
  /** The bezel picture's box. */
  bezel: Rect;
  /** Where the screen box goes, and its corner radius, in the same pixels as the available size. */
  screen: Rect & { radius: number };
}

/** Quarter turns clockwise after a rotation, 0 to 3, from 0 when unknown. */
export const turnsAfter = (turns: number | undefined, direction: RotateDirection): number => (((turns ?? 0) + (direction === 'right' ? 1 : -1)) % 4 + 4) % 4;

/** A size as it shows after `turns` quarter turns. */
export const turnedSize = (size: Size, turns: number): Size => (turns % 2 ? { width: size.height, height: size.width } : size);

/** A 0 to 1 point on the screen as shown after `turns` clockwise quarter turns, as the point on the upright screen. */
export function uprightPoint(point: { x: number; y: number }, turns: number): { x: number; y: number } {
  switch (((turns % 4) + 4) % 4) {
    case 1:
      return { x: point.y, y: 1 - point.x };
    case 2:
      return { x: 1 - point.x, y: 1 - point.y };
    case 3:
      return { x: 1 - point.y, y: point.x };
    default:
      return point;
  }
}

/**
 * The upright bezel as large as fits in `available` (letterboxed, centred, aspect kept) and the screen's place over
 * it. Null when there is nothing to draw: no room yet, or a chrome with no size.
 */
export function frameLayout(available: Size, chrome: FrameChrome): FrameLayout | null {
  const { width: bw, height: bh, screen } = chrome;
  if (!(available.width > 0 && available.height > 0 && bw > 0 && bh > 0 && screen.width > 0 && screen.height > 0)) return null;
  const scale = Math.min(available.width / bw, available.height / bh);
  const x = (available.width - bw * scale) / 2;
  const y = (available.height - bh * scale) / 2;
  return {
    bezel: { x, y, width: bw * scale, height: bh * scale },
    screen: { x: x + screen.x * scale, y: y + screen.y * scale, width: screen.width * scale, height: screen.height * scale, radius: screen.radius * scale },
  };
}
