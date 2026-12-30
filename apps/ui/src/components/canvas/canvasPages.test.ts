import { afterEach, describe, expect, it, vi } from 'vitest';
import { canvasPageElement, canvasPageKey, dropCanvasPage, keepCanvasPages, moveCanvasPages, pagesToDrop, reloadCanvasPage, setCanvasPagesTheme, showCanvasPage } from './canvasPages.ts';
import { canvasProjectKey, viewedCanvases } from '../../state/canvasPanelStore.ts';

describe('pagesToDrop', () => {
  const page = (key: string, shownAt: number, shown = false) => ({ key, shown, shownAt });
  it('drops nothing while there is room', () => {
    expect(pagesToDrop([page('a', 1), page('b', 2)], 2)).toEqual([]);
  });
  it('drops the parked pages shown longest ago, never one on show', () => {
    expect(pagesToDrop([page('a', 1, true), page('b', 2), page('c', 3), page('d', 4)], 2)).toEqual(['b', 'c']);
    expect(pagesToDrop([page('a', 1, true), page('b', 2, true), page('c', 3, true)], 2)).toEqual([]);
  });
});

describe('a page that is not attached yet', () => {
  afterEach(() => {
    dropCanvasPage('s1\nboard');
    setCanvasPagesTheme('');
    vi.unstubAllGlobals();
  });
  it('takes a reload and a new theme without a throw, and gets both once it is there', async () => {
    let attached = false;
    let ready = () => {};
    // As Electron's own: every method throws at once before the guest is attached.
    const method = <T>(result: T) => vi.fn(() => {
      if (!attached) throw new Error('The WebView must be attached to the DOM');
      return result;
    });
    const element = { dataset: {}, style: {}, setAttribute: () => {}, remove: () => {}, addEventListener: (_: string, on: () => void) => (ready = on), reload: method(undefined), insertCSS: method(Promise.resolve('k')), removeInsertedCSS: method(Promise.resolve()) };
    vi.stubGlobal('document', { createElement: () => element, body: { append: () => {} } });
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    showCanvasPage('s1\nboard', 'board', 'http://127.0.0.1:1/', 'canvas-a', { isConnected: false } as HTMLElement);
    expect(() => reloadCanvasPage('s1\nboard')).not.toThrow();
    expect(() => setCanvasPagesTheme(':root {}')).not.toThrow();
    await Promise.resolve();
    attached = true;
    ready();
    await vi.waitFor(() => expect(element.insertCSS).toHaveLastReturnedWith(expect.any(Promise)));
    reloadCanvasPage('s1\nboard');
    expect(element.reload).toHaveBeenCalledTimes(2);
    // Without its contents again (they crashed, or it is on its way out): the next theme does not throw either.
    await new Promise((resolve) => setTimeout(resolve));
    attached = false;
    expect(() => setCanvasPagesTheme(':root { color: red }')).not.toThrow();
    await vi.waitFor(() => expect(element.removeInsertedCSS).toHaveBeenCalledWith('k'));
  });
});

describe('what a window has open', () => {
  it('keys a page by its session and canvas', () => {
    expect(canvasPageKey('s1', 'notes')).not.toBe(canvasPageKey('s2', 'notes'));
  });
  it('tells the engine each folder and canvas once', () => {
    const open = new Map([['s1', ['notes', 'board']], ['s2', ['notes']], ['s3', ['notes']], ['s4', []]]);
    const folders = new Map([['s1', '/repo'], ['s2', '/repo'], ['s3', '/repo/.claude/worktrees/w1']]);
    expect([...viewedCanvases(open, folders)].sort()).toEqual(['/repo\nboard', '/repo\nnotes', '/repo/.claude/worktrees/w1\nnotes']);
  });
  it('tells the project a canvas shows on, when not the session folder', () => {
    const open = new Map([['s1', ['~blog', 'notes']]]);
    const folders = new Map([['s1', '/repo']]);
    expect([...viewedCanvases(open, folders, new Map([[canvasProjectKey('s1', '~blog'), '/blog']]))].sort()).toEqual(['/blog\n~blog', '/repo\nnotes']);
  });
});

describe('a session that went on under another id', () => {
  it('keeps its pages, which are not loaded again', () => {
    const element = () => ({ dataset: {} as Record<string, string>, style: {}, setAttribute: () => {}, addEventListener: () => {}, remove: vi.fn() });
    vi.stubGlobal('document', { createElement: element, body: { append: () => {} } });
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const slot = { isConnected: false } as HTMLElement;
    showCanvasPage(canvasPageKey('s1', 'notes'), 'notes', 'http://127.0.0.1:1/', 'canvas-a', slot)();
    const page = canvasPageElement(canvasPageKey('s1', 'notes'))!;
    moveCanvasPages('s1', 's2');
    keepCanvasPages(new Set([canvasPageKey('s2', 'notes')]));
    expect(canvasPageElement(canvasPageKey('s2', 'notes'))).toBe(page);
    expect(page.dataset.canvasKey).toBe(canvasPageKey('s2', 'notes'));
    expect(page.remove).not.toHaveBeenCalled();
    dropCanvasPage(canvasPageKey('s2', 'notes'));
    vi.unstubAllGlobals();
  });
});
