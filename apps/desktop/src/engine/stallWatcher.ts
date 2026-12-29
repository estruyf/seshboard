/**
 * The watcher thread of the stall log (`stallLog.ts`). It only ticks: when the engine's own thread misses its beats, it
 * asks that thread for its call stack through the inspector. When its own ticks come late it says so, which tells a
 * stuck engine from a computer that runs nothing in time.
 */
import { appendFileSync } from 'node:fs';
import { Session, type Debugger } from 'node:inspector';
import { parentPort, workerData } from 'node:worker_threads';
import { BEAT_MS, clock, STALL_MS, type WatcherData, type WatcherMessage } from './stallShared.ts';

const { beats, logFile, stillStuckMs } = workerData as WatcherData;
/** A pause that takes longer than this waited for something that runs no JavaScript. */
const NATIVE_MS = 200;

let beat = -1;
let tickAt = clock();
/** Ticks of this thread since the engine's last beat. Counted, not timed: after sleep or a freeze the engine gets its turn first. */
let missed = 0;
let at = '';

const send = (message: WatcherMessage) => parentPort!.postMessage(message);

/** Pauses the engine's thread at its next line of JavaScript, reads the stack and lets it go on at once. */
function askStack(stuckAt: number): void {
  const askedAt = clock();
  const session = new Session();
  session.connectToMainThread();
  // A frame's own `url` is empty: its script says which file it is.
  const files = new Map<string, string>();
  session.on('Debugger.scriptParsed', ({ params }) => files.set(params.scriptId, params.url));
  session.on('Debugger.paused', ({ params }) => {
    // First, whatever happens below: the engine waits for it.
    session.post('Debugger.resume');
    session.post('Debugger.disable', () => session.disconnect());
    // It went on before the pause: this stack is not what held it up.
    if (Atomics.load(beats, 0) !== stuckAt) return;
    const frames = params.callFrames.slice(0, 12).map((frame) => frameText(frame, files.get(frame.location.scriptId) ?? ''));
    // The stack is of the first JavaScript after such a call, often its caller, but not when the caller ended with it.
    at = `${clock() - askedAt > NATIVE_MS ? 'in a native call or garbage collection, then ' : ''}at ${frames.join(' < ')}`;
    send({ type: 'stack', beat: stuckAt, at });
  });
  session.post('Debugger.enable');
  session.post('Debugger.pause');
}

function frameText({ functionName, location }: Debugger.CallFrame, url: string): string {
  return `${functionName || '(anonymous)'} (${url.split(/[\\/]/).pop()}:${location.lineNumber + 1})`;
}

/** Past the engine's own log, which can't write now. As its lines look there (`teeConsole`). */
function writeStillStuck(): void {
  const where = at || 'in a native call or garbage collection';
  try {
    appendFileSync(logFile, `${new Date().toISOString()} error [engine] warn: Still stuck after ${Math.round(stillStuckMs / 1000)}s, ${where}\n`, { mode: 0o600 });
  } catch {
    // A log that can't be written changes nothing else.
  }
}

setInterval(() => {
  const now = clock();
  if (now - tickAt > 2 * BEAT_MS) send({ type: 'late', span: { from: tickAt + BEAT_MS, to: now } });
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
