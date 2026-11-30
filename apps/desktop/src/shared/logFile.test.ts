import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LogFile, teeConsole } from './logFile.ts';

const DAY = 24 * 60 * 60 * 1000;
let dir = '';

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = '';
});

function folder(): string {
  dir = mkdtempSync(join(tmpdir(), 'seshboard-logfile-'));
  return dir;
}

describe('LogFile', () => {
  it('writes timestamped lines and makes its folder', () => {
    const file = join(folder(), 'logs', 'engine.log');
    const log = new LogFile(file, { now: () => Date.parse('2026-11-30T09:00:00Z') });
    log.write('info Engine started');
    expect(readFileSync(file, 'utf8')).toBe('2026-11-30T09:00:00.000Z info Engine started\n');
  });

  it('rolls over at the size limit and keeps only `keep` older files', () => {
    const file = join(folder(), 'main.log');
    const log = new LogFile(file, { maxBytes: 60, keep: 2 });
    for (let i = 0; i < 12; i++) log.write(`line ${i} ${'x'.repeat(10)}`);
    expect(readdirSync(dir).sort()).toEqual(['main.log', 'main.log.1', 'main.log.2']);
    for (const name of readdirSync(dir)) expect(readFileSync(join(dir, name)).length).toBeLessThanOrEqual(60);
    expect(readFileSync(file, 'utf8')).toContain('line 11');
    expect(readFileSync(`${file}.2`, 'utf8')).not.toContain('line 0 ');
  });

  it('counts what was in the file before it started', () => {
    const file = join(folder(), 'main.log');
    writeFileSync(file, 'x'.repeat(50));
    new LogFile(file, { maxBytes: 60 }).write('a line that does not fit');
    expect(readFileSync(`${file}.1`, 'utf8')).toBe('x'.repeat(50));
  });

  it('drops files not written for longer than the age limit, and numbered ones past keep', () => {
    const now = Date.parse('2026-11-30T09:00:00Z');
    const file = join(folder(), 'engine.log');
    const old = new Date(now - 20 * DAY);
    for (const name of ['engine.log', 'engine.log.1', 'main.log']) {
      writeFileSync(join(dir, name), 'old\n');
      utimesSync(join(dir, name), old, old);
    }
    writeFileSync(join(dir, 'engine.log.2'), 'recent\n');
    writeFileSync(join(dir, 'engine.log.9'), 'past keep\n');
    writeFileSync(join(dir, 'engine.log.bak'), 'not a log of ours\n');
    new LogFile(file, { now: () => now, maxAgeDays: 14, keep: 3 }).write('new');
    expect(readdirSync(dir).sort()).toEqual(['engine.log', 'engine.log.2', 'engine.log.bak', 'main.log']);
    expect(readFileSync(file, 'utf8')).not.toContain('old');
  });

  it('never throws when it cannot write', () => {
    const file = join(folder(), 'blocked');
    writeFileSync(file, 'a file where the folder should be');
    expect(() => new LogFile(join(file, 'main.log')).write('lost')).not.toThrow();
  });
});

describe('teeConsole', () => {
  it('writes console calls to the log with their level, and still to the console', () => {
    const file = join(folder(), 'main.log');
    const seen: unknown[][] = [];
    const target = { log: (...a: unknown[]) => seen.push(a), info: () => {}, debug: () => {}, warn: () => {}, error: (...a: unknown[]) => seen.push(a) };
    const restore = teeConsole(new LogFile(file), target);
    target.log('[main] engine connected %dms', 12);
    target.error('[main] failed', new Error('boom'));
    restore();
    target.log('after restore');
    const text = readFileSync(file, 'utf8');
    expect(text).toContain('info [main] engine connected 12ms');
    expect(text).toContain('error [main] failed Error: boom');
    expect(text).not.toContain('after restore');
    expect(seen).toHaveLength(3);
  });
});
