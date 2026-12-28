import { describe, expect, it } from 'vitest';
import { answered, onWhite, shotAttempts, shotFailure, shotFailureText, shotRefusal } from './browserShot.ts';

const onScreen = { onScreen: true, windowHidden: false };
const parked = { onScreen: false, windowHidden: false };

describe('shotAttempts', () => {
  it('repaints a page on screen before it asks DevTools', () => {
    expect(shotAttempts(onScreen)).toEqual(['capture', 'repaint', 'devtools']);
  });

  it('asks DevTools for a new frame first for a page behind its panel or a hidden window', () => {
    for (const place of [parked, { onScreen: true, windowHidden: true }, { onScreen: null, windowHidden: false }]) expect(shotAttempts(place)).toEqual(['devtools', 'capture']);
  });
});

describe('answered', () => {
  /** A page whose site answers at the `at`th look. */
  const page = (at: number, gone = false) => {
    let looks = 0;
    return { getURL: () => (at > 1 ? 'https://a.example/' : ''), isWaitingForResponse: () => ++looks < at, isDestroyed: () => gone };
  };

  it('waits for the site to answer, and says when it does not', async () => {
    const start = performance.now();
    expect(await answered(page(3), 5_000)).toBe(true);
    expect(performance.now() - start).toBeGreaterThan(80);
    expect(await answered(page(Infinity), 60)).toBe(false);
    // Just attached: no address yet.
    expect(await answered(page(1), 60)).toBe(false);
    // A page that is gone has its own answer.
    expect(await answered(page(Infinity, true), 60)).toBe(true);
  });
});

describe('onWhite', () => {
  it('makes a transparent page white, leaves a solid one and mixes what is between', () => {
    const pixels = Uint8Array.from([0, 0, 0, 0, 10, 20, 30, 255, 0, 0, 100, 100]);
    onWhite(pixels);
    expect([...pixels]).toEqual([255, 255, 255, 255, 10, 20, 30, 255, 155, 155, 255, 255]);
    // A colour above its opacity, which scaling a picture can give, doesn't wrap round to black.
    const over = Uint8Array.from([200, 0, 0, 100]);
    onWhite(over);
    expect([...over]).toEqual([255, 155, 155, 255]);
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
    expect(text).toContain('Browser panel is not on screen');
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
