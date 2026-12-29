import { availableParallelism, loadavg } from 'node:os';
import { PerformanceObserver } from 'node:perf_hooks';
import { Worker } from 'node:worker_threads';
import { BEAT_MS, clock, STALL_MS, type Span, type WatcherData, type WatcherMessage } from './stallShared.ts';

/** The rest of a stall comes in after it: the garbage collections, the watcher's messages, and main's word that the computer slept. */
const REPORT_AFTER_MS = 2_000;
const MEMORY_EVERY_MS = 5 * 60_000;
const STILL_STUCK_MS = 10_000;

export interface Stall {
  ms: number;
  gcMs: number;
  /** CPU time of this thread. Far below `ms`: it waited, for the disk, a program it started, swapped out memory or its turn. */
  cpuMs: number;
  /** Memory pages the whole process had to wait for, new ones too (`pageFaults`). */
  pageFaults: number;
  /** How long the watcher thread didn't run either: about `ms` when the whole process was held up. Null without a watcher. */
  watcherLateMs: number | null;
  slept: boolean;
  /** Where the engine's thread was, in words. */
  at: string;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const mb = (bytes: number) => Math.round(bytes / 1024 / 1024);
const overlap = (spans: Span[], { from, to }: Span) => spans.reduce((sum, s) => sum + Math.max(0, Math.min(s.to, to) - Math.max(s.from, from)), 0);

export function stallLine(stall: Stall): string {
  return [
    `Stalled for ${seconds(stall.ms)}${stall.slept ? ' (the computer slept)' : ''}: garbage collection ${seconds(stall.gcMs)}`,
    `CPU ${seconds(stall.cpuMs)}`,
    `${stall.pageFaults} page faults`,
    stall.watcherLateMs === null ? 'no watcher thread' : `watcher thread ${seconds(stall.watcherLateMs)} late`,
    stall.at,
  ].join(', ');
}

/** All of them: macOS doesn't count a page that comes back from swap as a major one, and Windows counts every one as major. */
function pageFaults(): number {
  const { minorPageFault, majorPageFault } = process.resourceUsage();
  return minorPageFault + majorPageFault;
}

/** `rss` leaves out what is swapped out, so the heap is what shows the engine's size. */
function memoryLine(): string {
  const { heapUsed, heapTotal, external, rss } = process.memoryUsage();
  // Windows has no load average.
  const load = process.platform === 'win32' ? '' : `, load ${loadavg()[0]!.toFixed(1)} on ${availableParallelism()} cores`;
  return `Memory: heap ${mb(heapUsed)} of ${mb(heapTotal)} MB, outside it ${mb(external)} MB, in RAM ${mb(rss)} MB${load}`;
}

export interface StallLogOptions {
  /** The built `stallWatcher.ts`. */
  watcher: string;
  /** Where `log` ends up, for the line about a stall that hasn't ended. */
  logFile: string;
  log(level: 'info' | 'warn', message: string): void;
  /** Shorter in tests. */
  stillStuckMs?: number;
  reportAfterMs?: number;
}

export interface StallLog {
  /** The computer goes to sleep, or woke up, at `at` (`Date.now()`): the message can arrive long after. */
  sleep(at: number): void;
  wake(at: number): void;
  stop(): void;
}

/**
 * Says in the log when this thread was stuck for a second or more, and why: garbage collection, a long task (with its
 * call stack), or a computer that ran nothing in time. Also the memory every five minutes, to see it grow.
 */
export function startStallLog({ watcher, logFile, log, stillStuckMs = STILL_STUCK_MS, reportAfterMs = REPORT_AFTER_MS }: StallLogOptions): StallLog {
  const beatCount = new Int32Array(new SharedArrayBuffer(4));
  const stacks = new Map<number, string>();
  const reports = new Set<NodeJS.Timeout>();
  let collections: Span[] = [];
  let watcherLate: Span[] = [];
  /** macOS wakes for a few seconds at a time without telling, so a sleep lasts until `wake`. */
  let sleeps: Span[] = [];

  let worker: Worker | undefined;
  try {
    worker = new Worker(watcher, { workerData: { beats: beatCount, logFile, stillStuckMs } satisfies WatcherData });
    worker.unref();
    worker.on('message', (message: WatcherMessage) => {
      if (message.type === 'late') watcherLate.push(message.span);
      else stacks.set(message.beat, message.at);
    });
    worker.on('error', (error) => log('warn', `The stall log goes on without its watcher thread: ${error.message}`));
    worker.on('exit', () => (worker = undefined));
  } catch {
    // No thread to be had: the engine starts without it, and each line says so.
  }

  const sinceClock = clock() - performance.now();
  const observer = new PerformanceObserver((list) => {
    for (const { startTime, duration } of list.getEntries()) collections.push({ from: sinceClock + startTime, to: sinceClock + startTime + duration });
  });
  observer.observe({ entryTypes: ['gc'] });

  let beatAt = clock();
  let cpu = process.threadCpuUsage();
  let faults = pageFaults();

  const beats = setInterval(() => {
    const span = { from: beatAt, to: clock() };
    const spent = process.threadCpuUsage(cpu);
    const cpuMs = (spent.user + spent.system) / 1000;
    cpu = process.threadCpuUsage();
    const newFaults = pageFaults() - faults;
    faults += newFaults;
    beatAt = span.to;
    const beat = Atomics.add(beatCount, 0, 1);
    const ms = span.to - span.from - BEAT_MS;
    if (ms < STALL_MS) {
      // A report still to come needs these.
      if (reports.size > 0) return;
      collections = collections.filter((s) => s.to > span.from);
      watcherLate = watcherLate.filter((s) => s.to > span.from);
      sleeps = sleeps.filter((s) => s.to > span.from);
      stacks.clear();
      return;
    }
    const report = setTimeout(() => {
      reports.delete(report);
      const lateMs = overlap(watcherLate, span);
      // The word of waking up can come late, so a long task right after it is no sleep: nothing runs in sleep.
      const slept = lateMs > ms / 2 && overlap(sleeps, span) > ms / 2;
      const stall: Stall = { ms, gcMs: overlap(collections, span), cpuMs, pageFaults: newFaults, watcherLateMs: worker ? lateMs : null, slept, at: stacks.get(beat) ?? 'at an unknown place' };
      log(slept ? 'info' : 'warn', `${stallLine(stall)}. ${memoryLine()}`);
    }, reportAfterMs).unref();
    reports.add(report);
  }, BEAT_MS).unref();

  const memory = setInterval(() => log('info', memoryLine()), MEMORY_EVERY_MS).unref();
  const clockAt = (at: number) => clock() - (Date.now() - at);

  return {
    sleep(at) {
      if (sleeps.at(-1)?.to !== Infinity) sleeps.push({ from: clockAt(at), to: Infinity });
    },
    wake(at) {
      const last = sleeps.at(-1);
      if (last?.to === Infinity) last.to = clockAt(at);
    },
    stop() {
      clearInterval(beats);
      clearInterval(memory);
      for (const report of reports) clearTimeout(report);
      observer.disconnect();
      void worker?.terminate();
    },
  };
}
