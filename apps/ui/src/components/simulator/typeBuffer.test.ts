import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTypeBuffer, TYPE_CHUNK, typedText } from './typeBuffer.ts';

const key = (key: string, rest: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean; isComposing: boolean }> = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, ...rest });

describe('typedText', () => {
  it('types a character, a space and a line break for Enter', () => {
    expect(typedText(key('a'))).toBe('a');
    expect(typedText(key('A'))).toBe('A');
    expect(typedText(key(' '))).toBe(' ');
    expect(typedText(key('é'))).toBe('é');
    expect(typedText(key('😀'))).toBe('😀');
    expect(typedText(key('Enter'))).toBe('\n');
  });

  it('types nothing for named keys, shortcuts or a composition in progress', () => {
    for (const name of ['Tab', 'Escape', 'ArrowUp', 'Backspace', 'Shift', 'Dead', 'F2']) expect(typedText(key(name))).toBeNull();
    expect(typedText(key('c', { metaKey: true }))).toBeNull();
    expect(typedText(key('c', { ctrlKey: true }))).toBeNull();
    expect(typedText(key('a', { isComposing: true }))).toBeNull();
  });

  it('types what AltGr and Option make', () => {
    expect(typedText(key('@', { ctrlKey: true, altKey: true }))).toBe('@');
    expect(typedText(key('π', { altKey: true }))).toBe('π');
  });
});

describe('createTypeBuffer', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const sender = () => {
    const sent: string[] = [];
    const resolvers: Array<() => void> = [];
    const send = vi.fn((text: string) => {
      sent.push(text);
      return new Promise<void>((resolve) => resolvers.push(resolve));
    });
    return { sent, send, finish: () => resolvers.shift()?.() };
  };

  it('sends what was typed as one piece after a quiet moment', async () => {
    const { sent, send, finish } = sender();
    const buffer = createTypeBuffer(send);
    buffer.push('h');
    vi.advanceTimersByTime(50);
    buffer.push('i');
    vi.advanceTimersByTime(119);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(sent).toEqual(['hi']);
    finish();
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent).toEqual(['hi']);
  });

  it('does not wait longer than 500ms while typing goes on', () => {
    const { sent, send } = sender();
    const buffer = createTypeBuffer(send);
    for (let i = 0; i < 10; i++) {
      buffer.push('x');
      vi.advanceTimersByTime(100);
    }
    expect(sent).toEqual(['xxxxx']);
  });

  it('holds text typed during a send and sends it as soon as that one is done', async () => {
    const { sent, send, finish } = sender();
    const buffer = createTypeBuffer(send);
    buffer.push('one');
    vi.advanceTimersByTime(120);
    buffer.push(' two');
    vi.advanceTimersByTime(1000);
    expect(sent).toEqual(['one']);
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual(['one', ' two']);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('flushes at once, and does nothing when nothing waits', () => {
    const { sent, send } = sender();
    const buffer = createTypeBuffer(send);
    buffer.flush();
    expect(sent).toEqual([]);
    buffer.push('go\n');
    buffer.flush();
    expect(sent).toEqual(['go\n']);
  });

  it('splits what is more than a request may carry', async () => {
    const { sent, send, finish } = sender();
    const buffer = createTypeBuffer(send);
    buffer.push('a'.repeat(TYPE_CHUNK + 10));
    buffer.flush();
    expect(sent.map((s) => s.length)).toEqual([TYPE_CHUNK]);
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent.map((s) => s.length)).toEqual([TYPE_CHUNK, 10]);
  });

  it('drops the text of a failed send, tells about it and goes on', async () => {
    const sent: string[] = [];
    const errors: unknown[] = [];
    const buffer = createTypeBuffer(
      (text) => {
        sent.push(text);
        return Promise.reject(new Error('no helper'));
      },
      (error) => errors.push(error),
    );
    buffer.push('a');
    vi.advanceTimersByTime(120);
    await vi.advanceTimersByTimeAsync(0);
    expect(errors).toHaveLength(1);
    buffer.push('b');
    vi.advanceTimersByTime(120);
    expect(sent).toEqual(['a', 'b']);
  });

  it('stops when disposed', () => {
    const { sent, send } = sender();
    const buffer = createTypeBuffer(send);
    buffer.push('a');
    buffer.dispose();
    buffer.push('b');
    vi.advanceTimersByTime(2000);
    buffer.flush();
    expect(sent).toEqual([]);
  });
});
