import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentPageAct } from '@seshboard/protocol/client';
import { PageActs } from './pageActs.ts';
import { PageDrag } from './pageDrag.ts';
import { usedElsewhere } from './pageInput.ts';
import type { PageStream } from './pageStream.ts';

const down: AgentPageAct = { mouse: 'down', x: 0.5, y: 0.5, clicks: 1 };
const drag: AgentPageAct = { mouse: 'drag', x: 0.6, y: 0.5, clicks: 1 };
const up: AgentPageAct = { mouse: 'up', x: 0.7, y: 0.5, clicks: 1 };

describe('PageActs', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const page = (id: number) => {
    const did: string[] = [];
    const it = { url: 'https://a.example/login', gone: false, asked: '', focus: async (): Promise<unknown> => true };
    const catches: unknown[] = [];
    const drag = new PageDrag(async (method, params) => {
      const { type, enabled } = params as { type?: string; enabled?: boolean };
      if (type) did.push(type);
      else catches.push(enabled);
    });
    const contents = {
      id,
      isDestroyed: () => it.gone,
      getURL: () => it.url,
      getZoomFactor: () => 1,
      sendInputEvent: (e: { type: string; x?: number; keyCode?: string }) => void did.push(`${e.type} ${e.keyCode ?? e.x}`),
      insertText: async (text: string) => void did.push(`text ${text}`),
      mainFrame: { executeJavaScript: async () => void did.push('select all') },
      hostWebContents: { executeJavaScript: (script: string) => ((it.asked = script), it.focus()) },
    };
    const stream = { live: true, view: { width: 100, height: 100 }, drag, page: contents } as unknown as PageStream;
    return { it, did, catches, drag, stream };
  };
  const setup = () => {
    const a = page(1);
    const now = { stream: a.stream as PageStream | null, enabled: true, agents: async () => true };
    const kept: number[] = [];
    const acts = new PageActs({ enabled: () => now.enabled, stream: () => now.stream, agents: () => now.agents(), keepKeyboard: async (id) => void kept.push(id) });
    const act = async (what: AgentPageAct) => {
      const done = acts.act('s', what);
      await vi.advanceTimersByTimeAsync(10);
      return done;
    };
    return { a, now, kept, acts, act };
  };

  it('presses, drags and lets go in that order, and the window keeps its keys', async () => {
    const { a, act, kept } = setup();
    for (const what of [down, drag, up]) expect(await act(what)).toBe(true);
    expect(a.did).toEqual(['mouseMove 50', 'mouseDown 50', 'mouseMove 60', 'mouseUp 70']);
    expect(kept).toEqual([1]);
    a.did.length = 0;
    // One that was never pressed doesn't come up either, nor drags.
    expect(await act(drag)).toBe(false);
    await act(up);
    expect(a.did).toEqual([]);
  });

  it('does nothing any more that still waits when the page is taken back', async () => {
    const { a, acts } = setup();
    let answer = (_: boolean) => {};
    a.it.focus = () => new Promise((resolve) => (answer = resolve));
    const pressed = acts.act('s', down);
    // It waits for the window now.
    await vi.advanceTimersByTimeAsync(0);
    acts.end('s');
    answer(true);
    expect(await pressed).toBe(false);
    // Whoever sits there can drag again.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(a.catches).toEqual([true, false]);
    const typed = acts.act('s', { text: 'secret' });
    acts.end('s');
    await vi.advanceTimersByTimeAsync(10);
    expect(await typed).toBe(false);
    expect(a.did).toEqual([]);
  });

  it('lets go beside the page when the take over ends, which clicks and drops nothing', async () => {
    const { a, act, acts } = setup();
    await act(down);
    a.drag.started({});
    await act(drag);
    a.did.length = 0;
    acts.end('s');
    acts.end('s');
    expect(a.did).toEqual(['dragCancel', 'mouseUp -1']);
  });

  it('lets go also without a picture, with the browser off, or with another tab in its place', async () => {
    const { a, now, act, acts } = setup();
    await act(down);
    now.stream = null;
    now.enabled = false;
    await act(up);
    expect(a.did.splice(0)).toEqual(['mouseMove 50', 'mouseDown 50', 'mouseUp 50']);
    now.stream = a.stream;
    now.enabled = true;
    await act(down);
    const b = page(2);
    now.stream = b.stream;
    expect(await act(drag)).toBe(false);
    await act(down);
    expect(a.did).toEqual(['mouseMove 50', 'mouseDown 50', 'mouseUp -1']);
    expect([...usedElsewhere]).toEqual([1, 2]);
    acts.end('s');
    expect(b.did).toEqual(['mouseMove 50', 'mouseDown 50', 'mouseUp -1']);
    expect([...usedElsewhere]).toEqual([]);
  });

  it('leaves the next one’s press alone when an earlier one is called off', async () => {
    const { a, acts } = setup();
    let answer = (_: boolean) => {};
    a.it.focus = () => new Promise((resolve) => (answer = resolve));
    const first = acts.act('s', down);
    await vi.advanceTimersByTimeAsync(0);
    acts.end('s');
    a.it.focus = async () => true;
    const second = acts.act('s', down);
    await vi.advanceTimersByTimeAsync(10);
    answer(true);
    expect([await first, await second]).toEqual([false, true]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(a.catches).toEqual([true, true]);
    a.drag.started({});
    expect(a.did.at(-1)).toBe('dragEnter');
  });

  it('drops nothing on another site than the one it was dragged on', async () => {
    const { a, act } = setup();
    const site = 'https://a.example';
    await act({ ...down, site });
    a.drag.started({});
    a.it.url = 'https://b.example/';
    a.did.length = 0;
    await act({ ...up, site });
    expect(a.did).toEqual(['dragCancel', 'mouseUp -1']);
  });

  it('keeps the keyboard in the window also when Tab leaves the page, and asks nothing for other keys', async () => {
    const { a, kept, act } = setup();
    await act({ key: 'Enter', shift: false });
    expect([a.it.asked, kept]).toEqual(['', []]);
    await act({ key: 'Tab', shift: false });
    expect(a.it.asked).toContain('keptFocus');
    expect(kept).toEqual([1]);
    a.did.length = 0;
    a.it.focus = async () => undefined;
    expect(await act({ key: 'Tab', shift: false })).toBe(false);
    expect(a.did).toEqual([]);
  });

  it('presses nothing while the window can’t say that it keeps the keyboard', async () => {
    const { a, acts } = setup();
    a.it.focus = () => new Promise(() => {});
    const pressed = acts.act('s', down);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await pressed).toBe(false);
    expect(a.did).toEqual([]);
  });

  it('never lands on another site than the one in the picture', async () => {
    const { a, act, acts } = setup();
    const site = 'https://a.example';
    expect(await act({ text: 'ok', site })).toBe(true);
    // It goes there while the text waits.
    const typed = acts.act('s', { text: 'secret', site });
    a.it.url = 'https://b.example/';
    await vi.advanceTimersByTimeAsync(10);
    expect(await typed).toBe(false);
    for (const what of [down, { key: 'Enter', shift: false }, { key: 'SelectAll', shift: false }] as const) expect(await act({ ...what, site })).toBe(false);
    // A file has no site.
    expect(await act({ text: 'secret', site: null })).toBe(false);
    expect(a.did).toEqual(['text ok']);
    // Where the pointer goes does no harm.
    expect(await act({ mouse: 'move', x: 0.1, y: 0.1, clicks: 1, site })).toBe(true);
    expect(await act({ key: 'SelectAll', shift: false, site: 'https://b.example' })).toBe(true);
    expect(a.did).toEqual(['text ok', 'mouseMove 10', 'select all']);
  });

  it('acts in no page that someone here went to in the agent’s tab, also when that shows while it waits', async () => {
    const { a, now, act, acts } = setup();
    now.agents = async () => false;
    for (const what of [down, { mouse: 'move', x: 0.1, y: 0.1, clicks: 1 }, { text: 'x' }, { key: 'Enter', shift: false }] as const) expect(await act(what)).toBe(false);
    now.agents = async () => (acts.end('s'), true);
    expect(await act({ text: 'x' })).toBe(false);
    expect(a.did).toEqual([]);
  });

  it('acts in nothing without a picture, or with the browser off', async () => {
    const { a, now, act } = setup();
    now.enabled = false;
    expect(await act({ text: 'x' })).toBe(false);
    now.enabled = true;
    now.stream = { ...a.stream, view: { width: 0, height: 0 } } as PageStream;
    expect(await act(down)).toBe(false);
    a.it.gone = true;
    now.stream = a.stream;
    expect(await act({ text: 'x' })).toBe(false);
    expect(a.did).toEqual([]);
  });
});
