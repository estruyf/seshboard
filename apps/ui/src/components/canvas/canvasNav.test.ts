import { describe, expect, it } from 'vitest';
import { navCanvasIds, offerCanvas, offeredCanvasIds, pinCanvas, toggleNavCanvas, unpinCanvas } from './canvasNav.ts';

describe('your canvases on the activity bar', () => {
  const prefs = { '~a': { offered: true }, '~b': { offered: true, on: false }, '~c': {} };

  it('shows only shown, offered, on canvases that still exist', () => {
    expect(navCanvasIds(['~c', '~a', '~b', '~gone'], { ...prefs, '~gone': { offered: true } }, ['~a', '~b', '~c'])).toEqual(['~a']);
  });

  it('lists the offered, on ones in its menu', () => {
    expect(offeredCanvasIds(prefs, ['~a', '~b', '~c'])).toEqual(['~a']);
  });

  it('pins from a session\'s rail: offered and shown at the end', () => {
    expect(pinCanvas({}, ['~a'], '~c')).toEqual({ canvasPrefs: { '~c': { offered: true } }, navCanvases: ['~a', '~c'] });
    expect(pinCanvas(prefs, ['~a'], '~a').navCanvases).toEqual(['~a']);
  });

  it('unpins and toggles from the bar\'s menu', () => {
    expect(unpinCanvas(['~a', '~c'], '~a')).toEqual(['~c']);
    expect(toggleNavCanvas(['~a'], '~c')).toEqual(['~a', '~c']);
    expect(toggleNavCanvas(['~a', '~c'], '~a')).toEqual(['~c']);
  });

  it('takes a canvas off the bar when Settings stops offering it', () => {
    expect(offerCanvas(prefs, ['~a'], '~a', false)).toEqual({ canvasPrefs: { '~b': { offered: true, on: false }, '~c': {} }, navCanvases: [] });
    expect(offerCanvas({}, [], '~c', true)).toEqual({ canvasPrefs: { '~c': { offered: true } }, navCanvases: [] });
  });
});
