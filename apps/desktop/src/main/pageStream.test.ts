import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { PageDebuggers } from './pageDebugger.ts';
import { PageStream, type StreamedPage } from './pageStream.ts';

function fakePage() {
  const sent: string[] = [];
  let attached = false;
  const state = { refuses: '', cast: {} as object };
  const events = new EventEmitter();
  const devtools = Object.assign(events, {
    isAttached: () => attached,
    attach: () => void (attached = true),
    detach: () => ((attached = false), void events.emit('detach')),
    sendCommand: async (method: string, params?: { sessionId?: number }) => {
      sent.push(params?.sessionId ? `ack ${params.sessionId}` : method);
      if (method === 'Page.startScreencast') state.cast = params!;
      if (method === state.refuses) throw new Error('Not attached to an active page');
    },
  });
  const page = { isDestroyed: () => false, debugger: devtools } as unknown as StreamedPage;
  return { page, sent, devtools, state, picture: (n: number) => events.emit('message', {}, 'Page.screencastFrame', { data: `p${n}`, sessionId: n, metadata: { deviceWidth: 800, deviceHeight: 600 } }) };
}

describe('PageDebuggers', () => {
  it('shares one connection, and closes it when the last use ends, also with two of a kind', () => {
    const { page, devtools } = fakePage();
    const debuggers = new PageDebuggers();
    const first = debuggers.take(page)!;
    const second = debuggers.take(page)!;
    first();
    first();
    expect(devtools.isAttached()).toBe(true);
    second();
    expect(devtools.isAttached()).toBe(false);
  });

  it('leaves someone else’s alone, and takes it again after it was cut off', () => {
    const { page, devtools } = fakePage();
    const debuggers = new PageDebuggers();
    devtools.attach();
    expect(debuggers.take(page)).toBeNull();
    devtools.detach();
    const before = debuggers.take(page)!;
    devtools.detach();
    const after = debuggers.take(page)!;
    // The one that was cut off has nothing to close any more.
    before();
    expect(devtools.isAttached()).toBe(true);
    after();
    expect(devtools.isAttached()).toBe(false);
  });
});

describe('PageStream', () => {
  it('asks for the next picture once the last was taken, and for the page as it is now when some were skipped', () => {
    const { page, sent, state, picture } = fakePage();
    const seen: string[] = [];
    const stream = PageStream.start(page, new PageDebuggers(), (jpeg) => seen.push(jpeg))!;
    expect(sent.splice(0)).toEqual(['Page.startScreencast']);
    // Small enough for a line (`REMOTE_PAGE_BYTES`).
    expect(state.cast).toMatchObject({ format: 'jpeg', maxWidth: 1280, maxHeight: 1280 });
    picture(1);
    expect(sent).toEqual([]);
    stream.more();
    stream.more();
    expect(sent.splice(0)).toEqual(['ack 1']);
    for (const n of [2, 3, 4]) picture(n);
    stream.more();
    expect(sent.splice(0)).toEqual(['ack 2', 'ack 3', 'ack 4', 'Page.stopScreencast', 'Page.startScreencast']);
    // Two are enough to have dropped a change.
    for (const n of [5, 6]) picture(n);
    stream.more();
    expect(sent).toEqual(['ack 5', 'ack 6', 'Page.stopScreencast', 'Page.startScreencast']);
    expect(seen).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6']);
  });

  it('ends when Chromium refuses to start it, as while the page moves to another site, and not at another refusal', async () => {
    const { page, sent, state, picture } = fakePage();
    const stream = PageStream.start(page, new PageDebuggers(), () => {})!;
    void stream.drag.press({ x: 1, y: 1 });
    state.refuses = 'Page.screencastFrameAck';
    picture(1);
    stream.more();
    await Promise.resolve();
    expect(stream.live).toBe(true);
    state.refuses = 'Page.startScreencast';
    for (const n of [2, 3]) picture(n);
    stream.more();
    await new Promise((resolve) => setImmediate(resolve));
    expect(stream.live).toBe(false);
    // Whoever sits there can drag in the page again.
    sent.length = 0;
    stream.stop();
    expect(sent[0]).toBe('Input.setInterceptDrags');
  });

  it('gives the page back as it was, and knows when it was cut off', () => {
    const { page, sent, devtools, picture } = fakePage();
    const seen: string[] = [];
    const debuggers = new PageDebuggers();
    const stream = PageStream.start(page, debuggers, (jpeg) => seen.push(jpeg))!;
    sent.length = 0;
    stream.stop();
    expect(sent.splice(0)).toEqual(['Page.stopScreencast']);
    expect(devtools.isAttached()).toBe(false);
    picture(1);
    expect(seen).toEqual([]);

    const again = PageStream.start(page, debuggers, () => {})!;
    devtools.detach();
    expect(again.live).toBe(false);
    sent.length = 0;
    again.stop();
    expect(sent).toEqual([]);
  });
});
