import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ToolOutput } from '@seshboard/protocol';
import { appendTail, shownTail, ToolOutputs } from './toolOutputs.ts';

describe('appendTail', () => {
  it('adds the chunk, without terminal colours, and keeps what a progress bar last drew', () => {
    expect(appendTail('a\n', '\u001b[32mok\u001b[0m\n')).toBe('a\nok\n');
    expect(appendTail('', '10%\r50%\r100%\ndone')).toBe('100%\ndone');
    // A carriage return at the end waits for what comes after it.
    expect(appendTail(appendTail('', 'step 1\r'), 'step 2\n')).toBe('step 2\n');
    expect(appendTail('', 'x\r\ny\r\n')).toBe('x\ny\n');
  });

  it('waits for the end of an escape a chunk cut off, and leaves out control characters', () => {
    const first = appendTail('', 'ok \u001b[3');
    expect(shownTail(first)).toBe('ok ');
    expect(appendTail(first, '1mred\u001b[0m\n')).toBe('ok red\n');
    // A link's escape (OSC 8) cut in its terminator.
    expect(appendTail(appendTail('', 'see \u001b]8;;https://x.test\u001b'), '\\here')).toBe('see here');
    expect(appendTail('', 'a\u0007b\u0000c\u0008\td\u007f\u001be\n')).toBe('abc\tde\n');
    // An escape that never ends is text gone, not a wait that grows.
    expect(appendTail('', `\u001b]${'x'.repeat(300)}`)).toBe('');
  });

  it('keeps only the last characters, from the start of a line', () => {
    const lines = Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n');
    const tail = appendTail('', lines, 50);
    expect(tail.length).toBeLessThanOrEqual(50);
    expect(tail.startsWith('line ')).toBe(true);
    expect(tail.endsWith('line 99')).toBe(true);
    // One long line is cut where it must be.
    expect(appendTail('', 'x'.repeat(80), 50)).toBe('x'.repeat(50));
  });
});

describe('ToolOutputs', () => {
  afterEach(() => vi.useRealTimers());

  it('sends a tool\'s output at most once per interval, its tail so far, and a null when it ends', () => {
    vi.useFakeTimers();
    const sent: ToolOutput[] = [];
    const outputs = new ToolOutputs((o) => sent.push(o), 150);
    outputs.update('s', 't', { append: 'a\n' });
    outputs.update('s', 't', { append: 'b\n' });
    outputs.update('s', 'm', { progress: 'Indexing 1/3' });
    outputs.update('s', 'm', { progress: 'Indexing 2/3' });
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(150);
    expect(sent).toEqual([
      { sessionId: 's', toolUseId: 't', kind: 'output', text: 'a\nb\n' },
      { sessionId: 's', toolUseId: 'm', kind: 'progress', text: 'Indexing 2/3' },
    ]);
    expect(outputs.current('s').map((o) => o.toolUseId)).toEqual(['t', 'm']);
    outputs.update('s', 't', null);
    expect(sent.at(-1)).toEqual({ sessionId: 's', toolUseId: 't', kind: 'output', text: null });
    // An end of one that showed nothing says nothing.
    outputs.update('s', 'never', null);
    expect(sent).toHaveLength(3);
  });

  it('sends no escape a chunk cut off, nor control characters in a progress line', () => {
    vi.useFakeTimers();
    const sent: ToolOutput[] = [];
    const outputs = new ToolOutputs((o) => sent.push(o), 150);
    outputs.update('s', 't', { append: 'ok \u001b[3' });
    outputs.update('s', 'm', { progress: 'Step\u0007 1\u001b[2K' });
    vi.advanceTimersByTime(150);
    expect(sent.map((o) => o.text)).toEqual(['ok ', 'Step 1']);
    expect(outputs.current('s').map((o) => o.text)).toEqual(['ok ', 'Step 1']);
    outputs.update('s', 't', { append: '1mred\n' });
    vi.advanceTimersByTime(150);
    expect(sent.at(-1)!.text).toBe('ok red\n');
  });

  it('drops a session\'s tools when its turn ends, with what was still to send', () => {
    vi.useFakeTimers();
    const sent: ToolOutput[] = [];
    const outputs = new ToolOutputs((o) => sent.push(o), 150);
    outputs.update('s', 't', { append: 'a' });
    outputs.update('other', 'u', { append: 'b' });
    outputs.drop('s');
    vi.advanceTimersByTime(150);
    expect(sent).toEqual([
      { sessionId: 's', toolUseId: 't', kind: 'output', text: null },
      { sessionId: 'other', toolUseId: 'u', kind: 'output', text: 'b' },
    ]);
    expect(outputs.current('s')).toEqual([]);
  });
});
