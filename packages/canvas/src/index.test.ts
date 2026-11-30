import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { standaloneDataDir, standInAnswers } from './index.ts';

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
});
