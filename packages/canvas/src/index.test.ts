import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { exitAfterMs, standaloneDataDir, standaloneStopText, standInAnswers } from './index.ts';

const here = resolve(import.meta.dirname);

describe('a canvas on its own', () => {
  it('keeps its data in a folder of its own, named after the canvas, never the project', () => {
    expect(standaloneDataDir(join('/code', 'blog', '.seshboard', 'canvases', 'notes', 'canvas.mjs'), '/tmp')).toBe(join('/tmp', 'seshboard-canvas', 'notes'));
    expect(standaloneDataDir(undefined, '/tmp')).toBe(join('/tmp', 'seshboard-canvas', 'canvas'));
  });

  it('answers with a stand-in only when asked, empty or from a file', () => {
    expect(standInAnswers(undefined)).toBeNull();
    const empty = standInAnswers('1')!;
    expect(empty('sessions', {})).toEqual([]);
    expect(empty('badge', { value: 3 })).toBeNull();
    expect(empty('companions', null)).toEqual([]);
    expect((empty('tokens', { period: 'week' }) as { period: string; rows: unknown[] }).period).toBe('week');
    expect(empty('startSessions', { starts: [{}, {}] })).toEqual([
      { sessionId: 'stand-in-1', error: null },
      { sessionId: 'stand-in-2', error: null },
    ]);
    const fromFile = standInAnswers('/standin.json', () => JSON.stringify({ sessions: [{ id: 's1' }], usage: [{ profile: { id: 'p', name: 'Me' } }] }))!;
    expect(fromFile('sessions', {})).toEqual([{ id: 's1' }]);
    expect(fromFile('usage', null)).toEqual([{ profile: { id: 'p', name: 'Me' } }]);
    expect(() => standInAnswers('/missing.json', () => 'not json')).toThrow(/SESHBOARD_CANVAS_STANDIN: couldn't read \/missing\.json/);
  });

  it('reads how long to run from SESHBOARD_CANVAS_EXIT_AFTER, and refuses what is not a time', () => {
    expect(exitAfterMs(undefined)).toBeNull();
    expect(exitAfterMs('')).toBeNull();
    expect(exitAfterMs('90s')).toBe(90_000);
    expect(exitAfterMs('10m')).toBe(600_000);
    expect(exitAfterMs('1h')).toBe(3_600_000);
    expect(exitAfterMs('1.5')).toBe(1_500);
    expect(() => exitAfterMs('soon')).toThrow(/SESHBOARD_CANVAS_EXIT_AFTER: soon is not a time/);
    expect(() => exitAfterMs('0')).toThrow(/is not a time/);
  });

  it('says how to stop it by its own process ID, and when it stops by itself', () => {
    expect(standaloneStopText(4242, undefined)).toBe('Stop it with: kill 4242');
    expect(standaloneStopText(4242, '10m')).toBe('Stop it with: kill 4242\nIt stops by itself after 10m (SESHBOARD_CANVAS_EXIT_AFTER).');
  });

  it('run by hand, prints its address and process ID, then closes the canvas and exits after its time', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seshboard-runner-'));
    try {
      mkdirSync(join(dir, 'notes'));
      const entry = join(dir, 'notes', 'canvas.mjs');
      writeFileSync(
        entry,
        `import { canvas, serve } from '@seshboard/canvas';
serve(canvas({ api: 1, name: 'Notes', description: 'Notes', open: () => ({ url: 'http://127.0.0.1:1/' }), close: () => console.log('closed') }));
setInterval(() => {}, 1000);`,
      );
      // As canvas_guide's command starts it, with plain Node in place of the app's binary and no IPC channel.
      const child = spawn(process.execPath, [join(here, 'runner.ts'), join(here, 'index.ts'), entry], { cwd: dir, env: { ...process.env, SESHBOARD_CANVAS_EXIT_AFTER: '0.5s' }, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      let err = '';
      child.stdout.setEncoding('utf8').on('data', (text: string) => (out += text));
      child.stderr.setEncoding('utf8').on('data', (text: string) => (err += text));
      const code = await new Promise<number | null>((done) => child.on('exit', (exit) => done(exit)));
      expect(code).toBe(0);
      expect(out).toBe(`http://127.0.0.1:1/\nStop it with: kill ${child.pid}\nIt stops by itself after 0.5s (SESHBOARD_CANVAS_EXIT_AFTER).\nclosed\n`);
      expect(err).toContain('Stopping: ran for 0.5s (SESHBOARD_CANVAS_EXIT_AFTER).');
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
