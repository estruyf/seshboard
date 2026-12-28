import { PassThrough, type Duplex } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { TerminalInfo } from '@seshboard/protocol';
import { ComputerTerminals, terminalHere, terminalsHere, terminalThere } from './computerTerminals.ts';
import { terminalLine } from './terminalStream.ts';

const info = (id: string, sessionId: string | null = 's1'): TerminalInfo => ({ id, sessionId, kind: 'shell', title: 'zsh', cwd: '/', pid: 1, cols: 80, rows: 24, exitCode: null, startedAt: 1, urls: [] });

const until = async (check: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(check()).toBe(true);
};

describe('the ids of terminals on another computer', () => {
  it('refuses an id the windows take for one there that doesn’t read back as a key', () => {
    expect(terminalThere('t1')).toBeNull();
    expect(terminalThere('remote:pc:t1')).toEqual({ computerId: 'pc', sessionId: 't1' });
    for (const id of ['remote:pc:t1\n', 'remote:pc:a\nb', 'remote:pc:t1 ', 'remote:pc:t\u2028', 'remote:pc:', 'remote::t1']) expect(() => terminalThere(id), JSON.stringify(id)).toThrow(expect.objectContaining({ code: 'INVALID_PARAMS' }));
  });

  it('takes no terminal from there whose id or session would not read back as its own key', () => {
    const list = [info('ok'), info('t\n'), info('t '), info('x'.repeat(101)), info('own', null), info('s', 'abc\n')];
    expect(terminalsHere('pc', list).map((t) => t.id)).toEqual(['remote:pc:ok']);
    expect(() => terminalHere('pc', info('t\n'))).toThrow(expect.objectContaining({ code: 'UNREADABLE' }));
    expect(() => terminalHere('pc', info('t', 'abc\r'))).toThrow(expect.objectContaining({ code: 'UNREADABLE' }));
  });

  it('takes only a dev server’s address from there', () => {
    expect(terminalHere('pc', { ...info('t1'), urls: ['https://example.com/', 'http://localhost:5173/'] }).urls).toEqual(['http://localhost:5173/']);
    const { urls: _, ...none } = info('t1');
    expect('urls' in terminalHere('pc', none)).toBe(false);
  });
});

describe('ComputerTerminals', () => {
  /** A computer there that answers each stream with the lines `answer` gives. */
  const there = (answer: (stream: PassThrough) => void) => {
    const opened: Duplex[] = [];
    const terminals = new ComputerTerminals({
      retryMs: 5,
      open: async () => {
        const stream = new PassThrough();
        opened.push(stream);
        answer(stream);
        return stream;
      },
    });
    return { terminals, opened };
  };
  const window = () => {
    const heard: string[] = [];
    const ended: boolean[] = [];
    return { heard, ended, emit: ((_name: string, message: { data: string; ended?: true }) => void (heard.push(message.data), ended.push(!!message.ended))) as never, onDispose: () => {} };
  };

  it('ends a view, without trying again, when that computer sends a line this version can’t read', async () => {
    const { terminals, opened } = there((stream) => stream.write(terminalLine({ replay: '$ ', info: info('t1') })));
    const viewer = window();
    await terminals.attach('remote:pc:t1', viewer);
    terminals.write('remote:pc:t1', viewer, 'ls');
    opened[0]!.write('{"data": 5}\n');
    await until(() => {
      try {
        terminals.write('remote:pc:t1', viewer, 'x');
        return false;
      } catch {
        return true;
      }
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(opened).toHaveLength(1);
    // Forgotten, not kept as a view that waits, and the terminal says why.
    expect((terminals as unknown as { views: Map<unknown, Map<string, unknown>> }).views.get(viewer)?.size).toBe(0);
    expect(viewer.heard.at(-1)).toBe('\r\nUpdate Seshboard to show this terminal\r\n');
    expect(viewer.ended).toEqual([true]);
  });

  it('gives up at once on a first line it can’t read', async () => {
    for (const first of ['x'.repeat(7_000_001), 'no json\n', `${JSON.stringify({ data: 'not the recent output' })}\n`, terminalLine({ replay: '', info: info('t\n') })]) {
      const { terminals, opened } = there((stream) => stream.write(first));
      await expect(terminals.attach('remote:pc:t1', window())).rejects.toMatchObject({ code: 'UNREADABLE' });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(opened, first).toHaveLength(1);
    }
  });

  it('tries again when the stream is cut before the first line', async () => {
    let tries = 0;
    const { terminals, opened } = there((stream) => (tries++ === 0 ? stream.end() : stream.write(terminalLine({ replay: '$ ', info: info('t1') }))));
    const viewer = window();
    await expect(terminals.attach('remote:pc:t1', viewer)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await until(() => opened.length === 2);
    await until(() => {
      try {
        terminals.write('remote:pc:t1', viewer, 'x');
        return true;
      } catch {
        return false;
      }
    });
  });
});
