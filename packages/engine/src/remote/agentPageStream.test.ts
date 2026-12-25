import { Duplex } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentPageLine, REMOTE_PAGE_BYTES, RpcError } from '@seshboard/protocol';
import { agentPageStream } from './agentPageStream.ts';
import { ComputerPages } from './computerPages.ts';

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((fn) => fn()));
const tick = () => new Promise((r) => setTimeout(r, 10));
async function until(check: () => boolean, ms = 3_000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('Timed out');
    await tick();
  }
}

/** A page here: `show` changes it, and `next` waits for a change as main does. */
function fakePage() {
  let at = 0;
  let line: AgentPageLine = { page: null };
  const waiting = new Set<() => void>();
  const page = {
    asked: [] as number[],
    show: (next: AgentPageLine) => ((at++, (line = next)), waiting.forEach((go) => go()), waiting.clear()),
    next: async (after: number) => {
      page.asked.push(after);
      if (at <= after) await new Promise<void>((resolve) => waiting.add(resolve));
      return { at, line };
    },
    /** Nothing changed for a while. */
    still: () => (waiting.forEach((go) => go()), waiting.clear()),
  };
  return page;
}
const picture = (data: string): AgentPageLine => ({ page: { data, url: 'http://localhost:5173/' } });

describe('agentPageStream', () => {
  it('skips the pictures a slow reader has no time for, and says nothing while the page stands still', async () => {
    const page = fakePage();
    page.show(picture('1'.repeat(200_000)));
    const { stream } = agentPageStream(page.next, () => {});
    cleanups.push(() => stream.destroy());
    const lines: AgentPageLine[] = [];
    // Reads one line, then nothing until asked again.
    const read = () =>
      new Promise<void>((resolve) => {
        let text = '';
        const take = () => {
          for (let chunk = stream.read() as Buffer | null; chunk; chunk = stream.read() as Buffer | null) text += chunk.toString();
          if (!text.endsWith('\n')) return;
          stream.off('readable', take);
          lines.push(...text.split('\n').filter(Boolean).map((l) => JSON.parse(l) as AgentPageLine));
          resolve();
        };
        stream.on('readable', take);
        take();
      });
    stream.read(0);
    await tick();
    // Nobody took the first one: the next isn't asked for.
    for (const n of ['2', '3', '4']) page.show(picture(n));
    await tick();
    expect(page.asked).toEqual([0]);
    await read();
    await until(() => page.asked.length > 1);
    await read();
    expect(lines.map((l) => 'page' in l && l.page?.data.slice(0, 1))).toEqual(['1', '4']);

    page.still();
    await tick();
    expect(lines).toHaveLength(2);
    page.show({ stopped: 'No Seshboard window is open there.' });
    await read();
    expect(lines[2]).toEqual({ stopped: 'No Seshboard window is open there.' });
  });

  it('ends when the page may no longer be seen, and at something it doesn’t know, without repeating it', async () => {
    const { stream: refused } = agentPageStream(async () => {
      throw new RpcError('FORBIDDEN', 'Not any more');
    }, () => {});
    const errors: string[] = [];
    refused.on('error', (e) => errors.push(e.message)).resume();
    await until(() => refused.destroyed);
    const { stream: sent } = agentPageStream(() => new Promise(() => {}), () => {});
    sent.on('error', (e) => errors.push(e.message)).resume();
    sent.write('{"text":7,"password":"hunter2"}\n');
    await until(() => sent.destroyed);
    expect(errors).toEqual(['Not any more', 'That computer sent something this version doesn’t know']);
  });

  it('does what comes in one after the other, and says who has the page between the pictures', async () => {
    const done: unknown[] = [];
    const { stream, say } = agentPageStream(() => new Promise(() => {}), async (input) => {
      await tick();
      done.push(input);
      if ('control' in input) say({ control: input.control });
    });
    cleanups.push(() => stream.destroy());
    const heard: string[] = [];
    stream.on('data', (chunk: Buffer) => heard.push(chunk.toString()));
    const click = { mouse: 'down', x: 0.5, y: 1, clicks: 1 };
    const lines = [{ control: true }, click, { text: 'héllo' }].map((l) => `${JSON.stringify(l)}\n`).join('');
    // Cut in the middle of a line.
    stream.write(lines.slice(0, 30));
    stream.write(lines.slice(30));
    await until(() => done.length === 3);
    expect(done).toEqual([{ control: true }, click, { text: 'héllo' }]);
    expect(heard).toEqual(['{"control":true}\n']);
    // What still waits when it ends doesn't happen.
    stream.write([click, { control: true }].map((l) => `${JSON.stringify(l)}\n`).join(''));
    stream.destroy();
    await new Promise((r) => setTimeout(r, 40));
    expect(done).toHaveLength(4);
  });
});

describe('ComputerPages', () => {
  it('shows each window the page, says when it was cut off, and stops when that computer says no', async () => {
    const page = fakePage();
    const streams: Duplex[] = [];
    const did: unknown[] = [];
    let refuse: RpcError | null = null;
    let opened = 0;
    const pages = new ComputerPages({
      retryMs: 20,
      open: async (_id, request) => {
        opened++;
        expect(request).toEqual({ kind: 'page', sessionId: 's1' });
        if (refuse) throw refuse;
        const { stream } = agentPageStream(page.next, (input) => void did.push(input));
        streams.push(stream);
        return stream;
      },
    });
    cleanups.push(() => pages.stop());
    const heard: unknown[] = [];
    const viewer = { emit: (_name: string, payload: unknown) => void heard.push(payload), onDispose: () => {} };
    expect(() => pages.send('remote:pc:s1', viewer, { control: true })).toThrow(/Not connected/);
    pages.watch('remote:pc:s1', viewer);
    const of = (line: unknown) => ({ computerId: 'pc', sessionId: 's1', line });
    page.show(picture('a'));
    await until(() => heard.length === 1);
    expect(heard).toEqual([of(picture('a'))]);
    // What one window does goes to its own stream.
    pages.send('remote:pc:s1', viewer, { key: 'Enter', shift: false });
    await until(() => did.length === 1);
    expect(did).toEqual([{ key: 'Enter', shift: false }]);
    expect(() => pages.send('remote:pc:s1', { emit: () => {}, onDispose: () => {} }, { text: 'x' })).toThrow(/Not connected/);

    // Cut off: it starts again with the page as it is then.
    streams[0]!.destroy();
    await until(() => heard.length === 4);
    expect(heard.slice(1)).toEqual([of({ control: false }), of({ stopped: null }), of(picture('a'))]);

    refuse = new RpcError('FORBIDDEN', 'Turned off there');
    streams[1]!.destroy();
    await until(() => JSON.stringify(heard.at(-1)).includes('Turned off there'));
    await new Promise((r) => setTimeout(r, 60));
    expect(opened).toBe(3);
  });

  it('gives the window at most twenty pictures a second, however many that computer sends', async () => {
    let sent = 0;
    const flood = new Duplex({
      read() {
        // Always more, and never at once: the reader decides how much of it is taken.
        setImmediate(() => this.push(`${JSON.stringify(picture(`n${++sent}`))}\n`));
      },
      write: (_chunk, _encoding, done) => done(),
    });
    const pages = new ComputerPages({ open: async () => flood });
    cleanups.push(() => pages.stop());
    let heard = 0;
    pages.watch('remote:pc:s1', { emit: () => void heard++, onDispose: () => {} });
    const started = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(heard).toBeGreaterThan(1);
    expect(heard).toBeLessThan((Date.now() - started) / 50 + 2);
  });

  it('takes no line larger than a picture can be', () => {
    expect(AgentPageLine.safeParse({ page: { data: 'x'.repeat(REMOTE_PAGE_BYTES), url: '' } }).success).toBe(true);
    expect(AgentPageLine.safeParse({ page: { data: 'x'.repeat(REMOTE_PAGE_BYTES + 1), url: '' } }).success).toBe(false);
  });
});
