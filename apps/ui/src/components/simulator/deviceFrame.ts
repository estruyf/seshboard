import type { SimulatorChrome } from '@seshboard/protocol/client';
import type { Rect, Size } from './screenPoint.ts';

/*
 * The device's bezel around the Simulator panel's screen, as CSS pixels. The engine gives the bezel as one picture of
 * the device upright, with the screen's place in it (`SimulatorChrome`). A device turned on its side gets the same
 * picture turned a quarter, and the screen box is placed over the turned screen, never rotated itself: the pointer
 * maths (`screenPoint.ts`) reads the box's own rectangle and needs no change. Pure, with tests.
 */

/** Upright, or turned a quarter: `left` is counter-clockwise (the top goes to the left), `right` clockwise. */
export type DeviceOrientation = 'portrait' | 'left' | 'right';
export type RotateDirection = 'left' | 'right';

/** The parts of the engine's chrome the layout needs. */
export type FrameChrome = Pick<SimulatorChrome, 'width' | 'height' | 'screen'>;

export interface FrameLayout {
  orientation: DeviceOrientation;
  /** The bezel picture's own box, upright, before its turn: put it here and rotate it by `rotation` around its middle. */
  bezel: Rect;
  /** Degrees for the bezel picture's CSS `rotate()`: 0, -90 (left) or 90 (right). */
  rotation: 0 | -90 | 90;
  /** What the turned bezel covers on screen. */
  bounds: Rect;
  /** Where the screen box goes, and its corner radius, in the same pixels as the available size. */
  screen: Rect & { radius: number };
}

/**
 * A device's quarter turns clockwise after a rotation, 0 to 3. `undefined` is not known (never rotated here): then a
 * device on its side (`wide`) counts as turned left, as `orientationOf` draws it, so the next turns stay in step.
 */
export const turnsAfter = (turns: number | undefined, direction: RotateDirection, wide = false): number => (((turns ?? (wide ? 3 : 0)) + (direction === 'right' ? 1 : -1)) % 4 + 4) % 4;

/**
 * How the device sits: turned on its side when the screen's picture is wider than tall. Which side comes from the
 * rotations done in the panel (`turns`, clockwise quarters); a device already on its side when the panel opened, or
 * turned in the Simulator app, is not known, so it is drawn turned left. Without a picture it is upright.
 */
export function orientationOf(picture: Size | null | undefined, turns: number | undefined): DeviceOrientation {
  if (!picture || !(picture.width > picture.height)) return 'portrait';
  return turns === 1 ? 'right' : 'left';
}

/**
 * The bezel as large as fits in `available` (letterboxed, centred, aspect kept) and the screen's place over it.
 * Null when there is nothing to draw: no room yet, or a chrome with no size.
 */
export function frameLayout(available: Size, chrome: FrameChrome, orientation: DeviceOrientation): FrameLayout | null {
  const { width: bw, height: bh, screen } = chrome;
  if (!(available.width > 0 && available.height > 0 && bw > 0 && bh > 0 && screen.width > 0 && screen.height > 0)) return null;
  const turned = orientation !== 'portrait';
  const turnedWidth = turned ? bh : bw;
  const turnedHeight = turned ? bw : bh;
  const scale = Math.min(available.width / turnedWidth, available.height / turnedHeight);
  const bounds: Rect = { x: (available.width - turnedWidth * scale) / 2, y: (available.height - turnedHeight * scale) / 2, width: turnedWidth * scale, height: turnedHeight * scale };
  // The upright picture shares its middle with the turned bounds.
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  const bezel: Rect = { x: cx - (bw * scale) / 2, y: cy - (bh * scale) / 2, width: bw * scale, height: bh * scale };
  // The screen's rectangle in the turned bezel's own pixels (before scaling).
  const rect =
    orientation === 'portrait'
      ? { x: screen.x, y: screen.y, width: screen.width, height: screen.height }
      : orientation === 'right'
        ? { x: bh - (screen.y + screen.height), y: screen.x, width: screen.height, height: screen.width }
        : { x: screen.y, y: bw - (screen.x + screen.width), width: screen.height, height: screen.width };
  return {
    orientation,
    bezel,
    rotation: orientation === 'right' ? 90 : orientation === 'left' ? -90 : 0,
    bounds,
    screen: { x: bounds.x + rect.x * scale, y: bounds.y + rect.y * scale, width: rect.width * scale, height: rect.height * scale, radius: screen.radius * scale },
  };
}
