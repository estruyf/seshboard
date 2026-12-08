import type { SimulatorKey } from '@seshboard/protocol/client';

type KeyEvent = { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey?: boolean; isComposing?: boolean };

/** What a key press types: its character, or null for anything else (a shortcut, an arrow, Tab, Enter: those are keys, `keyOf`). */
export function typedText(event: KeyEvent): string | null {
  if (event.isComposing || event.metaKey) return null;
  // AltGr reports Ctrl and Alt together on Windows, and types a character; Ctrl alone is a shortcut.
  if (event.ctrlKey && !event.altKey) return null;
  // A key's name (Tab, ArrowUp, Enter, Dead) is longer than one character; an emoji is one character in two code units.
  return [...event.key].length === 1 ? event.key : null;
}

const KEYS: Record<string, SimulatorKey> = { Backspace: 'backspace', Delete: 'delete', Enter: 'enter', Tab: 'tab', Escape: 'escape', ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

/**
 * The simulator key a key press is, or null. A press with ⌘, Ctrl or Alt held is a shortcut, and Shift+Tab stays the way
 * out of the picture for the keyboard.
 */
export function keyOf(event: KeyEvent): SimulatorKey | null {
  if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return null;
  if (event.key === 'Tab' && event.shiftKey) return null;
  return KEYS[event.key] ?? null;
}

/** The most one request carries (the contract's limit for `simulator.type`). */
export const TYPE_CHUNK = 5000;

export interface TypeBufferOptions {
  /** How long after the last character before what is typed goes. */
  quietMs?: number;
  /** The longest a character waits while typing goes on. */
  maxWaitMs?: number;
}

export interface TypeBufferIo {
  text(text: string): Promise<unknown>;
  key(key: SimulatorKey): Promise<unknown>;
}

export interface TypeBuffer {
  /** Adds typed text. */
  push(text: string): void;
  /** A key: what was typed goes first, then the key, at once. */
  key(key: SimulatorKey): void;
  /** Sends what waits now, without waiting. It still holds back while a request is running. */
  flush(): void;
  /** Drops what waits and stops. */
  dispose(): void;
}

type Item = { text: string } | { key: SimulatorKey };

/**
 * Collects typed text and keys and hands them to `io`, in the order they came: text after a quiet moment, or at most
 * `maxWaitMs` after the first character of a run; a key at once, after the text before it. Never two requests at once:
 * what comes during one waits for it and goes next. A failed request is dropped (`onError` hears of it): typing the
 * same keys again later is better than a burst of old ones.
 */
export function createTypeBuffer(io: TypeBufferIo, onError: (error: unknown) => void = () => {}, options: TypeBufferOptions = {}): TypeBuffer {
  const quietMs = options.quietMs ?? 120;
  const maxWaitMs = options.maxWaitMs ?? 500;
  const items: Item[] = [];
  let sending = false;
  let disposed = false;
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let longest: ReturnType<typeof setTimeout> | undefined;

  const clearTimers = () => {
    clearTimeout(quiet);
    clearTimeout(longest);
    quiet = longest = undefined;
  };

  const run = () => {
    clearTimers();
    if (disposed || sending || items.length === 0) return;
    const head = items[0]!;
    let request: Promise<unknown>;
    if ('key' in head) {
      items.shift();
      request = io.key(head.key);
    } else {
      const chunk = head.text.slice(0, TYPE_CHUNK);
      head.text = head.text.slice(chunk.length);
      if (head.text === '') items.shift();
      request = io.text(chunk);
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

  return {
    push(more) {
      if (disposed || more === '') return;
      const last = items.at(-1);
      if (last && 'text' in last) last.text += more;
      else items.push({ text: more });
      clearTimeout(quiet);
      quiet = setTimeout(run, quietMs);
      longest ??= setTimeout(run, maxWaitMs);
    },
    key(key) {
      if (disposed) return;
      items.push({ key });
      run();
    },
    flush: run,
    dispose() {
      disposed = true;
      items.length = 0;
      clearTimers();
    },
  };
}
