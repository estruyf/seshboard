/** What the stall log (`stallLog.ts`) and its watcher thread (`stallWatcher.ts`) share. */

/** How often the engine's thread and the watcher each tick. */
export const BEAT_MS = 250;
/** A beat this late is a stall. The window only says so after two missed pings, about nine seconds. */
export const STALL_MS = 1_000;

/** Milliseconds on a clock both threads read the same; `performance.now()` starts at zero in each thread. */
export const clock = (): number => Number(process.hrtime.bigint()) / 1e6;

export interface Span {
  from: number;
  to: number;
}

export interface WatcherData {
  /** The engine's beat count, an Int32Array of one. */
  beats: Int32Array;
  /** `engine.log`, for the one line the watcher writes itself. */
  logFile: string;
  /** Stuck this long, the watcher says so while it lasts: the engine can only once it goes on. */
  stillStuckMs: number;
}

export type WatcherMessage =
  /** The watcher's own tick came late: nothing in the process ran. */
  | { type: 'late'; span: Span }
  /** Where the engine's thread was while it was stuck after beat `beat`. */
  | { type: 'stack'; beat: number; at: string };

/** The frames of an `Error.stack`, innermost first, as `name (file:line)`: no folders, they hold the user's name. */
export function stackFrames(stack: string): string[] {
  return stack
    .split('\n')
    .filter((line) => /^\s*at /.test(line))
    .map((line) => {
      // The first ` (` ends the name: a folder can have one too.
      const [, name, file, row, bareFile, bareRow] = /^\s*at (?:(.*?) \((.*):(\d+):\d+\)|(.*):(\d+):\d+)$/.exec(line) ?? [];
      const path = file ?? bareFile;
      return path === undefined ? line.trim().slice(3) : `${name ?? '(anonymous)'} (${path.split(/[\\/]/).pop()}:${row ?? bareRow})`;
    });
}
