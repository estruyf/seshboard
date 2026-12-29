/**
 * The watcher thread of the stall log (`stallLog.ts`). It only ticks: when the engine's own thread misses its beats, it
 * asks that thread for its call stack through the inspector, and it keeps how late its own ticks were, which tells a
 * stuck engine from a computer that runs nothing in time.
 */
import { Session, type Debugger } from 'node:inspector';
import { parentPort, workerData } from 'node:worker_threads';
import { BEAT, BEAT_MS, STALL_MS, WATCHER_LATE, type StallStack } from './stallShared.ts';

const shared = workerData as Int32Array;
let beat = -1;
let beatAt = performance.now();
let tickAt = beatAt;
let asked = false;

/** Pauses the engine's thread at its next line of JavaScript, reads the stack and lets it go on at once. */
function askStack(stuckAt: number): void {
  const session = new Session();
  session.connectToMainThread();
  // A frame's own `url` is empty: its script says which file it is.
  const files = new Map<string, string>();
  session.on('Debugger.scriptParsed', ({ params }) => files.set(params.scriptId, params.url));
  session.on('Debugger.paused', ({ params }) => {
    session.post('Debugger.resume');
    session.post('Debugger.disable', () => session.disconnect());
    // It went on before the pause: this stack is not what held it up.
    if (Atomics.load(shared, BEAT) !== stuckAt) return;
    parentPort!.postMessage({ beat: stuckAt, frames: params.callFrames.slice(0, 12).map((frame) => frameText(frame, files.get(frame.location.scriptId) ?? '')) } satisfies StallStack);
  });
  session.post('Debugger.enable');
  session.post('Debugger.pause');
}

function frameText({ functionName, location }: Debugger.CallFrame, url: string): string {
  return `${functionName || '(anonymous)'} (${url.split(/[\\/]/).pop()}:${location.lineNumber + 1})`;
}

setInterval(() => {
  const now = performance.now();
  const late = Math.round(now - tickAt - BEAT_MS);
  tickAt = now;
  if (late > Atomics.load(shared, WATCHER_LATE)) Atomics.store(shared, WATCHER_LATE, late);
  const current = Atomics.load(shared, BEAT);
  if (current !== beat) {
    beat = current;
    beatAt = now;
    asked = false;
  } else if (!asked && now - beatAt >= STALL_MS) {
    asked = true;
    askStack(beat);
  }
}, BEAT_MS);
