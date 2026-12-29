/** What the stall log (`stallLog.ts`) and its watcher thread (`stallWatcher.ts`) share. */

/** How often the engine's thread and the watcher each tick. */
export const BEAT_MS = 250;
/** A beat this late is a stall. The window only says so after two missed pings, about nine seconds. */
export const STALL_MS = 1_000;

/** Places in the shared Int32Array: the engine's beat count, and the watcher's latest tick in ms since the last reset. */
export const BEAT = 0;
export const WATCHER_LATE = 1;

/** The engine's call stack while it was stuck after beat `beat`, innermost first. */
export interface StallStack {
  beat: number;
  frames: string[];
}
