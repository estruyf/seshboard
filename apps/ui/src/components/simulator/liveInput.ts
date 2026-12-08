import { SIMULATOR_HID_USAGE, type SimulatorButton, type SimulatorKey } from '@seshboard/protocol/client';
import { screenPoint, type ScreenPoint, type Size } from './screenPoint.ts';

/*
 * The live view's input over SimDeck's `simdeck-control` data channel: what a pointer, a key or a button becomes as a
 * message, a throttle for renewing the person's hold, and moves held back to one per animation frame. SimDeck's
 * messages are its `ControlMessage` (touch, key, home) and `streamControl` (ask for a fresh frame). It has no message
 * for text, Back or Lock: those stay REST requests. Pure, with tests.
 */

export type TouchPhase = 'began' | 'moved' | 'ended' | 'cancelled';

/** A message on the control channel. Touch points are 0 to 1 from the screen's top left. */
export type ChannelMessage = { type: 'touch'; x: number; y: number; phase: TouchPhase } | { type: 'key'; keyCode: number } | { type: 'home' } | { type: 'streamControl'; snapshot: true };

/** Four decimals are finer than any screen's pixels and keep each message short. */
const round = (value: number) => Math.round(value * 10_000) / 10_000;

/**
 * The screen point for a touch at `at` (pixels from the box's top left). A touch can begin only on the picture, not on
 * the bars around it (null); once it has begun it follows the pointer to the nearest edge, even outside the box.
 */
export function touchPoint(box: Size, picture: Size, at: { x: number; y: number }, phase: TouchPhase): ScreenPoint | null {
  return screenPoint(box, picture, at, phase !== 'began');
}

export const touchMessage = (at: ScreenPoint, phase: TouchPhase): ChannelMessage => ({ type: 'touch', x: round(at.x), y: round(at.y), phase });

export const keyMessage = (key: SimulatorKey): ChannelMessage => ({ type: 'key', keyCode: SIMULATOR_HID_USAGE[key] });

/** A button as a channel message, or null for one SimDeck's channel has no message for (Back, Lock: REST). */
export const buttonMessage = (button: SimulatorButton): ChannelMessage | null => (button === 'home' ? { type: 'home' } : null);

/** Asks SimDeck for a fresh frame: a screen that doesn't change sends none, which would look like a stall. */
export const SNAPSHOT_MESSAGE: ChannelMessage = { type: 'streamControl', snapshot: true };

/** How often input over the channel renews the person's hold (`simulator.panelInput`), at most. */
export const HOLD_RENEW_MS = 3000;

/**
 * A throttle: true for the first call, then at most once per `intervalMs`. Input over the channel skips the engine,
 * so the panel tells it once per burst that the person is still using the simulator.
 */
export function createThrottle(intervalMs = HOLD_RENEW_MS): (now: number) => boolean {
  let last = -Infinity;
  return (now) => {
    if (now - last < intervalMs) return false;
    last = now;
    return true;
  };
}

export interface FrameCoalescer<T> {
  /** Holds `value` back for the next frame, replacing what waits. */
  push(value: T): void;
  /** Sends what waits now. */
  flush(): void;
  /** Forgets what waits. */
  drop(): void;
}

/**
 * Sends at most one value per animation frame, the latest: a pointer moves far more often than the screen can show.
 * `schedule` and `cancel` are `requestAnimationFrame` and `cancelAnimationFrame` in the panel.
 */
export function createFrameCoalescer<T>(send: (value: T) => void, schedule: (callback: () => void) => number, cancel: (handle: number) => void): FrameCoalescer<T> {
  let waiting: { value: T } | null = null;
  let handle: number | null = null;
  const flush = () => {
    if (handle !== null) cancel(handle);
    handle = null;
    const next = waiting;
    waiting = null;
    if (next) send(next.value);
  };
  return {
    push(value) {
      waiting = { value };
      handle ??= schedule(flush);
    },
    flush,
    drop() {
      if (handle !== null) cancel(handle);
      handle = null;
      waiting = null;
    },
  };
}
