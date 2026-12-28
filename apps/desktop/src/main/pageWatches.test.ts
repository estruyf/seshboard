import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserToolResult } from '@seshboard/protocol/bridge';
import { PageDebuggers } from './pageDebugger.ts';
import type { StreamedPage } from './pageStream.ts';
import { CRASHED, NOT_DRAWN, OFF, PageWatches } from './pageWatches.ts';

/** A page that gives a picture when a stream starts, as Chromium does, and at each `change` while one runs. */
function fakePage(url: string, draws = true) {
  let attached = false;
  let casting = false;
  let shown = 0;
  const state = { crashed: false };
  const devtools = Object.assign(new EventEmitter(), {
    isAttached: () => attached,
    attach: () => void (attached = true),
    detach: () => ((attached = casting = false), void devtools.emit('detach')),
    sendCommand: async (method: string) => {
      if (method === 'Page.stopScreencast') casting = false;
      if (method === 'Page.startScreencast') casting = true;
      if (method === 'Page.startScreencast' && draws) queueMicrotask(change);
    },
  });
  const change = () => void (casting && devtools.emit('message', {}, 'Page.screencastFrame', { data: `${url} ${++shown}`, sessionId: shown }));
  return { page: { url, isDestroyed: () => false, isCrashed: () => state.crashed, debugger: devtools } as unknown as StreamedPage & { url: string }, change, devtools, state, casting: () => casting };
}

const setup = (first: { page: StreamedPage } | BrowserToolResult) => {
  const now = { found: first, owner: 's1', on: true };
  const debuggers = new PageDebuggers();
  const watches = new PageWatches({ enabled: () => now.on, find: async (sessionId) => (sessionId === now.owner ? now.found : { text: '' }), debuggers, addressOf: (page) => (page as unknown as { url: string }).url });
  /** The answer once enough time passed for it. */
  const next = async (after: number, ms = 200) => {
    const answer = watches.next('s1', after);
    await vi.advanceTimersByTimeAsync(ms);
    return answer;
  };
  return { now, debuggers, watches, next };
};

describe('PageWatches', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('numbers the pictures, gives two who watch the same ones, and says nothing new after a while', async () => {
    const a = fakePage('https://a/');
    const { watches, next } = setup(a);
    const one = await next(0);
    expect(one).toMatchObject({ frame: 1, image: { data: 'https://a/ 1' }, url: 'https://a/' });

    const both = Promise.all([watches.next('s1', 1), watches.next('s1', 1)]);
    await vi.advanceTimersByTimeAsync(200);
    a.change();
    expect((await both).map((r) => [r.frame, r.image?.data])).toEqual([[2, 'https://a/ 2'], [2, 'https://a/ 2']]);
    // A third one that comes late gets the last one at once.
    expect(await next(0, 0)).toMatchObject({ frame: 2 });
    // The page stands still.
    expect(await next(2, 10_200)).toMatchObject({ frame: 2, image: { data: 'https://a/ 2' } });
  });

  it('follows the agent to another tab, and says when it has none', async () => {
    const a = fakePage('https://a/');
    const b = fakePage('https://b/');
    const { now, next } = setup(a);
    await next(0);
    now.found = b;
    expect(await next(1, 2_200)).toMatchObject({ frame: 2, url: 'https://b/' });
    expect(a.devtools.isAttached()).toBe(false);
    now.found = { text: '' };
    const none = await next(2, 2_200);
    expect(none).toEqual({ text: '', frame: 3 });
    expect(b.devtools.isAttached()).toBe(false);
  });

  it('starts again after something cut the connection off, and says why there is no picture', async () => {
    const a = fakePage('https://a/');
    const { next } = setup(a);
    await next(0);
    a.devtools.detach();
    expect(await next(1, 2_200)).toMatchObject({ frame: 2, image: { data: 'https://a/ 2' } });

    const still = setup(fakePage('https://still/', false));
    expect(await still.next(0, 8_200)).toMatchObject({ error: true, text: NOT_DRAWN });
    const inspected = fakePage('https://inspected/');
    inspected.devtools.attach();
    expect(await setup(inspected).next(0)).toMatchObject({ error: true, text: expect.stringContaining('developer tools') });
  });

  it('says when the page crashed, and goes on once it is loaded again', async () => {
    const a = fakePage('https://a/');
    const { next } = setup(a);
    await next(0);
    a.state.crashed = true;
    expect(await next(1, 2_200)).toMatchObject({ frame: 2, error: true, text: CRASHED });
    a.state.crashed = false;
    expect(await next(2, 2_200)).toMatchObject({ frame: 3, image: { data: 'https://a/ 2' } });
  });

  it('gives no picture any more from the moment the browser is turned off', async () => {
    const a = fakePage('https://a/');
    const { now, next } = setup(a);
    await next(0);
    a.change();
    now.on = false;
    expect(await next(1)).toEqual({ text: OFF, error: true, frame: 2 });
  });

  it('stops when nobody asks any more, and a new watcher right after that keeps its pictures', async () => {
    const a = fakePage('https://a/');
    const { debuggers, next } = setup(a);
    // The agent listens to its requests: the connection stays when the watching ends.
    debuggers.take(a.page);
    await next(0);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(a.casting()).toBe(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(a.casting()).toBe(false);
    expect(a.devtools.isAttached()).toBe(true);

    const again = await next(0, 100);
    expect(again.frame).toBe(2);
    // Past the old watching's next look.
    expect(a.casting()).toBe(true);
    const later = next(2, 2_500);
    await vi.advanceTimersByTimeAsync(0);
    a.change();
    expect(await later).toMatchObject({ frame: 3 });
    expect(a.casting()).toBe(true);
  });

  it('keeps the picture after /clear, when the same page is watched under the new id and the old watching ends', async () => {
    const a = fakePage('https://a/');
    const { now, watches, next } = setup(a);
    await next(0);
    now.owner = 's2';
    const moved = watches.next('s2', 0);
    await vi.advanceTimersByTimeAsync(200);
    expect(await moved).toMatchObject({ image: { data: 'https://a/ 2' } });
    // Past the old watching's next look, which finds no page under its id any more.
    const later = watches.next('s2', 2);
    await vi.advanceTimersByTimeAsync(2_500);
    expect(watches.stream('s1')).toBeNull();
    expect(a.casting()).toBe(true);
    a.change();
    expect(await later).toMatchObject({ image: { data: 'https://a/ 3' } });
  });
});
