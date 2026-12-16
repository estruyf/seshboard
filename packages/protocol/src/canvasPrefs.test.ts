import { describe, expect, it } from 'vitest';
import { canvasFolderName, canvasIdleMs, canvasSessionKey, isMyCanvas, sanitizeCanvasPrefs, sanitizeCanvasSessions, sanitizeNavCanvases, withCanvasPref } from './canvasPrefs.ts';
import { sanitizePreferences } from './bridge.ts';

describe('canvas ids', () => {
  it('tells your canvases by the ~', () => {
    expect(isMyCanvas('~notes')).toBe(true);
    expect(isMyCanvas('notes')).toBe(false);
    expect(canvasFolderName('~notes')).toBe('notes');
  });
});

describe('canvasIdleMs', () => {
  it('uses the canvas\'s own time, the default, or never', () => {
    expect(canvasIdleMs(undefined, 5)).toBe(300_000);
    expect(canvasIdleMs({ idle: 15 }, 5)).toBe(900_000);
    expect(canvasIdleMs({ idle: 'default' }, 1)).toBe(60_000);
    expect(canvasIdleMs({ idle: 'never' }, 5)).toBeNull();
  });
});

describe('stored canvas preferences', () => {
  it('keeps only your canvases, and only what differs from the defaults', () => {
    // An `offered` from before the Canvases item is dropped.
    expect(sanitizeCanvasPrefs({ '~a': { on: false, offered: true, idle: 15 }, '~b': { on: true, idle: 'default' }, notes: { on: false }, '~c': { idle: 7 }, '~D': {} })).toEqual({ '~a': { on: false, idle: 15 } });
    expect(sanitizeCanvasPrefs([])).toEqual({});
  });

  it('drops a choice back at its default', () => {
    expect(withCanvasPref({ '~a': { on: false } }, '~a', { on: true })).toEqual({});
    expect(withCanvasPref({}, '~a', { idle: 'never' })).toEqual({ '~a': { idle: 'never' } });
  });

  it('keeps the activity bar\'s canvases once, yours only', () => {
    expect(sanitizeNavCanvases(['~a', '~a', 'b', 3, '~c'])).toEqual(['~a', '~c']);
  });

  it('keeps each canvas\'s sessions, at most 20', () => {
    const key = canvasSessionKey('~a', '/blog');
    expect(sanitizeCanvasSessions({ [key]: [...Array.from({ length: 25 }, (_, i) => `s${i}`), 's24'], 'bad id\n': ['x'] })).toEqual({ [key]: Array.from({ length: 20 }, (_, i) => `s${i + 4}`).filter((id) => id !== 's24').concat('s24').slice(-20) });
  });

  it('reads them with the other preferences', () => {
    expect(sanitizePreferences({ canvasesFolder: '/x', canvasIdleMinutes: 15, canvasPrefs: { '~a': { idle: 'never' } }, navCanvases: ['~a'] })).toMatchObject({ canvasesFolder: '/x', canvasIdleMinutes: 15, canvasPrefs: { '~a': { idle: 'never' } }, navCanvases: ['~a'] });
    expect(sanitizePreferences({ canvasIdleMinutes: 7 }).canvasIdleMinutes).toBeUndefined();
  });
});
