import { describe, expect, it } from 'vitest';
import { shotAttempts, shotFailure, shotFailureText, shotRefusal } from './browserShot.ts';

const onScreen = { onScreen: true, windowHidden: false };
const parked = { onScreen: false, windowHidden: false };

describe('shotAttempts', () => {
  it('repaints a page on screen before it asks DevTools', () => {
    expect(shotAttempts(onScreen)).toEqual(['capture', 'repaint', 'devtools']);
  });

  it('goes to DevTools at once for a parked page or a hidden window', () => {
    expect(shotAttempts(parked)).toEqual(['capture', 'devtools']);
    expect(shotAttempts({ onScreen: true, windowHidden: true })).toEqual(['capture', 'devtools']);
    expect(shotAttempts({ onScreen: null, windowHidden: false })).toEqual(['capture', 'devtools']);
  });
});

describe('shotFailure', () => {
  it('reads the compositor’s errors as nothing drawn', () => {
    for (const message of ['UnknownVizError', 'VizSentEmptyBitmap', 'EmbeddingTokenChanged', 'empty', 'timeout', ' UnknownVizError ']) expect(shotFailure(message)).toBe('not-drawn');
  });

  it('knows a page that went', () => {
    expect(shotFailure('Frame Gone')).toBe('gone');
    expect(shotFailure('Object has been destroyed')).toBe('gone');
  });

  it('knows a page held by another debugger, and anything else', () => {
    expect(shotFailure('debugger')).toBe('busy');
    expect(shotFailure('Something new')).toBe('other');
  });
});

describe('shotRefusal', () => {
  it('carries the panel’s code only when the panel is what is missing', () => {
    expect(shotRefusal(parked, ['UnknownVizError', 'timeout'])).toMatchObject({ error: true, blocked: 'browser-hidden' });
    for (const result of [shotRefusal(parked, ['Frame Gone']), shotRefusal({ onScreen: false, windowHidden: true }, ['UnknownVizError']), shotRefusal(onScreen, ['UnknownVizError'])]) {
      expect(result.error).toBe(true);
      expect(result.blocked).toBeUndefined();
    }
  });
});

describe('shotFailureText', () => {
  it('says the panel is not on screen for a parked page', () => {
    const text = shotFailureText(parked, ['UnknownVizError', 'timeout']);
    expect(text).toContain('The Browser panel is not on screen, so there is nothing to capture.');
    expect(text).toContain('snapshot and read');
  });

  it('says to show a minimized or hidden window', () => {
    expect(shotFailureText({ onScreen: true, windowHidden: true }, ['UnknownVizError'])).toContain('minimized or hidden');
  });

  it('says a page that went away should be opened again, wherever it was', () => {
    expect(shotFailureText(parked, ['UnknownVizError', 'Frame Gone'])).toContain('Use open to load it again.');
  });

  it('asks to try again for a page on screen that drew nothing', () => {
    expect(shotFailureText(onScreen, ['UnknownVizError', 'VizSentEmptyBitmap', 'debugger'])).toContain('Try again in a moment');
  });

  it('passes on an error the agent may act on', () => {
    expect(shotFailureText(onScreen, ['UnknownVizError', 'Out of memory'])).toContain('The screenshot failed: Out of memory.');
  });

  it('never shows the compositor’s own error names', () => {
    const places = [onScreen, parked, { onScreen: null, windowHidden: false }, { onScreen: true, windowHidden: true }];
    for (const place of places) {
      const text = shotFailureText(place, ['UnknownVizError', 'VizSentEmptyBitmap', 'EmbeddingTokenChanged', 'empty', 'timeout', 'debugger']);
      expect(text).not.toMatch(/Viz|EmbeddingToken|empty|timeout|debugger/);
      expect(text).not.toContain('—');
    }
  });
});
