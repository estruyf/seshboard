import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { stallLine, startStallLog, type StallLog } from './stallLog.ts';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function parseForAWhile(ms: number): void {
  const text = JSON.stringify(Array.from({ length: 5_000 }, (_, i) => ({ i })));
  for (const end = performance.now() + ms; performance.now() < end; ) JSON.parse(text);
}

describe('stall log', () => {
  let running: StallLog | undefined;
  afterEach(() => running?.stop());

  const start = () => {
    const lines: string[] = [];
    running = startStallLog({ watcher: join(import.meta.dirname, 'stallWatcher.ts'), log: (level, message) => lines.push(`${level} ${message}`) });
    return lines;
  };
  const stalls = (lines: string[]) => lines.filter((line) => line.startsWith('warn Stalled'));
  const reported = async (lines: string[]) => {
    for (let i = 0; i < 100 && stalls(lines).length === 0; i++) await wait(100);
    return stalls(lines)[0] ?? '';
  };

  it('names the function that held the thread up, and lets it go on', async () => {
    const lines = start();
    await wait(1_500);
    parseForAWhile(2_500);
    const line = await reported(lines);
    expect(line).toMatch(/^warn Stalled for \d+\.\ds: garbage collection/);
    // Not always the innermost: it can be in a call of its own.
    expect(line).toMatch(/parseForAWhile \(stallLog\.test\.ts:\d+\)/);
    expect(line).toContain('Memory: heap ');
    expect(line).not.toContain('slept');
  }, 30_000);

  it('says when the computer slept', async () => {
    const lines = start();
    await wait(500);
    parseForAWhile(1_600);
    running!.woke();
    expect(await reported(lines)).toContain('(the computer slept)');
  }, 30_000);

  it('writes what tells the causes apart', () => {
    expect(stallLine({ ms: 34_460, gcMs: 31_000, cpuMs: 1_240, pageFaults: 52_310, watcherLateMs: 300, slept: false, frames: [] })).toBe(
      'Stalled for 34.5s: garbage collection 31.0s, CPU 1.2s, 52310 pages read from disk, watcher thread 0.3s late, at an unknown place',
    );
  });
});
