import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInputQueue, MAX_WAITING_KEYS, TYPE_CHUNK } from './inputQueue.ts';

describe('createInputQueue', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** An io that records each request and lets the test finish them one by one. */
  const make = () => {
    const sent: string[] = [];
    const resolvers: Array<() => void> = [];
    const record = (what: string) => {
      sent.push(what);
      return new Promise<void>((resolve) => resolvers.push(resolve));
    };
    const io = {
      text: (text: string) => record(`text:${text}`),
      key: (key: string) => record(`key:${key}`),
      tap: (at: { x: number; y: number }) => record(`tap:${at.x},${at.y}`),
      swipe: (from: { x: number; y: number }, to: { x: number; y: number }, ms: number) => record(`swipe:${from.y}>${to.y}@${ms}`),
      press: (button: string) => record(`press:${button}`),
      touch: (at: { x: number; y: number }, phase: string) => record(`touch:${phase}:${at.x},${at.y}`),
    };
    const finish = async () => {
      resolvers.shift()?.();
      await vi.advanceTimersByTimeAsync(0);
    };
    return { sent, io: io as never, finish };
  };

  it('sends typed text as one piece after a quiet moment', () => {
    const { sent, io } = make();
    const queue = createInputQueue(io);
    queue.text('h');
    vi.advanceTimersByTime(50);
    queue.text('i');
    vi.advanceTimersByTime(119);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(sent).toEqual(['text:hi']);
  });

  it('does not wait longer than 500ms while typing goes on', () => {
    const { sent, io } = make();
    const queue = createInputQueue(io);
    for (let i = 0; i < 10; i++) {
      queue.text('x');
      vi.advanceTimersByTime(100);
    }
    expect(sent).toEqual(['text:xxxxx']);
  });

  it('sends waiting text before a tap, a swipe or a button made after it', async () => {
    const { sent, io, finish } = make();
    const queue = createInputQueue(io);
    queue.text('ab');
    queue.tap({ x: 0.5, y: 0.5 });
    queue.swipe({ x: 0.5, y: 0.8 }, { x: 0.5, y: 0.2 }, 300);
    queue.press('home');
    expect(sent).toEqual(['text:ab']);
    await finish();
    expect(sent).toEqual(['text:ab', 'tap:0.5,0.5']);
    await finish();
    await finish();
    await finish();
    expect(sent).toEqual(['text:ab', 'tap:0.5,0.5', 'swipe:0.8>0.2@300', 'press:home']);
  });

  it('keeps text typed after a tap behind it', async () => {
    const { sent, io, finish } = make();
    const queue = createInputQueue(io);
    queue.tap({ x: 0.1, y: 0.2 });
    queue.text('go');
    vi.advanceTimersByTime(1000);
    expect(sent).toEqual(['tap:0.1,0.2']);
    await finish();
    expect(sent).toEqual(['tap:0.1,0.2', 'text:go']);
  });

  it('sends a key after the text before it, and one request at a time', async () => {
    const { sent, io, finish } = make();
    const queue = createInputQueue(io);
    queue.text('ab');
    queue.key('backspace');
    expect(sent).toEqual(['text:ab']);
    await finish();
    expect(sent).toEqual(['text:ab', 'key:backspace']);
    queue.text('c');
    await finish();
    await vi.advanceTimersByTimeAsync(130);
    expect(sent).toEqual(['text:ab', 'key:backspace', 'text:c']);
  });

  it('caps identical keys that wait, so a held key does not pile up', async () => {
    const { sent, io, finish } = make();
    const queue = createInputQueue(io);
    for (let i = 0; i < 50; i++) queue.key('backspace');
    // One runs, and at most MAX_WAITING_KEYS wait behind... counting the ones still queued.
    for (let i = 0; i < 60; i++) await finish();
    expect(sent.length).toBeLessThanOrEqual(1 + MAX_WAITING_KEYS);
    queue.key('left');
    await finish();
    expect(sent.at(-1)).toBe('key:left');
  });

  it('flushes at once, and does nothing when nothing waits', () => {
    const { sent, io } = make();
    const queue = createInputQueue(io);
    queue.flush();
    expect(sent).toEqual([]);
    queue.text('go\n');
    queue.flush();
    expect(sent).toEqual(['text:go\n']);
  });

  it('splits what is more than a request may carry', async () => {
    const { sent, io, finish } = make();
    const queue = createInputQueue(io);
    queue.text('a'.repeat(TYPE_CHUNK + 10));
    queue.flush();
    expect(sent.map((s) => s.length)).toEqual([5 + TYPE_CHUNK]);
    await finish();
    expect(sent.map((s) => s.length)).toEqual([5 + TYPE_CHUNK, 5 + 10]);
  });

  it('drops a failed request, tells about it and goes on', async () => {
    const sent: string[] = [];
    const errors: unknown[] = [];
    const queue = createInputQueue(
      { text: (t) => (sent.push(t), Promise.reject(new Error('no helper'))), key: () => Promise.resolve(), tap: () => Promise.resolve(), swipe: () => Promise.resolve(), press: () => Promise.resolve(), touch: () => Promise.resolve() },
      (error) => errors.push(error),
    );
    queue.text('a');
    vi.advanceTimersByTime(120);
    await vi.advanceTimersByTimeAsync(0);
    expect(errors).toHaveLength(1);
    queue.text('b');
    vi.advanceTimersByTime(120);
    expect(sent).toEqual(['a', 'b']);
  });

  it('on dispose sends what still waits, in order, and takes nothing more', async () => {
    const { sent, io, finish } = make();
    const queue = createInputQueue(io);
    queue.text('last words');
    queue.dispose();
    expect(sent).toEqual(['text:last words']);
    queue.text('late');
    queue.tap({ x: 0, y: 0 });
    await finish();
    vi.advanceTimersByTime(2000);
    expect(sent).toEqual(['text:last words']);
  });

  it('on dispose still sends a key queued behind a running request', async () => {
    const { sent, io, finish } = make();
    const queue = createInputQueue(io);
    queue.tap({ x: 0.5, y: 0.5 });
    queue.key('enter');
    queue.dispose();
    await finish();
    expect(sent).toEqual(['tap:0.5,0.5', 'key:enter']);
  });

  it('keeps a live touch behind text still on its way', async () => {
    const { sent, io, finish } = make();
    const queue = createInputQueue(io);
    queue.text('hi');
    queue.touch({ x: 0.5, y: 0.5 }, 'began');
    queue.touch({ x: 0.5, y: 0.6 }, 'ended');
    expect(sent).toEqual(['text:hi']);
    await finish();
    await finish();
    expect(sent).toEqual(['text:hi', 'touch:began:0.5,0.5', 'touch:ended:0.5,0.6']);
  });

  it('replaces a waiting move with the next one, but keeps the other phases', async () => {
    const { sent, io, finish } = make();
    const queue = createInputQueue(io);
    queue.touch({ x: 0.1, y: 0.1 }, 'began');
    queue.touch({ x: 0.1, y: 0.2 }, 'moved');
    queue.touch({ x: 0.1, y: 0.3 }, 'moved');
    queue.touch({ x: 0.1, y: 0.4 }, 'moved');
    queue.touch({ x: 0.1, y: 0.5 }, 'ended');
    queue.touch({ x: 0.2, y: 0.2 }, 'began');
    for (let i = 0; i < 5; i++) await finish();
    expect(sent).toEqual(['touch:began:0.1,0.1', 'touch:moved:0.1,0.4', 'touch:ended:0.1,0.5', 'touch:began:0.2,0.2']);
  });
});
