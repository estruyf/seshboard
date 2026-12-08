/*
 * Typing into the simulator. Each key press would be a request of its own, and the simulator takes a moment for each,
 * so what is typed waits a short while and goes as one piece of text, one request at a time. Pure, with tests.
 */

/** What a key press types: its character, a line break for Enter, or null for anything else (a shortcut, an arrow, Tab). */
export function typedText(event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; isComposing?: boolean }): string | null {
  if (event.isComposing || event.metaKey) return null;
  // AltGr reports Ctrl and Alt together on Windows, and types a character; Ctrl alone is a shortcut.
  if (event.ctrlKey && !event.altKey) return null;
  if (event.key === 'Enter') return '\n';
  // A key's name (Tab, ArrowUp, Dead) is longer than one character; an emoji is one character in two code units.
  return [...event.key].length === 1 ? event.key : null;
}

/** The most one request carries (the contract's limit for `simulator.type`). */
export const TYPE_CHUNK = 5000;

export interface TypeBufferOptions {
  /** How long after the last key before what is typed goes. */
  quietMs?: number;
  /** The longest a key waits while typing goes on. */
  maxWaitMs?: number;
}

export interface TypeBuffer {
  /** Adds typed text. */
  push(text: string): void;
  /** Sends what waits now, without waiting. It still holds back while a request is running. */
  flush(): void;
  /** Drops what waits and stops. */
  dispose(): void;
}

/**
 * Collects typed text and hands it to `send`: after a quiet moment, or at most `maxWaitMs` after the first key of a
 * run. Never two sends at once: text typed while one runs waits for it and goes next. A failed send drops its text
 * (`onError` hears of it): typing the same keys again later is better than a burst of old ones.
 */
export function createTypeBuffer(send: (text: string) => Promise<unknown>, onError: (error: unknown) => void = () => {}, options: TypeBufferOptions = {}): TypeBuffer {
  const quietMs = options.quietMs ?? 120;
  const maxWaitMs = options.maxWaitMs ?? 500;
  let text = '';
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
    if (disposed || sending || text === '') return;
    const chunk = text.slice(0, TYPE_CHUNK);
    text = text.slice(chunk.length);
    sending = true;
    void send(chunk)
      .catch(onError)
      .finally(() => {
        sending = false;
        // What was typed meanwhile goes next, straight away: it has waited already.
        if (text !== '') run();
      });
  };

  return {
    push(more) {
      if (disposed || more === '') return;
      text += more;
      clearTimeout(quiet);
      quiet = setTimeout(run, quietMs);
      longest ??= setTimeout(run, maxWaitMs);
    },
    flush: run,
    dispose() {
      disposed = true;
      text = '';
      clearTimers();
    },
  };
}
