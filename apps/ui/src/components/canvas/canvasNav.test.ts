import { describe, expect, it } from 'vitest';
import { canvasOn, listedCanvases, navCanvasIds, removeFromBar, showOnBar } from './canvasNav.ts';

describe('your canvases on the activity bar', () => {
  const prefs = { '~b': { on: false } };

  it('gives a button to the picked canvases that are on and still exist, in order', () => {
    expect(navCanvasIds(['~c', '~a', '~b', '~gone'], prefs, ['~a', '~b', '~c'])).toEqual(['~c', '~a']);
    expect(canvasOn(prefs, '~a')).toBe(true);
    expect(canvasOn(prefs, '~b')).toBe(false);
  });

  it('shows a canvas once, at the end, and removes it again', () => {
    expect(showOnBar(['~a'], '~c')).toEqual(['~a', '~c']);
    expect(showOnBar(['~a'], '~a')).toEqual(['~a']);
    expect(removeFromBar(['~a', '~c'], '~a')).toEqual(['~c']);
  });

  it('lists the canvases that are on, by a filter on the name or id', () => {
    const all = [
      { id: '~a', name: 'Blog dashboard' },
      { id: '~b', name: 'Off one' },
      { id: '~prs', name: 'Pull requests' },
    ];
    expect(listedCanvases(all, prefs, '').map((c) => c.id)).toEqual(['~a', '~prs']);
    expect(listedCanvases(all, prefs, 'pull').map((c) => c.id)).toEqual(['~prs']);
    expect(listedCanvases(all, prefs, '~a').map((c) => c.id)).toEqual(['~a']);
  });
});
