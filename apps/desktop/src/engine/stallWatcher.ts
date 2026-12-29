/**
 * The watcher thread of the stall log (`stallLog.ts`). It only ticks: when the engine's own thread misses its beats, it
 * asks that thread for its call stack through the inspector. When its own ticks come late it says so, which tells a
 * stuck engine from a computer that runs nothing in time.
 */
import { appendFileSync } from 'node:fs';
import { Session } from 'node:inspector';
import { parentPort, workerData } from 'node:worker_threads';
import { BEAT_MS, clock, STALL_MS, stackFrames, type WatcherData, type WatcherMessage } from './stallShared.ts';

const { beats, logFile, stillStuckMs } = workerData as WatcherData;
/** An answer that takes longer than this waited for something that runs no JavaScript, or for the thread to get its turn. */
const NATIVE_MS = 200;
const NO_JAVASCRIPT = 'in a native call, garbage collection or waiting for its turn';
/** A tick later than this is a time the process didn't run. */
const LATE_MS = 50;

let beat = -1;
let tickAt = clock();
/** Ticks of this thread since the engine's last beat. Counted, not timed: after sleep or a freeze the engine gets its turn first. */
let missed = 0;
let at = '';

const send = (message: WatcherMessage) => parentPort!.postMessage(message);

/** Run in the engine's thread between two steps of what it is doing. The first two frames are its own. */
const READ_STACK = '(() => { const limit = Error.stackTraceLimit; try { Error.stackTraceLimit = 14; return new Error().stack; } finally { Error.stackTraceLimit = limit; } })()';

/**
 * Reads the stack of the engine's thread at its next line of JavaScript, which then goes on. Not with the inspector's
 * debugger: turning that on goes through the whole heap, and a large one that is swapped out makes the stall longer.
 */
function askStack(stuckAt: number): void {
  const askedAt = clock();
  const session = new Session();
  session.connectToMainThread();
  session.post('Runtime.evaluate', { expression: READ_STACK, returnByValue: true }, (_error, answer) => {
    session.disconnect();
    // It went on before it answered: this stack is not what held it up.
    if (Atomics.load(beats, 0) !== stuckAt) return;
    const frames = stackFrames(String(answer?.result.value)).slice(2);
    if (frames.length === 0) return;
    // The stack is of the first JavaScript after such a call, often its caller, but not when the caller ended with it.
    at = `${clock() - askedAt > NATIVE_MS ? `${NO_JAVASCRIPT}, then ` : ''}at ${frames.join(' < ')}`;
    send({ type: 'stack', beat: stuckAt, at });
  });
}

/** Past the engine's own log, which can't write now. As its lines look there (`teeConsole`). */
function writeStillStuck(): void {
  const where = at || NO_JAVASCRIPT;
  try {
    appendFileSync(logFile, `${new Date().toISOString()} error [engine] warn: Still stuck after ${Math.round(stillStuckMs / 1000)}s, ${where}\n`, { mode: 0o600 });
  } catch {
    // A log that can't be written changes nothing else.
  }
}

setInterval(() => {
  const now = clock();
  if (now - tickAt > BEAT_MS + LATE_MS) send({ type: 'late', span: { from: tickAt + BEAT_MS, to: now } });
  tickAt = now;
  const current = Atomics.load(beats, 0);
  if (current !== beat) {
    beat = current;
    missed = 0;
    at = '';
    return;
  }
  missed++;
  if (missed === STALL_MS / BEAT_MS) askStack(beat);
  if (missed === Math.round(stillStuckMs / BEAT_MS)) writeStillStuck();
}, BEAT_MS);
