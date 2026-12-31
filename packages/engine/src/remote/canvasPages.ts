import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { Duplex, Readable } from 'node:stream';
import tls from 'node:tls';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { REMOTE_CANVAS_PIECE, REMOTE_CANVAS_UPLOAD, RpcError, type ParamsOf, type RemoteContract, type ResultOf } from '@seshboard/protocol';
import { connectLocal, portOf } from './sessionServers.ts';

/*
 * The canvases other devices have open here (docs/canvases.md, On another device). A device gets a handle for one
 * canvas, and everything it asks through it goes to that canvas's own address: this computer builds each request itself,
 * so no path, header or redirect takes it to another port, and nothing here reads a file.
 */

type Asked = ParamsOf<RemoteContract, 'canvases.request'>;
type Answered = ResultOf<RemoteContract, 'canvases.request'>;
type Piece = ResultOf<RemoteContract, 'canvases.read'>;

/** The most canvases one connection has open, and the most answers it reads at once: a page keeps a few live ones. */
const MAX_HANDLES = 16;
const MAX_ANSWERS = 64;
/** How long `read` waits for a live answer's next piece, well inside the 30 seconds a request may take. */
const READ_WAIT_MS = 15_000;
/** How long a canvas may take to begin its answer. Under those 30 seconds too, so the page hears why. */
const ANSWER_MS = 25_000;
/** How long an answer nobody reads stays: the phone went to sleep, or lost interest without saying so. */
const UNREAD_MS = 60_000;
/** How long what `current` said counts, so a page with many files doesn't look each one up. */
const CURRENT_MS = 2_000;
const MAX_REDIRECTS = 10;

/** What a page may not send along: this computer sets them, or they are about the connection. */
const NOT_SENT = /^(host|origin|referer|cookie|connection|keep-alive|proxy-.*|sec-.*|te|trailer|transfer-encoding|upgrade|content-length|accept-encoding|expect|forwarded|x-forwarded-.*)$/i;
/** What the page doesn't get: about the connection, for a browser that isn't there, or kept here (cookies). */
const NOT_ANSWERED = /^(connection|keep-alive|proxy-.*|te|trailer|transfer-encoding|upgrade|content-length|content-encoding|set-cookie|strict-transport-security|alt-svc|content-security-policy.*|x-frame-options)$/i;

const gone = () => new RpcError('NOT_FOUND', 'This canvas was closed. Open it again');
const badPath = () => new RpcError('INVALID_PARAMS', 'A canvas’s page can only ask its own canvas');

/** Where `path` is on the canvas, or null when it leads anywhere else. */
export function canvasTarget(page: string, path: string): URL | null {
  // eslint-disable-next-line no-control-regex
  if (!path.startsWith('/') || /[\u0000-\u0020\\]/.test(path)) return null;
  try {
    const base = new URL(page);
    // On the origin itself, not resolved against it: `//elsewhere` is a path here, never a host.
    const url = new URL(`${base.origin}${path}`);
    return url.origin === base.origin && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

interface Answer {
  body: Readable;
  request: http.ClientRequest;
  ended: boolean;
  error: string | null;
  readAt: number;
  reading: boolean;
}

interface Handle {
  id: string;
  /** Whose connection opened it: only that one uses it. */
  owner: unknown;
  deviceId: string;
  sessionId: string;
  canvas: CanvasOnShow;
  cookies: Map<string, string>;
  answers: Map<string, Answer>;
  streams: Set<Duplex>;
  current: { url: string; at: number } | null;
}

/** The canvas a handle is for. */
export interface CanvasOnShow {
  /** Its page's address now. Throws with what to say when the device may no longer see it, or it doesn't run. */
  current(sessionId: string): Promise<string>;
  /** Nobody has it open through this handle any more. */
  closed(): void;
}

export class CanvasPages {
  private readonly handles = new Map<string, Handle>();
  private sweep: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly waits: { read?: number; answer?: number; unread?: number } = {}) {}

  open(owner: unknown, deviceId: string, sessionId: string, canvas: CanvasOnShow): string {
    const mine = [...this.handles.values()].filter((h) => h.owner === owner);
    if (mine.length >= MAX_HANDLES) this.drop(mine[0]!);
    const id = randomUUID();
    this.handles.set(id, { id, owner, deviceId, sessionId, canvas, cookies: new Map(), answers: new Map(), streams: new Set(), current: null });
    this.sweep ??= setInterval(() => this.dropUnread(), 15_000);
    this.sweep.unref?.();
    return id;
  }

  /** `page`: the canvas's address, before the request goes there. */
  async request(owner: unknown, asked: Asked, page?: (url: string) => void): Promise<Answered> {
    const handle = this.of(owner, asked.handle);
    const body = Buffer.from(asked.body ?? '', 'base64');
    if (body.length > REMOTE_CANVAS_UPLOAD) throw new RpcError('INVALID_PARAMS', 'That is too much to send to a canvas on another computer');
    if (handle.answers.size >= MAX_ANSWERS) throw new RpcError('UNAVAILABLE', 'This canvas asks for too much at once');
    const address = await this.pageOf(handle);
    let url = canvasTarget(address, asked.path);
    if (!url) throw badPath();
    page?.(address);
    let method = asked.method.toUpperCase();
    // Never a tunnel through the canvas, or a request that echoes its headers.
    if (method === 'CONNECT' || method === 'TRACE') throw new RpcError('INVALID_PARAMS', `A canvas can’t be asked with ${method}`);
    let sent: Buffer | null = body.length ? body : null;
    for (let hop = 0; ; hop++) {
      const { request, response } = await this.ask(handle, url, method, asked.headers ?? [], sent);
      const where = [301, 302, 303, 307, 308].includes(response.statusCode ?? 0) ? response.headers.location : undefined;
      if (where !== undefined && hop < MAX_REDIRECTS) {
        request.destroy();
        const next = redirect(url, where);
        if (!next) return { request: '', status: 0, statusText: '', headers: [], path: `${url.pathname}${url.search}`, elsewhere: where.slice(0, 8_192), body: '', more: false };
        if (response.statusCode === 303 || (method === 'POST' && (response.statusCode === 301 || response.statusCode === 302))) {
          method = method === 'HEAD' ? 'HEAD' : 'GET';
          sent = null;
        }
        url = next;
        continue;
      }
      // Closed while the canvas was thinking.
      if (this.handles.get(handle.id) !== handle) {
        request.destroy();
        throw gone();
      }
      const id = randomUUID();
      const answer: Answer = { body: decoded(response), request, ended: false, error: null, readAt: Date.now(), reading: false };
      answer.body.on('error', (error) => (answer.error = error.message));
      answer.body.on('end', () => (answer.ended = true));
      response.on('error', (error) => (answer.error = error.message));
      response.on('aborted', () => (answer.error = 'The canvas ended its answer early'));
      handle.answers.set(id, answer);
      const headers = headersOf(response);
      // The start of a short answer comes with it, so most files are one message. A live one has nothing yet: it doesn't wait.
      const first = await this.piece(handle, id, answer, 100);
      return { request: id, status: response.statusCode ?? 0, statusText: response.statusMessage ?? '', headers, path: `${url.pathname}${url.search}`, elsewhere: null, ...first };
    }
  }

  async read(owner: unknown, handleId: string, requestId: string): Promise<Piece> {
    const handle = this.of(owner, handleId);
    const answer = handle.answers.get(requestId);
    if (!answer) throw new RpcError('NOT_FOUND', 'That answer is no longer there');
    if (answer.reading) throw new RpcError('INVALID_PARAMS', 'That answer is being read');
    return this.piece(handle, requestId, answer, this.waits.read ?? READ_WAIT_MS);
  }

  cancel(owner: unknown, handleId: string, requestId: string): void {
    const handle = this.of(owner, handleId);
    this.end(handle, requestId);
  }

  close(owner: unknown, handleId: string): void {
    const handle = this.handles.get(handleId);
    if (handle && handle.owner === owner) this.drop(handle);
  }

  /** The connection went away, and what it had open with it. */
  closeOwner(owner: unknown): void {
    for (const handle of [...this.handles.values()]) if (handle.owner === owner) this.drop(handle);
  }

  /** A session went on under another id (/clear): its canvases stay open. */
  move(from: string, to: string): void {
    for (const handle of this.handles.values()) if (handle.sessionId === from) handle.sessionId = to;
  }

  /** One connection to an open canvas's page, for the computer that opened it: its port and no other. */
  async stream(deviceId: string, handleId: string): Promise<{ stream: Duplex; sessionId: string }> {
    const handle = this.handles.get(handleId);
    if (!handle || handle.deviceId !== deviceId) throw gone();
    const page = await this.pageOf(handle);
    const socket = await connectLocal(portOf(page), page).catch(() => {
      handle.current = null;
      throw new RpcError('UNAVAILABLE', 'The canvas doesn’t answer');
    });
    if (this.handles.get(handle.id) !== handle) {
      socket.destroy();
      throw gone();
    }
    handle.streams.add(socket);
    socket.once('close', () => handle.streams.delete(socket));
    return { stream: socket, sessionId: handle.sessionId };
  }

  private of(owner: unknown, id: string): Handle {
    const handle = this.handles.get(id);
    if (!handle || handle.owner !== owner) throw gone();
    return handle;
  }

  private async pageOf(handle: Handle): Promise<string> {
    if (handle.current && Date.now() - handle.current.at < CURRENT_MS) return handle.current.url;
    handle.current = null;
    const url = await handle.canvas.current(handle.sessionId);
    handle.current = { url, at: Date.now() };
    return url;
  }

  private async ask(handle: Handle, url: URL, method: string, headers: ReadonlyArray<readonly [string, string]>, body: Buffer | null): Promise<{ request: http.ClientRequest; response: http.IncomingMessage }> {
    const sent: Record<string, string> = {};
    for (const [name, value] of headers) {
      if (NOT_SENT.test(name)) continue;
      try {
        http.validateHeaderName(name);
        http.validateHeaderValue(name, value);
      } catch {
        continue;
      }
      sent[name.toLowerCase()] = value;
    }
    if (handle.cookies.size) sent.cookie = [...handle.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    // As the page on this computer sends them, so a canvas that checks where a change comes from still takes it.
    if (method !== 'GET' && method !== 'HEAD') sent.origin = url.origin;
    sent.referer = `${url.origin}/`;
    if (body) sent['content-length'] = String(body.length);
    // The address the canvas gave and no other: `localhost` can be either loopback address.
    const socket = await connectLocal(portOf(url.href), url.href).catch(() => {
      // It may run on another port by now.
      handle.current = null;
      throw new RpcError('UNAVAILABLE', 'The canvas doesn’t answer');
    });
    return new Promise((resolve, reject) => {
      const request = http.request({
        method,
        path: `${url.pathname}${url.search}`,
        headers: { ...sent, host: url.host, 'accept-encoding': 'identity' },
        // The connection made above, once. No `agent`: with one (or `false`) Node ignores it and makes its own.
        host: '127.0.0.1',
        port: portOf(url.href),
        createConnection: () => (url.protocol === 'https:' ? tls.connect({ socket, servername: 'localhost' }) : socket),
      });
      const timer = setTimeout(() => request.destroy(new Error('The canvas took too long to answer')), this.waits.answer ?? ANSWER_MS);
      request.once('response', (response) => {
        clearTimeout(timer);
        this.keepCookies(handle, response.headers['set-cookie'] ?? []);
        resolve({ request, response });
      });
      request.on('error', (error) => {
        clearTimeout(timer);
        handle.current = null;
        reject(new RpcError('UNAVAILABLE', error.message === 'The canvas took too long to answer' ? error.message : 'The canvas doesn’t answer'));
      });
      request.end(body ?? undefined);
    });
  }

  /** What the canvas set, for its next requests: this computer keeps them, the page never sees them. */
  private keepCookies(handle: Handle, set: readonly string[]): void {
    for (const line of set) {
      const [pair, ...attributes] = line.split(';');
      const at = pair!.indexOf('=');
      if (at < 1) continue;
      const name = pair!.slice(0, at).trim();
      const ended = attributes.some((a) => {
        const [key, value = ''] = a.trim().split('=');
        if (/^max-age$/i.test(key!)) return Number(value) <= 0;
        return /^expires$/i.test(key!) && Date.parse(value) <= Date.now();
      });
      if (ended) handle.cookies.delete(name);
      else if (handle.cookies.size < 50 || handle.cookies.has(name)) handle.cookies.set(name, pair!.slice(at + 1).trim());
    }
  }

  private async piece(handle: Handle, id: string, answer: Answer, wait: number): Promise<Piece> {
    answer.reading = true;
    try {
      const chunk = await nextChunk(answer, wait);
      const more = !answer.ended && answer.error === null;
      if (chunk === null && answer.error !== null) throw new RpcError('UNAVAILABLE', answer.error);
      if (!more) this.end(handle, id);
      return { body: chunk?.toString('base64') ?? '', more };
    } catch (error) {
      this.end(handle, id);
      throw error;
    } finally {
      answer.reading = false;
      answer.readAt = Date.now();
    }
  }

  private end(handle: Handle, id: string): void {
    const answer = handle.answers.get(id);
    if (!answer) return;
    handle.answers.delete(id);
    answer.request.destroy();
    answer.body.destroy();
  }

  private dropUnread(): void {
    const old = Date.now() - (this.waits.unread ?? UNREAD_MS);
    for (const handle of this.handles.values()) for (const [id, answer] of handle.answers) if (!answer.reading && answer.readAt < old) this.end(handle, id);
  }

  private drop(handle: Handle): void {
    if (!this.handles.delete(handle.id)) return;
    for (const id of [...handle.answers.keys()]) this.end(handle, id);
    for (const stream of handle.streams) stream.destroy();
    handle.canvas.closed();
    if (this.handles.size) return;
    clearInterval(this.sweep);
    this.sweep = undefined;
  }
}

/** Where a redirect goes within the canvas; null when it leaves it. */
function redirect(from: URL, where: string): URL | null {
  try {
    const to = new URL(where, from);
    return canvasTarget(from.origin, `${to.pathname}${to.search}`) && to.origin === from.origin && !to.username && !to.password ? to : null;
  } catch {
    return null;
  }
}

function headersOf(response: http.IncomingMessage): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (let i = 0; i + 1 < response.rawHeaders.length && out.length < 100; i += 2) {
    const name = response.rawHeaders[i]!;
    if (!NOT_ANSWERED.test(name)) out.push([name.toLowerCase(), response.rawHeaders[i + 1]!.slice(0, 8_192)]);
  }
  return out;
}

/** The body as it is without compression, for a canvas that compresses although it wasn't asked to. */
function decoded(response: http.IncomingMessage): Readable {
  const how = (response.headers['content-encoding'] ?? '').trim().toLowerCase();
  const through = how === 'gzip' || how === 'x-gzip' ? createGunzip() : how === 'deflate' ? createInflate() : how === 'br' ? createBrotliDecompress() : null;
  return through ? response.pipe(through) : response;
}

/** What there is to read now, at most a piece; null when it ended, or when nothing came in `wait`. */
function nextChunk(answer: Answer, wait: number): Promise<Buffer | null> {
  const { body } = answer;
  const take = (): Buffer | null => {
    const parts: Buffer[] = [];
    let size = 0;
    while (size < REMOTE_CANVAS_PIECE) {
      const part = body.read() as Buffer | null;
      if (!part) break;
      parts.push(part);
      size += part.length;
    }
    if (!parts.length) return null;
    const all = Buffer.concat(parts);
    if (all.length > REMOTE_CANVAS_PIECE) body.unshift(all.subarray(REMOTE_CANVAS_PIECE));
    return all.subarray(0, REMOTE_CANVAS_PIECE);
  };
  return new Promise((resolve) => {
    let got: Buffer | null = null;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      clearTimeout(limit);
      clearTimeout(settle);
      body.off('readable', look);
      body.off('end', done);
      body.off('error', done);
      body.off('close', done);
      resolve(got);
    };
    const look = () => {
      const part = take();
      if (!part) return;
      if (got === null) {
        got = part;
        if (got.length >= REMOTE_CANVAS_PIECE) return done();
        // A moment for the end, which often follows at once: then a small file needs no second question.
        settle = setTimeout(done, 5);
      } else {
        const all = Buffer.concat([got, part]);
        got = all.subarray(0, REMOTE_CANVAS_PIECE);
        if (all.length > REMOTE_CANVAS_PIECE) body.unshift(all.subarray(REMOTE_CANVAS_PIECE));
        if (got.length >= REMOTE_CANVAS_PIECE) done();
      }
    };
    const limit = setTimeout(done, wait);
    if (answer.ended || answer.error !== null) return done();
    body.on('readable', look);
    body.once('end', done);
    body.once('error', done);
    body.once('close', done);
    look();
  });
}
