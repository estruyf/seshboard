import { createServer, type Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RemoteCanvasViews } from './remoteCanvasViews.ts';

/** The canvas's own server, on the "other computer". */
let server: Server;
let port = 0;
let asked: string[] = [];
let path = '/week?day=2#top';
let views: RemoteCanvasViews;

const window = () => {
  const cleanups: (() => void)[] = [];
  return { onDispose: (cleanup: () => void) => void cleanups.push(cleanup), go: () => cleanups.forEach((c) => c()) };
};
const gone = (url: string) => fetch(url).then(() => false, () => true);

beforeEach(async () => {
  asked = [];
  path = '/week?day=2#top';
  server = createServer((request, response) => response.end(`week ${request.url}`));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
  views = new RemoteCanvasViews({
    ask: (async (computerId: string, method: string, params: { canvas?: string; handle?: string }) => {
      asked.push(`${computerId} ${method} ${params.canvas ?? params.handle}`);
      return method === 'canvases.open' ? { handle: `h-${params.canvas}`, canvas: { name: 'Week' }, origin: `http://127.0.0.1:${port}`, path, title: 'Week 52' } : {};
    }) as never,
    stream: async () => connect(port, '127.0.0.1'),
    log: () => {},
    nameOf: (id) => id,
  });
});
afterEach(() => {
  views.stop();
  server.close();
  server.closeAllConnections();
});

describe('RemoteCanvasViews', () => {
  it('serves the page through a port here, and ends it when it closes', async () => {
    const view = await views.open('mystic', 's', 'week', window());
    expect(view.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/week\?day=2#top$/);
    expect(view.partition).toMatch(/^persist:remote-canvas-[0-9a-f]{32}$/);
    expect(await (await fetch(view.url)).text()).toBe('week /week?day=2');
    views.close(view.id);
    expect(await gone(view.url)).toBe(true);
    expect(asked).toEqual(['mystic canvases.open week', 'mystic canvases.close h-week']);
  });

  it('gives a canvas the port it had, after its computer was away', async () => {
    const first = await views.open('mystic', 's', 'week', window());
    views.end('mystic');
    expect(await gone(first.url)).toBe(true);
    const again = await views.open('mystic', 's', 'week', window());
    expect(again.url).toBe(first.url);
    expect(again.partition).toBe(first.partition);
    expect(await (await fetch(again.url)).text()).toBe('week /week?day=2');
  });

  it('keeps each canvas and each computer in a partition of its own', async () => {
    const parts = await Promise.all([views.open('mystic', 's', 'week', window()), views.open('mystic', 's', 'plan', window()), views.open('studio', 's', 'week', window())]);
    expect(new Set(parts.map((p) => p.partition)).size).toBe(3);
    expect(new Set(parts.map((p) => new URL(p.url).port)).size).toBe(3);
  });

  it('never lets the other computer name another address', async () => {
    for (path of ['//evil.example/x', '/\\evil.example', 'https://evil.example/', '@evil.example/']) {
      const view = await views.open('mystic', 's', 'week', window());
      expect(new URL(view.url).hostname, path).toBe('127.0.0.1');
      views.close(view.id);
    }
  });

  it('closes what a window had open when the window goes, and says when too many are', async () => {
    const mine = window();
    const view = await views.open('mystic', 's', 'week', mine);
    for (let i = 0; i < 15; i++) await views.open('mystic', 's', `c${i}`, window());
    await expect(views.open('mystic', 's', 'more', window())).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    mine.go();
    expect(await gone(view.url)).toBe(true);
    await views.open('mystic', 's', 'more', window());
  });
});
