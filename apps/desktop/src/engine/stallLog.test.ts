import { execFileSync, spawn } from 'node:child_process';
import { pbkdf2 } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stackFrames } from './stallShared.ts';
import { stallLine, startStallLog, type StallLog } from './stallLog.ts';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function parseForAWhile(ms: number): void {
  const text = JSON.stringify(Array.from({ length: 5_000 }, (_, i) => ({ i })));
  for (const end = performance.now() + ms; performance.now() < end; ) JSON.parse(text);
}

/** Holds the thread in one call that runs no JavaScript, as a long SQLite query does, and does nothing after it. */
function nativeCall(ms: number): void {
  execFileSync(process.execPath, ['-e', `setTimeout(() => {}, ${ms})`]);
}

/** Stops this whole process, every thread of it, as sleep and a starved computer do. */
async function freeze(ms: number): Promise<void> {
  const stopper = spawn('sh', ['-c', `kill -STOP ${process.pid}; sleep ${ms / 1000}; kill -CONT ${process.pid}`], { stdio: 'ignore' });
  await new Promise((resolve) => stopper.on('exit', resolve));
}

const value = (line: string, pattern: RegExp) => Number(pattern.exec(line)?.[1] ?? NaN);
const stalledFor = (line: string) => value(line, /Stalled for ([\d.]+)s/);
const share = (line: string, part: RegExp) => value(line, part) / stalledFor(line);
const GC = /garbage collection ([\d.]+)s/;
const CPU = /CPU ([\d.]+)s/;
const LATE = /watcher thread ([\d.]+)s late/;
/** Not always innermost, it can be in a call of its own; on a busy computer after what the thread waited for. */
const PARSING = /at .*parseForAWhile \(stallLog\.test\.ts:\d+\)/;

// A busy test runner can hold this process up for a moment by itself, so each test looks for the line of its own stall.
describe('stall log', { timeout: process.platform === 'win32' ? 240_000 : 60_000 }, () => {
  let running: StallLog;
  let folder: string;
  let logFile: string;
  let lines: string[];

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'seshboard-stall-'));
    logFile = join(folder, 'engine.log');
    lines = [];
  });
  afterEach(() => {
    vi.useRealTimers();
    running.stop();
    rmSync(folder, { recursive: true, force: true });
  });

  const start = async (options: { watcher?: string; stillStuckMs?: number } = {}) => {
    running = startStallLog({ watcher: join(import.meta.dirname, 'stallWatcher.ts'), logFile, log: (level, message) => lines.push(`${level} ${message}`), reportAfterMs: 700, ...options });
    // The watcher is up and has seen a few beats.
    await wait(process.platform === 'win32' ? 5_000 : 1_500);
  };
  const stalls = async (count: number, which: (line: string) => boolean) => {
    const found = () => lines.filter((line) => line.includes('Stalled for') && which(line));
    for (let i = 0; i < 200 && found().length < count; i++) await wait(100);
    expect(found(), lines.join('\n')).toHaveLength(count);
    return found();
  };

  it('names the function that held the thread up, and lets it go on, each time', async () => {
    await start();
    parseForAWhile(2_500);
    await wait(400);
    parseForAWhile(1_800);
    for (const line of await stalls(2, (l) => PARSING.test(l))) {
      expect(line).toMatch(/^warn Stalled for \d+\.\ds: garbage collection/);
      expect(share(line, CPU)).toBeGreaterThan(0.1);
      expect(line).toContain('Memory: heap ');
      // The frames of what reads the stack.
      expect(line).not.toMatch(/<anonymous>:\d/);
    }
  });

  it('says that the stack is of what came after a native call, which took no CPU here', async () => {
    await start();
    nativeCall(2_500);
    // Goes on for a moment: on a busy computer the watcher thread gets the stack too late when the engine is back at its beats at once.
    parseForAWhile(400);
    const [line] = await stalls(1, (l) => l.includes('in a native call, garbage collection or waiting for its turn, then at '));
    expect(share(line!, CPU)).toBeLessThan(0.4);
  });

  it('counts the CPU of the engine\'s own thread only', async () => {
    await start();
    // On a thread of its own, while this one waits.
    pbkdf2('a', 'b', 6_000_000, 64, 'sha512', () => {});
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2_500);
    const [line] = await stalls(1, (l) => stalledFor(l) > 2);
    expect(share(line!, CPU)).toBeLessThan(0.4);
  });

  it('counts the garbage collection and the page faults in the stall, not those before and after it', async () => {
    const allFaults = () => process.resourceUsage().minorPageFault + process.resourceUsage().majorPageFault;
    setFlagsFromString('--expose_gc');
    const gc = runInNewContext('gc') as () => void;
    await start();
    const kept = Array.from({ length: 300_000 }, (_, i) => ({ i }));
    const collect = (ms: number) => {
      for (const end = performance.now() + ms; performance.now() < end; ) gc();
    };
    collect(2_000);
    const touched = Buffer.alloc(160 * 1024 * 1024, 1);
    await wait(400);
    const before = allFaults();
    parseForAWhile(1_600);
    const parsed = allFaults() - before;
    await wait(300);
    collect(700);
    expect(kept.length + touched.length).toBeGreaterThan(0);
    await stalls(1, (l) => share(l, GC) > 0.5);
    const [parsing] = await stalls(1, (l) => PARSING.test(l));
    expect(share(parsing!, GC)).toBeLessThan(0.3);
    const counted = value(parsing!, /(\d+) page faults/);
    expect(counted).toBeGreaterThan(0);
    expect(counted).toBeLessThan(parsed + 5_000);
  });

  it('is quiet about less than a second', async () => {
    await start();
    parseForAWhile(850);
    await wait(1_500);
    expect(lines.filter((l) => stalledFor(l) < 1)).toEqual([]);
  });

  it('says it is still stuck while it lasts, in the log file itself', async () => {
    await start({ stillStuckMs: 1_500 });
    parseForAWhile(3_500);
    // Read before the engine's thread had a turn to write.
    expect(readFileSync(logFile, 'utf8')).toMatch(/^\S+Z error \[engine\] warn: Still stuck after 2s, at .*parseForAWhile \(.*\n$/);
  });

  it('goes on without a watcher thread, and says so in each line', async () => {
    const watcher = join(folder, 'broken.mjs');
    writeFileSync(watcher, "throw new Error('no such luck');");
    await start({ watcher });
    await vi.waitFor(() => expect(lines).toContain('warn The stall log goes on without its watcher thread: no such luck'), 20_000);
    parseForAWhile(1_600);
    await stalls(1, (l) => l.includes(', no watcher thread, at an unknown place'));
  });

  it('does not call a long task sleep when the computer woke just before', async () => {
    await start();
    running.sleep(Date.now());
    parseForAWhile(1_800);
    running.wake(Date.now());
    const [line] = await stalls(1, (l) => PARSING.test(l));
    expect(line).toMatch(/^warn /);
    expect(line).not.toContain('slept');
  });

  it('writes the memory every five minutes, until it stops', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    running = startStallLog({ watcher: join(import.meta.dirname, 'stallWatcher.ts'), logFile, log: (level, message) => lines.push(`${level} ${message}`) });
    vi.advanceTimersByTime(10 * 60_000);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^info Memory: heap \d+ of \d+ MB, outside it \d+ MB, in RAM \d+ MB/);
    expect(value(lines[0]!, /heap (\d+)/)).toBeLessThanOrEqual(value(lines[0]!, /of (\d+) MB/));
    running.stop();
    vi.advanceTimersByTime(10 * 60_000);
    expect(lines).toHaveLength(2);
  });

  // Windows can't stop a process from outside with a signal.
  describe.skipIf(process.platform === 'win32')('a frozen process', () => {
    it('is told from a long task just before and after it', async () => {
      await start();
      parseForAWhile(1_600);
      await wait(400);
      await freeze(4_000);
      await wait(400);
      parseForAWhile(1_600);
      const tasks = await stalls(2, (l) => PARSING.test(l));
      for (const task of tasks) expect(share(task, LATE)).toBeLessThan(0.5);
      await stalls(1, (l) => stalledFor(l) > 3 && share(l, LATE) > 0.8 && share(l, CPU) < 0.2);
    });

    it('is starved also when it runs a little now and then', async () => {
      await start();
      const steps = Array.from({ length: 12 }, () => `kill -STOP ${process.pid}; sleep 0.4; kill -CONT ${process.pid}; sleep 0.02`).join('; ');
      const stopper = spawn('sh', ['-c', steps], { stdio: 'ignore' });
      const done = new Promise((resolve) => stopper.on('exit', resolve));
      // The thread has work all along, so its beat waits for the end.
      for (const end = performance.now() + 5_000; performance.now() < end; ) JSON.parse('[1]');
      await done;
      await stalls(1, (l) => stalledFor(l) > 3 && share(l, LATE) > 0.2);
    });

    it('is sleep only from when the computer slept until it woke, however late the word of it', async () => {
      const heldUp = (l: string) => l.startsWith('warn ') && share(l, LATE) > 0.8 && stalledFor(l) > 1.5;
      await start();
      const sleptAt = Date.now();
      await freeze(2_000);
      const wokeAt = Date.now();
      running.sleep(sleptAt);
      // Said again on the way back to sleep from a short wake.
      running.sleep(Date.now());
      await wait(300);
      await freeze(2_500);
      running.wake(wokeAt);
      await stalls(1, (l) => l.startsWith('info ') && l.includes('slept'));
      await stalls(1, heldUp);
      // Woke without having slept.
      await freeze(2_000);
      running.wake(Date.now());
      await stalls(2, heldUp);
    });

    it('is sleep between the computer going to sleep and its wake, short wakes in between too', async () => {
      const slept = (l: string) => /^info Stalled for \d+\.\ds \(the computer slept\)/.test(l);
      await start();
      running.sleep(Date.now());
      await freeze(2_000);
      await stalls(1, slept);
      // Awake for a moment, with quiet beats.
      await wait(800);
      await freeze(2_000);
      running.wake(Date.now());
      await stalls(2, slept);
      // Two sleeps, the second before the first has its line.
      for (let i = 0; i < 2; i++) {
        running.sleep(Date.now());
        await freeze(1_800);
        running.wake(Date.now());
        // On a busy computer the next one starts before the engine's beat otherwise, and the two are one stall.
        await wait(300);
      }
      await stalls(4, slept);
      await freeze(3_000);
      await stalls(1, (l) => l.startsWith('warn ') && !l.includes('slept') && stalledFor(l) > 2.5);
      expect(lines.filter(slept)).toHaveLength(4);
    });
  });
});

it('writes what tells the causes apart', () => {
  expect(stallLine({ ms: 34_460, gcMs: 31_000, cpuMs: 1_240, pageFaults: 52_310, watcherLateMs: 300, slept: false, at: 'at an unknown place' })).toBe(
    'Stalled for 34.5s: garbage collection 31.0s, CPU 1.2s, 52310 page faults, watcher thread 0.3s late, at an unknown place',
  );
});

it('writes a stack without folders, which hold the user\'s name', () => {
  const stack = [
    'Error',
    '    at readRows (file:///Users/ada/app.asar/out/main/engine.js:120:14)',
    '    at C:\\Users\\ada\\engine.js:7:3',
    '    at async Object.run (file:///C:/Users/ada/engine.js:8:1)',
    '    at Array.map (<anonymous>)',
    '    at load (/Users/ada (work)/dep.cjs:1:2)',
    '    at C:\\Users\\ada (work)\\x.js:1:2',
    '    at eval (eval at run (file:///Users/ada/x.js:3:4), <anonymous>:1:1)',
    '    at listOnTimeout (node:internal/timers:685:17)',
  ].join('\n');
  expect(stackFrames(stack)).toEqual(['readRows (engine.js:120)', '(anonymous) (engine.js:7)', 'async Object.run (engine.js:8)', 'Array.map (<anonymous>)', 'load (dep.cjs:1)', '(anonymous) (x.js:1)', 'eval (x.js:3:4), <anonymous>:1)', 'listOnTimeout (timers:685)']);
});
