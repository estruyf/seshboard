import { Duplex } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { RpcError, type TerminalInfo } from '@seshboard/protocol';
import { ComputerTerminals, terminalHere, terminalsHere } from './computerTerminals.ts';
import { MAX_WAITING, noTerminal, terminalLine, terminalStream, type SharedTerminals } from './terminalStream.ts';

const INFO: TerminalInfo = { id: 't1', sessionId: 's1', kind: 'shell', title: 'zsh', cwd: '/work', pid: 1, cols: 80, rows: 24, exitCode: null, startedAt: 1 };

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((fn) => fn()));

async function until(check: () => boolean, ms = 3_000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('Timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** One terminal, as `TerminalManager` keeps it: `held` is output it still holds back, which reading the recent output prints. */
function fakeTerminal() {
  const listeners = new Set<(data: string) => void>();
  const terminal = { info: INFO, recent: '', held: '', written: [] as string[], sizes: [] as number[][], gone: false, listeners, print: (data: string) => ((terminal.recent += data), listeners.forEach((l) => l(data))) };
  const shared = {
    replay: () => {
      if (terminal.gone) throw noTerminal();
      const { held } = terminal;
      terminal.held = '';
      if (held) terminal.print(held);
      return { info: terminal.info, replay: terminal.recent };
    },
    watch: (_id: string, listener: (data: string) => void) => (listeners.add(listener), () => listeners.delete(listener)),
    write: (_id: string, data: string) => void terminal.written.push(data),
    resize: (_id: string, cols: number, rows: number) => void terminal.sizes.push([cols, rows]),
  } as unknown as SharedTerminals;
  return { terminal, shared };
}

/** Everything a stream sent so far, line by line. */
function reading(stream: Duplex) {
  let text = '';
  stream.on('data', (chunk: Buffer) => (text += chunk.toString()));
  return () => text.split('\n').filter(Boolean).map((line) => JSON.parse(line) as { replay?: string; data?: string });
}

describe('terminalStream', () => {
  it('sends the recent output first, then what follows, and nothing twice', async () => {
    const { terminal, shared } = fakeTerminal();
    terminal.recent = 'one ';
    terminal.held = 'two ';
    const lines = reading(terminalStream(shared, 't1'));
    await until(() => lines().length === 1);
    terminal.print('three');
    await until(() => lines().length === 2);
    expect(lines()).toEqual([{ replay: 'one two ', info: INFO }, { data: 'three' }]);
  });

  it('gives a reader that can’t keep up the recent output instead of everything late', async () => {
    const { terminal, shared } = fakeTerminal();
    const stream = terminalStream(shared, 't1');
    const chunk = 'x'.repeat(MAX_WAITING / 4);
    // Nobody reads yet, apart from what the stream buffers itself.
    stream.once('readable', () => {});
    await until(() => stream.readableLength > 0);
    for (let i = 0; i < 12; i++) terminal.print(chunk);
    terminal.recent = 'only this';
    const lines = reading(stream);
    await until(() => lines().at(-1)?.replay === 'only this');
    expect(lines().filter((l) => l.data).length).toBeLessThan(3);
    terminal.print(' and on');
    await until(() => lines().at(-1)?.data === ' and on');
  });

  it('types and resizes, also when a character is cut in two, and ends at a line it can’t read', async () => {
    const { terminal, shared } = fakeTerminal();
    const stream = terminalStream(shared, 't1');
    stream.resume();
    const line = Buffer.from('{"write":"é\u2028"}\n{"resize":{"cols":100,"rows":30}}\n');
    const cut = line.indexOf(0xc3) + 1;
    stream.write(line.subarray(0, cut));
    stream.write(line.subarray(cut));
    await until(() => terminal.sizes.length === 1);
    expect(terminal).toMatchObject({ written: ['é\u2028'], sizes: [[100, 30]] });

    const failed = new Promise((resolve) => stream.once('error', resolve));
    stream.write('{"kill":true}\n');
    await failed;
    expect(stream.destroyed).toBe(true);
    // Only this view ended: the terminal has nobody left to tell, and goes on.
    expect(terminal.listeners.size).toBe(0);
    expect(terminal.written).toHaveLength(1);
  });
});

describe('terminalsHere', () => {
  it('never takes a terminal without a session, which would be this window’s own', () => {
    const loose = { ...INFO, id: 't2', sessionId: null };
    expect(terminalsHere('pc', [loose, INFO]).map((t) => [t.id, t.sessionId])).toEqual([['remote:pc:t1', 'remote:pc:s1']]);
    expect(() => terminalHere('pc', loose)).toThrow('belongs to no session');
  });
});

describe('ComputerTerminals', () => {
  const KEY = 'remote:pc:t1';

  function setup() {
    const { terminal, shared } = fakeTerminal();
    const streams: Duplex[] = [];
    const state = { refuse: null as Error | null, opened: 0 };
    const views = new ComputerTerminals({
      retryMs: 20,
      open: async (computerId, request) => {
        expect([computerId, request]).toEqual(['pc', { kind: 'terminal', id: 't1' }]);
        state.opened++;
        if (state.refuse) throw state.refuse;
        const stream = terminalStream(shared, 't1');
        streams.push(stream);
        return stream;
      },
    });
    cleanups.push(() => views.stop());
    const viewer = () => {
      const heard: Array<{ id: string; data: string; replay?: true }> = [];
      const notSent: string[] = [];
      const disposers: Array<() => void> = [];
      return { heard, notSent, emit: ((name: string, payload: (typeof heard)[number]) => void (name === 'terminal.notSent' ? notSent.push(payload.id) : heard.push(payload))) as never, onDispose: (fn: () => void) => void disposers.push(fn), dispose: () => disposers.forEach((fn) => fn()) };
    };
    return { terminal, streams, state, views, viewer };
  }

  it('starts over with the recent output after its stream was cut off, and refuses typing until then', async () => {
    const { terminal, streams, state, views, viewer } = setup();
    const window = viewer();
    terminal.recent = 'before ';
    const { info, replay } = await views.attach(KEY, window);
    expect([info.id, info.sessionId, replay]).toEqual([KEY, 'remote:pc:s1', 'before ']);
    terminal.print('live ');
    await until(() => window.heard.length === 1);

    state.refuse = new RpcError('UNAVAILABLE', 'Not connected');
    streams[0]!.destroy();
    terminal.print('missed');
    await until(() => state.opened > 2);
    expect(() => views.write(KEY, window, 'rm')).toThrow(/Not connected/);
    state.refuse = null;
    await until(() => window.heard.length === 2);
    expect(window.heard).toEqual([{ id: KEY, data: 'live ' }, { id: KEY, data: 'before live missed', replay: true }]);
    views.write(KEY, window, 'ls\r');
    await until(() => terminal.written.length === 1);
    expect(terminal.written).toEqual(['ls\r']);
  });

  it('goes on trying when the first try fails, and says why', async () => {
    const { terminal, state, views, viewer } = setup();
    const window = viewer();
    terminal.recent = '$ ';
    state.refuse = new Error('HTTP 502');
    await expect(views.attach(KEY, window)).rejects.toMatchObject({ code: 'UNAVAILABLE', message: 'Couldn’t reach this terminal' });
    await until(() => state.opened > 2);
    expect(() => views.write(KEY, window, 'x')).toThrow(/Not connected/);
    state.refuse = null;
    await until(() => window.heard.length === 1);
    expect(window.heard).toEqual([{ id: KEY, data: '$ ', replay: true }]);
    views.write(KEY, window, 'ls');
    await until(() => terminal.written.length === 1);
    // Hidden while it waits: no more tries.
    state.refuse = new Error('timeout');
    await expect(views.attach(KEY, window)).rejects.toThrow();
    views.detach(KEY, window);
    const { opened } = state;
    await new Promise((r) => setTimeout(r, 80));
    expect(state.opened).toBe(opened);
  });

  it('says that computer may not have got what was typed, only when it never answered', async () => {
    const { terminal, streams, views, viewer } = setup();
    const window = viewer();
    await views.attach(KEY, window);
    views.write(KEY, window, 'l');
    await until(() => terminal.written.length === 1);
    terminal.print('l');
    await until(() => window.heard.length === 1);
    streams[0]!.destroy();
    await until(() => window.heard.length === 2);
    expect(window.notSent).toEqual([]);
    views.write(KEY, window, 's');
    streams[1]!.destroy();
    await until(() => window.heard.length === 3);
    expect(window.notSent).toEqual([KEY]);
    // Hiding it is no cut.
    views.write(KEY, window, 'x');
    views.detach(KEY, window);
    await new Promise((r) => setTimeout(r, 50));
    expect(window.notSent).toEqual([KEY]);
  });

  it('takes output from a computer that never stops sending only so fast', async () => {
    const line = terminalLine({ data: 'x'.repeat(64_000) });
    let first = true;
    const flood = new Duplex({
      read() {
        this.push(first ? terminalLine({ replay: '', info: INFO }) : line);
        first = false;
      },
      write: (_chunk, _encoding, done) => done(),
    });
    const views = new ComputerTerminals({ open: async () => flood });
    cleanups.push(() => views.stop());
    let characters = 0;
    await views.attach(KEY, { emit: ((_name: string, { data }: { data: string }) => void (characters += data.length)) as never, onDispose: () => {} });
    const started = Date.now();
    await new Promise((r) => setTimeout(r, 300));
    expect(characters).toBeGreaterThan(MAX_WAITING);
    expect(characters).toBeLessThan((MAX_WAITING + 64_000) * ((Date.now() - started) / 50 + 2));
  });

  it('stops trying when what comes back is no terminal of a session: it would come again', async () => {
    const { terminal, streams, state, views, viewer } = setup();
    await views.attach(KEY, viewer());
    terminal.info = { ...INFO, sessionId: null };
    streams[0]!.destroy();
    await until(() => state.opened === 2);
    await new Promise((r) => setTimeout(r, 100));
    expect(state.opened).toBe(2);
  });

  it('stops trying when that computer says no, or the window no longer shows it', async () => {
    const { terminal, streams, state, views, viewer } = setup();
    const [one, two] = [viewer(), viewer()];
    await views.attach(KEY, one);
    await views.attach(KEY, two);
    // Each window has its own view.
    views.detach(KEY, one);
    await until(() => streams[0]!.destroyed);
    terminal.print('hi');
    await until(() => two.heard.length === 1);
    expect(one.heard).toEqual([]);

    state.refuse = new RpcError('FORBIDDEN', 'Sessions only');
    streams[1]!.destroy();
    await until(() => state.opened === 3);
    await new Promise((r) => setTimeout(r, 80));
    expect(state.opened).toBe(3);
    // Forgotten, not kept as a view that waits.
    expect((views as unknown as { views: Map<unknown, Map<string, unknown>> }).views.get(two)?.size).toBe(0);

    // A window that closes takes its views along, and a failed first try leaves nothing behind.
    state.refuse = null;
    await views.attach(KEY, one);
    one.dispose();
    await until(() => terminal.listeners.size === 0);
    state.refuse = noTerminal();
    const tries = state.opened;
    await expect(views.attach(KEY, two)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(() => views.write(KEY, two, 'x')).toThrow(/Not connected/);
    // Said no at once: no more tries, and nothing kept.
    await new Promise((r) => setTimeout(r, 80));
    expect(state.opened).toBe(tries + 1);
    expect((views as unknown as { views: Map<unknown, Map<string, unknown>> }).views.get(two)?.size).toBe(0);
  });

  it('keeps one view when a window attaches to the same terminal again', async () => {
    const { terminal, streams, views, viewer } = setup();
    const window = viewer();
    await views.attach(KEY, window);
    await views.attach(KEY, window);
    await until(() => streams[0]!.destroyed);
    terminal.print('once');
    await until(() => window.heard.length === 1);
    await new Promise((r) => setTimeout(r, 50));
    expect(window.heard.map((h) => h.data)).toEqual(['once']);
  });
});
