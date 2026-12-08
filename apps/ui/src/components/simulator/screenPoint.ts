/*
 * Where a pointer is on the simulator's picture. The picture is scaled to fit its box and centred, so a box taller or
 * wider than the screen's shape has bars around it. Taps and swipes go to the engine as points 0 to 1 from the screen's
 * top left. Pure, with tests.
 */

export interface Size {
  width: number;
  height: number;
}
export interface Rect extends Size {
  x: number;
  y: number;
}
/** A place on the screen, 0 to 1 from the top left. */
export interface ScreenPoint {
  x: number;
  y: number;
}

/** The picture inside its box: as large as fits, in the middle. A picture or box with no size has none. */
export function fitRect(box: Size, picture: Size): Rect {
  if (!(box.width > 0 && box.height > 0 && picture.width > 0 && picture.height > 0)) return { x: 0, y: 0, width: 0, height: 0 };
  const scale = Math.min(box.width / picture.width, box.height / picture.height);
  const width = picture.width * scale;
  const height = picture.height * scale;
  return { x: (box.width - width) / 2, y: (box.height - height) / 2, width, height };
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/**
 * The screen point under `at` (pixels from the box's top left), or null in the bars around the picture. With `clamp`
 * a point outside the picture lands on its nearest edge, for where a drag ends.
 */
export function screenPoint(box: Size, picture: Size, at: { x: number; y: number }, clamp = false): ScreenPoint | null {
  const rect = fitRect(box, picture);
  if (rect.width === 0) return null;
  const x = (at.x - rect.x) / rect.width;
  const y = (at.y - rect.y) / rect.height;
  if (!clamp && (x < 0 || x > 1 || y < 0 || y > 1)) return null;
  return { x: clamp01(x), y: clamp01(y) };
}

/** How far a press may move and still be a tap, in pixels. */
export const TAP_SLOP = 8;
const SWIPE_MIN_MS = 80;
const SWIPE_MAX_MS = 1500;

export type Gesture = { kind: 'tap'; at: ScreenPoint } | { kind: 'swipe'; from: ScreenPoint; to: ScreenPoint; durationMs: number };

/**
 * What a press and release on the picture mean: a tap where it began when the pointer hardly moved, else a swipe from
 * where it began to where it ended, taking about as long as the drag did. Null when the press began on a bar.
 */
export function gestureOf(box: Size, picture: Size, start: { x: number; y: number; at: number }, end: { x: number; y: number; at: number }): Gesture | null {
  const from = screenPoint(box, picture, start);
  if (!from) return null;
  if (Math.hypot(end.x - start.x, end.y - start.y) <= TAP_SLOP) return { kind: 'tap', at: from };
  const to = screenPoint(box, picture, end, true)!;
  return { kind: 'swipe', from, to, durationMs: Math.round(Math.min(SWIPE_MAX_MS, Math.max(SWIPE_MIN_MS, end.at - start.at))) };
}
