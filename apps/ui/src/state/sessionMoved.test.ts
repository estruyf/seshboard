import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_TABS, ownerTabs } from '../components/webPreview/browserTabs.ts';
import { canvasPageElement, canvasPageKey, dropCanvasPage, showCanvasPage } from '../components/canvas/canvasPages.ts';
import { useCanvasPanels } from './canvasPanelStore.ts';
import { useCanvasView } from './canvasViewStore.ts';
import { useDiffComments } from './diffCommentsStore.ts';
import { panelDraft, usePanelDrafts } from './panelDraftsStore.ts';
import { usePreferences } from './preferencesStore.ts';
import { commitsOf } from '../components/computers/changesThere.ts';
import { keepRemoteCanvases, useRemoteCanvasStore, type RemoteCanvasView } from './remoteCanvasStore.ts';
import { moveSessionState } from './sessionMoved.ts';
import { readSessionView } from './sessionView.ts';
import { useWebPreview } from './webPreviewStore.ts';

// The stores read the window as they load.
vi.hoisted(() => vi.stubGlobal('window', { addEventListener: () => {}, location: { search: '' } }));

const web = () => useWebPreview.getState();
const urls = (owner: string) => ownerTabs(web(), owner).map((t) => t.url);

beforeEach(() => {
  usePreferences.setState((s) => ({ prefs: { ...s.prefs, browserEnabled: true, webPreview: true } }));
  useWebPreview.setState({ ...NO_TABS, panels: new Set(), full: new Set(), closed: [], confirming: null });
  useDiffComments.setState({ comments: {} });
});

describe('a session that goes on under another id', () => {
  it.each([
    ['here', 's1', 's2'],
    ['on another computer', 'remote:mac:s1', 'remote:mac:s2'],
  ])('keeps its browser open on the same tabs, %s', (_where, from, to) => {
    web().open(from, 'http://localhost:3000/');
    web().openTab(from, 'http://localhost:4000/');
    const view = readSessionView(from);
    expect(view.web).not.toBeNull();
    moveSessionState(from, to);
    expect(urls(to)).toEqual(['http://localhost:3000/', 'http://localhost:4000/']);
    expect(urls(from)).toEqual([]);
    expect(web().panels.has(to)).toBe(true);
    expect(readSessionView(to)).toEqual(view);
  });

  it('keeps tabs behind a closed panel, and its review comments', () => {
    web().open('s1', 'http://localhost:3000/');
    web().hide('s1');
    useDiffComments.getState().add('s1', '/work/app', 'a.ts', { side: 'new', start: 1, end: 1 } as never, 'why?');
    moveSessionState('s1', 's2');
    expect(urls('s2')).toEqual(['http://localhost:3000/']);
    expect(web().panels.has('s2')).toBe(false);
    expect(Object.entries(useDiffComments.getState().comments).map(([id, list]) => [id, list.map((c) => c.body)])).toEqual([['s2', ['why?']]]);
  });

  it('keeps its canvases open in the side panel, on the same projects', () => {
    useCanvasPanels.setState({ open: new Map(), folders: new Map(), projects: new Map() });
    useCanvasPanels.getState().setOpen('s1', 'board', true, '/work');
    useCanvasPanels.getState().setProject('s1', 'board', '/other');
    useCanvasPanels.getState().setOpen('s10', 'board', true, '/ten');
    useCanvasPanels.getState().setProject('s10', 'board', '/else');
    moveSessionState('s1', 's2');
    const { open, folders, projects } = useCanvasPanels.getState();
    expect([[...open], [...folders], [...projects]]).toEqual([
      [['s2', ['board']], ['s10', ['board']]],
      [['s2', '/work'], ['s10', '/ten']],
      [['s2\nboard', '/other'], ['s10\nboard', '/else']],
    ]);
  });

  it('keeps the pages of its canvases', () => {
    const element = { dataset: {}, style: {}, setAttribute: () => {}, addEventListener: () => {}, remove: () => {} };
    vi.stubGlobal('document', { createElement: () => element, body: { append: () => {} } });
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    showCanvasPage(canvasPageKey('s1', 'board'), 'board', 'http://127.0.0.1:1/', 'canvas-a', { isConnected: false } as HTMLElement)();
    moveSessionState('s1', 's2');
    expect(canvasPageElement(canvasPageKey('s2', 'board'))).toBe(element);
    dropCanvasPage(canvasPageKey('s2', 'board'));
    for (const name of ['document', 'requestAnimationFrame', 'cancelAnimationFrame']) vi.stubGlobal(name, undefined);
  });

  it('keeps the ports of its canvases on another computer, and asks again for one still opening', () => {
    const view: RemoteCanvasView = { computerId: 'mac', id: 'v1', url: 'http://127.0.0.1:1/', partition: 'p', opening: false, problem: null, stale: false, usedAt: 1 };
    const [from, to] = ['remote:mac:s1', 'remote:mac:s2'];
    useRemoteCanvasStore.setState({
      lists: new Map([[from, []]]),
      views: new Map([[canvasPageKey(from, 'board'), view], [canvasPageKey(from, 'late'), { ...view, id: null, opening: true }], [canvasPageKey('remote:mac:s10', 'board'), view]]),
    });
    const call = vi.fn(async () => ({}));
    // As `useCanvasSync` does whenever the open panels change.
    const off = useCanvasPanels.subscribe(({ open }) => keepRemoteCanvases({ call } as never, new Set([...open].flatMap(([id, keys]) => [...keys].map((key) => canvasPageKey(id, key))))));
    useCanvasPanels.setState({ open: new Map([[from, ['board', 'late']], ['remote:mac:s10', ['board']]]), folders: new Map(), projects: new Map() });
    moveSessionState(from, to);
    off();
    const { views, lists } = useRemoteCanvasStore.getState();
    expect([...views.keys()]).toEqual([canvasPageKey(to, 'board'), canvasPageKey('remote:mac:s10', 'board')]);
    expect([...lists.keys()]).toEqual([to]);
    expect(call).not.toHaveBeenCalled();
  });

  it('stays beside the canvas that shows it, and leaves the other canvases', () => {
    useCanvasView.setState({ chat: new Map([['~a\n/work', 's1'], ['~b\n/work', 's3']]) });
    moveSessionState('s1', 's2');
    expect([...useCanvasView.getState().chat.values()]).toEqual(['s2', 's3']);
  });

  it('keeps what you typed in its panels', () => {
    usePanelDrafts.getState().write('s1', 'ask', 'Why this');
    moveSessionState('s1', 's2');
    expect(panelDraft(usePanelDrafts.getState().drafts, 's2', 'ask')).toBe('Why this');
  });

  it('keeps that the answer to its last commit there got lost', async () => {
    await expect(commitsOf('remote:pc:s1')([], () => Promise.reject(new Error('timed out')))).rejects.toThrow();
    moveSessionState('remote:pc:s1', 'remote:pc:s2');
    expect(await commitsOf('remote:pc:s2')([], async (staged) => staged)).toBe(true);
  });
});
