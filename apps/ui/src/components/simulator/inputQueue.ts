import type { SimulatorButton, SimulatorKey } from '@seshboard/protocol/client';
import type { TouchPhase } from './liveInput.ts';
import type { ScreenPoint } from './screenPoint.ts';

/*
 * Everything the person does in the panel goes through one ordered queue: typed text, keys, taps, swipes and buttons
 * reach the simulator in the order they were made, one request at a time. Typed text waits a short while to go as one
 * piece, but never behind a later tap: anything else queued sends the text before it first. The live view's touches
 * (over SimDeck's data channel) join the same queue, so a touch never overtakes text still on its way. Pure, with tests.
 */

/** The most one request carries (the contract's limit for `simulator.type`). */
export const TYPE_CHUNK = 5000;
/** The most identical keys that wait together: holding Backspace must not pile up requests. */
export const MAX_WAITING_KEYS = 3;

export interface InputQueueOptions {
  /** How long after the last character before what is typed goes. */
  quietMs?: number;
  /** The longest a character waits while typing goes on. */
  maxWaitMs?: number;
}

export interface InputQueueIo {
  text(text: string): Promise<unknown>;
  key(key: SimulatorKey): Promise<unknown>;
  tap(at: ScreenPoint): Promise<unknown>;
  swipe(from: ScreenPoint, to: ScreenPoint, durationMs: number): Promise<unknown>;
  press(button: SimulatorButton): Promise<unknown>;
  /** One phase of a touch in the live view. */
  touch(at: ScreenPoint, phase: TouchPhase): Promise<unknown>;
}

export interface InputQueue {
  /** Adds typed text. */
  text(text: string): void;
  /** A key, after what was typed before it. */
  key(key: SimulatorKey): void;
  tap(at: ScreenPoint): void;
  swipe(from: ScreenPoint, to: ScreenPoint, durationMs: number): void;
  press(button: SimulatorButton): void;
  /** A touch phase in the live view. A move that waits is replaced by the next move, so a drag doesn't pile up. */
  touch(at: ScreenPoint, phase: TouchPhase): void;
  /** Sends the text that waits, without waiting for the quiet moment. */
  flush(): void;
  /**
   * Stops taking input. What waits (typed text just before the panel closed) still goes, in order, without anyone
   * waiting for it.
   */
  dispose(): void;
}

type Item = { kind: 'text'; text: string } | { kind: 'key'; key: SimulatorKey } | { kind: 'tap'; at: ScreenPoint } | { kind: 'swipe'; from: ScreenPoint; to: ScreenPoint; durationMs: number } | { kind: 'press'; button: SimulatorButton } | { kind: 'touch'; at: ScreenPoint; phase: TouchPhase };

/**
 * Collects the panel's input and hands it to `io` in order. Text goes after a quiet moment, or at most `maxWaitMs` after
 * the first character of a run; everything else goes as soon as the request before it is done, with any waiting text
 * ahead of it. Identical keys that wait are capped at `MAX_WAITING_KEYS`, so a held key doesn't queue a request for each
 * repeat. A failed request is dropped (`onError` hears of it) and the rest goes on.
 */
export function createInputQueue(io: InputQueueIo, onError: (error: unknown) => void = () => {}, options: InputQueueOptions = {}): InputQueue {
  const quietMs = options.quietMs ?? 120;
  const maxWaitMs = options.maxWaitMs ?? 500;
  const items: Item[] = [];
  let sending = false;
  let closed = false;
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let longest: ReturnType<typeof setTimeout> | undefined;

  const clearTimers = () => {
    clearTimeout(quiet);
    clearTimeout(longest);
    quiet = longest = undefined;
  };

  const run = () => {
    clearTimers();
    if (sending || items.length === 0) return;
    const head = items[0]!;
    let request: Promise<unknown>;
    if (head.kind === 'text') {
      const chunk = head.text.slice(0, TYPE_CHUNK);
      head.text = head.text.slice(chunk.length);
      if (head.text === '') items.shift();
      request = io.text(chunk);
    } else {
      items.shift();
      request =
        head.kind === 'key'
          ? io.key(head.key)
          : head.kind === 'tap'
            ? io.tap(head.at)
            : head.kind === 'swipe'
              ? io.swipe(head.from, head.to, head.durationMs)
              : head.kind === 'touch'
                ? io.touch(head.at, head.phase)
                : io.press(head.button);
    }
    sending = true;
    void request
      .catch(onError)
      .finally(() => {
        sending = false;
        // What came meanwhile goes next, straight away: it has waited already.
        if (items.length > 0) run();
      });
  };

  /** Adds a non-text item and sends it (after the text before it) as soon as nothing is running. */
  const add = (item: Item) => {
    if (closed) return;
    items.push(item);
    run();
  };

  return {
    text(more) {
      if (closed || more === '') return;
      const last = items.at(-1);
      if (last?.kind === 'text') last.text += more;
      else items.push({ kind: 'text', text: more });
      clearTimeout(quiet);
      quiet = setTimeout(run, quietMs);
      longest ??= setTimeout(run, maxWaitMs);
    },
    key(key) {
      if (closed) return;
      let waiting = 0;
      for (let i = items.length - 1; i >= 0; i--) {
        const item = items[i]!;
        if (item.kind !== 'key' || item.key !== key) break;
        waiting++;
      }
      if (waiting >= MAX_WAITING_KEYS) return;
      add({ kind: 'key', key });
    },
    tap: (at) => add({ kind: 'tap', at }),
    swipe: (from, to, durationMs) => add({ kind: 'swipe', from, to, durationMs }),
    press: (button) => add({ kind: 'press', button }),
    touch(at, phase) {
      if (closed) return;
      const last = items.at(-1);
      if (phase === 'moved' && last?.kind === 'touch' && last.phase === 'moved') {
        last.at = at;
        return;
      }
      add({ kind: 'touch', at, phase });
    },
    flush: run,
    dispose() {
      if (closed) return;
      closed = true;
      // Typed text that still waits goes now; whatever runs finishes first, and the rest follows in order.
      run();
    },
  };
}
