import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserToolResult } from '@seshboard/protocol/bridge';
import { PageDebuggers } from './pageDebugger.ts';
import type { StreamedPage } from './pageStream.ts';
import { CRASHED, NOT_DRAWN, OFF, PageWatches } from './pageWatches.ts';

/** A page that gives a picture when a stream starts, as Chromium does, and at each `change` while one runs and fewer than three wait. */
function fakePage(url: string, draws = true) {
  let attached = false;
  let casting = false;
  let shown = 0;
  let waiting = 0;
  const state = { crashed: false, starts: 0, refuses: false };
  const devtools = Object.assign(new EventEmitter(), {
    isAttached: () => attached,
    attach: () => void (attached = true),
    detach: () => ((attached = casting = false), void devtools.emit('detach')),
    sendCommand: async (method: string) => {
      if (method === 'Page.startScreencast' && state.refuses) throw new Error('Not attached to an active page');
      if (method === 'Page.stopScreencast') casting = false;
      if (method === 'Page.screencastFrameAck') waiting--;
      if (method === 'Page.startScreencast') ((casting = true), (waiting = 0), state.starts++);
      if (method === 'Page.startScreencast' && draws) queueMicrotask(change);
    },
  });
  const change = () => void (casting && waiting < 3 && ++waiting && devtools.emit('message', {}, 'Page.screencastFrame', { data: `${url} ${++shown}`, sessionId: shown, metadata: { deviceWidth: 800, deviceHeight: 600 } }));
  return { page: { url, isDestroyed: () => false, isCrashed: () => state.crashed, debugger: devtools } as unknown as StreamedPage & { url: string }, change, devtools, state, casting: () => casting };
}

const setup = (first: { page: StreamedPage } | BrowserToolResult) => {
  const now = { found: first, owner: 's1', on: true, finds: 0, wait: null as Promise<void> | null, fails: false };
  const debuggers = new PageDebuggers();
  const watches = new PageWatches({ enabled: () => now.on, find: async (sessionId) => {
    now.finds++;
    await now.wait;
    if (now.fails) throw new Error('its window went');
    return sessionId === now.owner ? now.found : { text: '' };
  }, debuggers, addressOf: (page) => (page as unknown as { url: string }).url });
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

  it('gives no picture of another address before a look says that the tab is still the agent’s', async () => {
    const a = fakePage('https://a/');
    const { now, next } = setup(a);
    await next(0);
    // The agent went on: the look comes at once, and its picture with it.
    a.page.url = 'https://a/next';
    a.change();
    expect(await next(1, 100)).toMatchObject({ frame: 2, url: 'https://a/next', image: { data: 'https://a/ 3' } });
    // An address typed in the tab made it the person's own.
    now.found = { text: '' };
    a.page.url = 'https://bank/';
    a.change();
    const after = await next(2, 100);
    expect(after).toEqual({ text: '', frame: 3 });
    expect(a.casting()).toBe(false);
  });

  it('counts a look only for the address the page was on when it began', async () => {
    const a = fakePage('https://a/');
    const { now, next, watches } = setup(a);
    await next(0);
    const done: Array<() => void> = [];
    const look = () => new Promise<void>((resolve) => done.push(resolve));
    now.wait = look();
    await vi.advanceTimersByTimeAsync(2_000);
    a.page.url = 'https://bank/';
    a.change();
    now.wait = look();
    const answer = watches.next('s1', 1);
    done[0]!();
    await vi.advanceTimersByTimeAsync(50);
    now.found = { text: '' };
    done[1]!();
    await vi.advanceTimersByTimeAsync(50);
    expect(await answer).toEqual({ text: '', frame: 2 });
  });

  it('forgets a picture of elsewhere once the page is back, so it never comes after a newer one', async () => {
    const a = fakePage('https://a/');
    const { now, next } = setup(a);
    await next(0);
    let look = () => {};
    now.wait = new Promise<void>((resolve) => (look = resolve));
    await vi.advanceTimersByTimeAsync(2_000);
    a.page.url = 'https://a/there';
    a.change();
    a.page.url = 'https://a/';
    a.change();
    expect(await next(1, 50)).toMatchObject({ frame: 2, image: { data: 'https://a/ 3' } });
    now.wait = null;
    look();
    await vi.advanceTimersByTimeAsync(50);
    expect(await next(1, 0)).toMatchObject({ frame: 2, image: { data: 'https://a/ 3' } });
  });

  it('says that the page is the agent’s only where a look found it, and looks at once when it went on', async () => {
    const a = fakePage('https://a/');
    const { now, next, watches } = setup(a);
    const agents = async (ms: number) => {
      const answer = watches.agents('s1');
      await vi.advanceTimersByTimeAsync(ms);
      return answer;
    };
    expect(await agents(0)).toBe(false);
    await next(0);
    const { finds } = now;
    expect(await agents(0)).toBe(true);
    expect(now.finds).toBe(finds);
    a.page.url = 'https://a/next';
    expect(await agents(30)).toBe(true);
    // Typed in the tab by the person there.
    now.found = { text: '' };
    a.page.url = 'https://a/mine';
    expect(await agents(30)).toBe(false);
    // And when no answer comes.
    now.found = a;
    await next(2, 2_200);
    now.wait = new Promise(() => {});
    a.page.url = 'https://a/other';
    expect(await agents(1_100)).toBe(false);
  });

  it('starts again after something cut the connection off, and says why there is no picture', async () => {
    const a = fakePage('https://a/');
    const { next } = setup(a);
    // Shown for longer than a page may take to draw: the wait for a picture starts at the cut.
    await next(0, 6_000);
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

  it('keeps the pictures coming of a page that changes all the time, for as long as someone asks', async () => {
    const a = fakePage('https://a/');
    const { watches, next } = setup(a);
    let { frame } = await next(0);
    const moving = setInterval(a.change, 10);
    let pictures = 0;
    let stop = false;
    const reader = (async () => {
      while (!stop) {
        const answer = await watches.next('s1', frame!);
        if (answer.frame !== frame) pictures++;
        frame = answer.frame;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    })();
    await vi.advanceTimersByTimeAsync(12_000);
    clearInterval(moving);
    expect(pictures).toBeGreaterThan(80);
    stop = true;
    await vi.advanceTimersByTimeAsync(10_200);
    await reader;
  });

  it('keeps one stream for a reader that comes back every few seconds', async () => {
    const a = fakePage('https://a/');
    const { next } = setup(a);
    for (let i = 0; i < 4; i++) await next(0, 4_000);
    expect(a.state.starts).toBe(1);
  });

  it('says once why it can’t look, stops meanwhile, and goes on after', async () => {
    const a = fakePage('https://a/');
    const { now, next } = setup(a);
    await next(0);
    now.fails = true;
    const why = { frame: 2, error: true, text: 'The page can’t be watched: its window went' };
    expect(await next(1, 2_200)).toMatchObject(why);
    expect(a.casting()).toBe(false);
    expect(await next(2, 10_200)).toMatchObject(why);
    now.fails = false;
    expect(await next(2, 2_200)).toMatchObject({ frame: 3, image: { data: 'https://a/ 2' } });
  });

  it('says that nothing is drawn when the page goes on refusing to start, also after a picture', async () => {
    for (const drawn of [false, true]) {
      const a = fakePage('https://a/');
      const { next } = setup(a);
      if (drawn) await next(0);
      a.state.refuses = true;
      a.devtools.detach();
      const frame = Number(drawn);
      expect(await next(frame, 9_900)).toMatchObject({ frame: frame + 1, text: NOT_DRAWN });
      a.state.refuses = false;
      expect(await next(frame + 1, 2_200)).toMatchObject({ frame: frame + 2, image: {} });
    }
  });

  it('says that the agent has no page also when that is the first thing, and that another tab doesn’t draw', async () => {
    const { now, next } = setup({ text: '' });
    expect(await next(0)).toEqual({ text: '', frame: 1 });
    now.found = fakePage('https://a/');
    expect(await next(1, 2_200)).toMatchObject({ frame: 2, url: 'https://a/' });
    now.found = fakePage('https://still/', false);
    expect(await next(2, 9_000)).toMatchObject({ frame: 3, text: NOT_DRAWN });
  });

  it('looks no more and starts nothing once nobody asks, also when the look was still going on', async () => {
    const a = fakePage('https://a/');
    const { now, next } = setup(a);
    let found = () => {};
    now.wait = new Promise<void>((resolve) => (found = resolve));
    // A reader from before, that heard of seven: nothing new for it.
    expect(await next(7, 10_200)).toEqual({ text: '', frame: 7 });
    await vi.advanceTimersByTimeAsync(10_000);
    found();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(now.finds).toBe(1);
    expect(a.devtools.isAttached()).toBe(false);
  });

  it('gives no picture any more from the moment the browser is turned off', async () => {
    const a = fakePage('https://a/');
    const { now, next } = setup(a);
    await next(0);
    a.change();
    now.on = false;
    expect(await next(1)).toEqual({ text: OFF, error: true, frame: 2 });
    expect(a.casting()).toBe(false);
    // On again before the next look: the page shows again, though it stands still.
    now.on = true;
    expect(await next(2, 2_200)).toMatchObject({ frame: 3, image: { data: 'https://a/ 3' } });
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
