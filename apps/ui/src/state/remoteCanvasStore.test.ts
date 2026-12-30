import { beforeEach, describe, expect, it, vi } from 'vitest';
import { closeRemoteCanvas, endRemoteCanvases, keepRemoteCanvases, openRemoteCanvas, useRemoteCanvasStore, viewsToClose } from './remoteCanvasStore.ts';

const ask = { computerId: 'mystic', sessionId: 's', canvas: 'k', name: 'Weekly', computer: 'Mystic' };
const view = (key = 'a') => useRemoteCanvasStore.getState().views.get(key) ?? null;

function client() {
  let n = 0;
  const calls: string[] = [];
  const next: { fail: (Error & { code?: string }) | null; wait: Promise<void> | null } = { fail: null, wait: null };
  const call = vi.fn(async (method: string, params: { id?: string }) => {
    calls.push(params.id ? `${method} ${params.id}` : method);
    if (method === 'computers.closeCanvas') return {};
    const id = `v${++n}`;
    await next.wait;
    if (next.fail) throw next.fail;
    return { id, url: 'http://127.0.0.1:4100/', partition: 'persist:remote-canvas-1', title: null, canvas: {} };
  });
  return { client: { call } as never, calls, next };
}

describe('remoteCanvasStore', () => {
  beforeEach(() => useRemoteCanvasStore.setState({ views: new Map(), lists: new Map(), away: new Map() }));

  it('opens a canvas and closes its port when its tab goes', async () => {
    const c = client();
    await openRemoteCanvas(c.client, 'a', ask);
    expect(view()).toMatchObject({ id: 'v1', url: 'http://127.0.0.1:4100/', opening: false, problem: null });
    keepRemoteCanvases(c.client, new Set(['a']));
    expect(view()).not.toBeNull();
    keepRemoteCanvases(c.client, new Set());
    expect(view()).toBeNull();
    expect(c.calls).toEqual(['computers.openCanvas', 'computers.closeCanvas v1']);
  });

  it('closes a port that comes after its tab closed', async () => {
    const c = client();
    let go = () => {};
    c.next.wait = new Promise((resolve) => (go = resolve));
    const opening = openRemoteCanvas(c.client, 'a', ask);
    await Promise.resolve();
    await Promise.resolve();
    closeRemoteCanvas(c.client, 'a');
    go();
    await opening;
    expect(view()).toBeNull();
    expect(c.calls).toEqual(['computers.openCanvas', 'computers.closeCanvas v1']);
  });

  it('says why a canvas does not open', async () => {
    const c = client();
    c.next.fail = Object.assign(new Error('no'), { code: 'UNTRUSTED' });
    await openRemoteCanvas(c.client, 'a', ask);
    expect(view()?.problem?.title).toBe('Trust Weekly on Mystic first');
    expect(view()?.url).toBeNull();
  });

  it('keeps the page while its computer is away, to open again after', async () => {
    const c = client();
    await openRemoteCanvas(c.client, 'a', ask);
    await openRemoteCanvas(c.client, 'b', { ...ask, computerId: 'other' });
    endRemoteCanvases((id) => id === 'mystic');
    expect(view()).toMatchObject({ id: null, stale: true, url: 'http://127.0.0.1:4100/' });
    expect(view('b')?.stale).toBe(false);
    await openRemoteCanvas(c.client, 'a', ask);
    expect(view()).toMatchObject({ id: 'v3', stale: false });
    // Nothing to close: that port went with the computer.
    expect(c.calls.filter((call) => call.startsWith('computers.closeCanvas'))).toEqual([]);
  });

  it('makes room by closing what was used longest ago and is not on show', () => {
    const views = [{ key: 'a', usedAt: 1, shown: true }, { key: 'b', usedAt: 2, shown: false }, { key: 'c', usedAt: 3, shown: false }];
    expect(viewsToClose(views, 2)).toEqual(['b']);
    expect(viewsToClose(views, 3)).toEqual([]);
  });
});
