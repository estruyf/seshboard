import { availableParallelism, loadavg } from 'node:os';
import { PerformanceObserver } from 'node:perf_hooks';
import { Worker } from 'node:worker_threads';
import { BEAT, BEAT_MS, STALL_MS, WATCHER_LATE, type StallStack } from './stallShared.ts';

/** The rest of a stall comes in after it: the garbage collections, the watcher's stack, and main's word that the computer woke. */
const REPORT_AFTER_MS = 2_000;
const MEMORY_EVERY_MS = 5 * 60_000;

export interface Stall {
  ms: number;
  gcMs: number;
  /** CPU time of the whole process. Far below `ms`: it waited, for the disk, for swapped out memory or for its turn. */
  cpuMs: number;
  /** Memory pages that had to come from disk. */
  pageFaults: number;
  /** How late the watcher thread was. About `ms`: the whole process was held up, not only the engine's thread. */
  watcherLateMs: number;
  slept: boolean;
  /** Where the engine's thread was, innermost first. Empty when the watcher couldn't tell. */
  frames: string[];
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const mb = (bytes: number) => Math.round(bytes / 1024 / 1024);

export function stallLine(stall: Stall): string {
  return [
    `Stalled for ${seconds(stall.ms)}${stall.slept ? ' (the computer slept)' : ''}: garbage collection ${seconds(stall.gcMs)}`,
    `CPU ${seconds(stall.cpuMs)}`,
    `${stall.pageFaults} pages read from disk`,
    `watcher thread ${seconds(stall.watcherLateMs)} late`,
    `at ${stall.frames.join(' < ') || 'an unknown place'}`,
  ].join(', ');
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
  log(level: 'info' | 'warn', message: string): void;
}

export interface StallLog {
  /** The computer woke from sleep, so a stall that just ended was that. */
  woke(): void;
  stop(): void;
}

/**
 * Says in the log when this thread was stuck for a second or more, and why: garbage collection, a long task (with its
 * call stack), or a computer that ran nothing in time. Also the memory every five minutes, to see it grow.
 */
export function startStallLog({ watcher, log }: StallLogOptions): StallLog {
  const shared = new Int32Array(new SharedArrayBuffer(8));
  const stacks = new Map<number, string[]>();
  const reports = new Set<NodeJS.Timeout>();
  let collections: { from: number; to: number }[] = [];
  let wokeAt = -Infinity;

  const worker = new Worker(watcher, { workerData: shared });
  worker.unref();
  worker.on('message', ({ beat, frames }: StallStack) => stacks.set(beat, frames));
  worker.on('error', (error) => log('warn', `The stall log goes on without its watcher thread: ${error.message}`));

  const observer = new PerformanceObserver((list) => {
    for (const { startTime, duration } of list.getEntries()) collections.push({ from: startTime, to: startTime + duration });
  });
  observer.observe({ entryTypes: ['gc'] });

  let beatAt = performance.now();
  let used = process.resourceUsage();

  const beats = setInterval(() => {
    const from = beatAt;
    const to = performance.now();
    const before = used;
    used = process.resourceUsage();
    beatAt = to;
    const beat = Atomics.add(shared, BEAT, 1);
    const ms = to - from - BEAT_MS;
    if (ms < STALL_MS) {
      // A report still to come needs these.
      if (reports.size > 0) return;
      collections = collections.filter((c) => c.to > from);
      stacks.clear();
      Atomics.store(shared, WATCHER_LATE, 0);
      return;
    }
    const cpuMs = (used.userCPUTime + used.systemCPUTime - before.userCPUTime - before.systemCPUTime) / 1000;
    const pageFaults = used.majorPageFault - before.majorPageFault;
    const report = setTimeout(() => {
      reports.delete(report);
      const gcMs = collections.reduce((sum, c) => sum + Math.max(0, Math.min(c.to, to) - Math.max(c.from, from)), 0);
      const watcherLateMs = Math.min(ms, Atomics.load(shared, WATCHER_LATE));
      log('warn', `${stallLine({ ms, gcMs, cpuMs, pageFaults, watcherLateMs, slept: wokeAt >= from, frames: stacks.get(beat) ?? [] })}. ${memoryLine()}`);
    }, REPORT_AFTER_MS).unref();
    reports.add(report);
  }, BEAT_MS).unref();

  const memory = setInterval(() => log('info', memoryLine()), MEMORY_EVERY_MS).unref();

  return {
    woke: () => void (wokeAt = performance.now()),
    stop() {
      clearInterval(beats);
      clearInterval(memory);
      for (const report of reports) clearTimeout(report);
      observer.disconnect();
      void worker.terminate();
    },
  };
}
