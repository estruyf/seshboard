import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { REMOTE_CANVAS_PIECE } from '@seshboard/protocol';
import { CanvasPages, canvasTarget } from './canvasPages.ts';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

async function serve(answer: http.RequestListener): Promise<string> {
  const server = http.createServer(answer);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  cleanups.push(() => (server.closeAllConnections(), server.close()));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const text = (base64: string) => Buffer.from(base64, 'base64').toString();
const me = {};

/** A canvas at `origin` that `me` has open. */
function open(origin: string, waits: ConstructorParameters<typeof CanvasPages>[0] = {}) {
  const pages = new CanvasPages(waits);
  const state = { url: `${origin}/` as string | null, closed: 0 };
  const handle = pages.open(me, 'd1', 's1', {
    current: async () => {
      if (!state.url) throw new Error('stopped');
      return state.url;
    },
    closed: () => void state.closed++,
  });
  cleanups.push(() => pages.closeOwner(me));
  const get = (path: string, rest: object = {}) => pages.request(me, { handle, method: 'GET', path, ...rest });
  return { pages, handle, get, state };
}

describe('where a canvas’s page on another device can go', () => {
  it('is that canvas’s own address, whatever the path says', () => {
    const page = 'http://127.0.0.1:4000/start?x=1';
    expect(canvasTarget(page, '/api/a?b=c')?.href).toBe('http://127.0.0.1:4000/api/a?b=c');
    // A host after two slashes is a path here.
    expect(canvasTarget(page, '//127.0.0.1:22/x')?.host).toBe('127.0.0.1:4000');
    for (const path of ['http://127.0.0.1:22/', '@127.0.0.1:22/', ':22/', '\\\\127.0.0.1:22', '/a b', '/a\r\nHost: x', '', 'file:///etc/passwd']) expect(canvasTarget(page, path), path).toBeNull();
  });

  it('refuses a path that is not one, and a tunnel', async () => {
    const { get } = open(await serve((_q, s) => s.end('hi')));
    for (const path of ['http://127.0.0.1:22/', '@127.0.0.1:22/']) await expect(get(path)).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(get('/', { method: 'CONNECT' })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });

  it('follows a redirect inside the canvas and never one that leaves it', async () => {
    let reached = 0;
    const elsewhere = await serve((_q, s) => (reached++, s.end('secret')));
    const { get } = open(await serve((q, s) => (q.url === '/in' ? s.writeHead(302, { location: '/there?x=1' }).end() : q.url === '/out' ? s.writeHead(302, { location: `${elsewhere}/x` }).end() : s.end(`at ${q.url}`))));
    const inside = await get('/in');
    expect([inside.path, text(inside.body)]).toEqual(['/there?x=1', 'at /there?x=1']);
    expect(await get('/out')).toMatchObject({ status: 0, elsewhere: `${elsewhere}/x`, body: '' });
    expect(reached).toBe(0);
  });
});

describe('a request of a canvas’s page', () => {
  it('sends its method, body and own headers, with the address and the origin this computer sets', async () => {
    let seen: { method?: string; url?: string; headers: http.IncomingHttpHeaders; body: string } | null = null;
    const origin = await serve((q, s) => {
      let body = '';
      q.on('data', (d) => (body += d)).on('end', () => ((seen = { method: q.method!, url: q.url!, headers: q.headers, body }), s.writeHead(201, { 'x-made': 'yes', 'content-type': 'application/json' }).end('{"ok":true}')));
    });
    const { get } = open(origin);
    const answer = await get('/api/log', { method: 'post', headers: [['Content-Type', 'application/json'], ['X-Mine', '1'], ['Host', 'evil'], ['Origin', 'https://seshboard.app'], ['Cookie', 'a=b']], body: Buffer.from('{"km":10}').toString('base64') });
    expect(answer).toMatchObject({ status: 201, more: false, headers: expect.arrayContaining([['x-made', 'yes'], ['content-type', 'application/json']]) });
    expect(text(answer.body)).toBe('{"ok":true}');
    expect(seen).toMatchObject({ method: 'POST', url: '/api/log', body: '{"km":10}', headers: { 'content-type': 'application/json', 'x-mine': '1', origin, host: new URL(origin).host } });
    expect(seen!.headers.cookie).toBeUndefined();
  });

  it('keeps the canvas’s cookies here, and says nothing of them to the page', async () => {
    const { get } = open(await serve((q, s) => (q.url === '/in' ? s.setHeader('set-cookie', ['sid=1; HttpOnly', 'b=2']) : q.url === '/out' && s.setHeader('set-cookie', 'sid=; Max-Age=0'), s.end(q.headers.cookie ?? 'none'))));
    expect(JSON.stringify(await get('/in'))).not.toContain('sid');
    expect(text((await get('/')).body)).toBe('sid=1; b=2');
    await get('/out');
    expect(text((await get('/')).body)).toBe('b=2');
  });

  it('gives a long answer in pieces, whole and in order, also a compressed one', async () => {
    const long = Buffer.alloc(REMOTE_CANVAS_PIECE * 2 + 1_234, 'abcdefg');
    const { get, pages, handle } = open(await serve((q, s) => (q.url === '/gz' ? s.setHeader('content-encoding', 'gzip').end(gzipSync(long)) : s.end(long))));
    for (const path of ['/long', '/gz']) {
      const first = await get(path);
      const parts = [Buffer.from(first.body, 'base64')];
      for (let more = first.more; more; ) {
        const next = await pages.read(me, handle, first.request);
        parts.push(Buffer.from(next.body, 'base64'));
        more = next.more;
      }
      expect(parts.every((p) => p.length <= REMOTE_CANVAS_PIECE)).toBe(true);
      expect(Buffer.concat(parts).equals(long), path).toBe(true);
    }
  });

  it('waits for a live answer’s next line, and ends it when nobody reads it', async () => {
    let live: http.ServerResponse | null = null;
    let ended = false;
    const { get, pages, handle } = open(await serve((_q, s) => ((live = s), s.writeHead(200, { 'content-type': 'text/event-stream' }).flushHeaders(), s.on('close', () => (ended = true)))), { read: 40 });
    const first = await get('/events');
    expect(first).toMatchObject({ status: 200, body: '', more: true });
    expect(await pages.read(me, handle, first.request)).toEqual({ body: '', more: true });
    const next = pages.read(me, handle, first.request);
    live!.write('data: 1\n\n');
    expect(text((await next).body)).toBe('data: 1\n\n');
    pages.cancel(me, handle, first.request);
    await expect.poll(() => ended).toBe(true);
    await expect(pages.read(me, handle, first.request)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('says so when the canvas doesn’t answer or takes too long', async () => {
    const quiet = open(await serve(() => {}), { answer: 30 });
    await expect(quiet.get('/')).rejects.toMatchObject({ code: 'UNAVAILABLE', message: 'The canvas took too long to answer' });
    const gone = await serve(() => {});
    cleanups.pop()!();
    await expect(open(gone).get('/')).rejects.toMatchObject({ code: 'UNAVAILABLE', message: 'The canvas doesn’t answer' });
  });
});

describe('a handle', () => {
  it('is only for the connection that got it, and for the computer that connection is', async () => {
    const { pages, handle, state } = open(await serve((_q, s) => s.end('hi')));
    const other = {};
    await expect(pages.request(other, { handle, method: 'GET', path: '/' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(pages.stream('d2', handle)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    pages.close(other, handle);
    expect(state.closed).toBe(0);
    const { stream } = await pages.stream('d1', handle);
    const ended = new Promise((done) => stream.once('close', done));
    // The connection goes, and with it the streams and the hold on the canvas.
    pages.closeOwner(me);
    await ended;
    expect(state.closed).toBe(1);
    await expect(pages.request(me, { handle, method: 'GET', path: '/' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
