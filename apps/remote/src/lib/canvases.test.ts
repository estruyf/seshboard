import { describe, expect, it } from 'vitest';
import type { RemoteCanvas } from '@seshboard/protocol/remote-client';
import type { AppSays } from '../canvasFrame/messages.ts';
import { CanvasLine } from './canvasLine.ts';
import { canvasEnded, canvasLink, canvasProblem, canvasRowLine, fromBase64, toBase64 } from './canvases.ts';

const canvas: RemoteCanvas = { key: 'k', id: 'week', name: 'Training week', description: null, icon: null, project: 'health', own: false, trusted: true, needsProject: false, held: false, state: 'running', error: null, badge: null };
const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
const text = (body: ArrayBuffer) => new TextDecoder().decode(body);

describe('what the phone says of a canvas', () => {
  it('sends you to the computer for what only it can do', () => {
    for (const code of ['UNTRUSTED', 'HELD', 'NEEDS_PROJECT']) {
      const problem = canvasProblem({ code, message: 'x' }, 'Training week', 'mystic');
      expect(problem.retry, code).toBe(false);
      expect(`${problem.title} ${problem.line}`).toContain('mystic');
    }
    expect(canvasProblem({ message: 'It exited' }, 'Training week', 'mystic')).toEqual({ title: 'Training week didn’t open', line: 'It exited', retry: true });
  });
  it('notices one that ended while it was open', () => {
    expect(canvasEnded(canvas, 'mystic')).toBeNull();
    expect(canvasEnded({ ...canvas, state: 'starting' }, 'mystic')).toBeNull();
    expect(canvasEnded({ ...canvas, state: 'failed', error: 'Error: boom.\n at x' }, 'mystic')).toEqual({ line: 'This canvas stopped on mystic: Error: boom.', retry: true });
    expect(canvasEnded({ ...canvas, held: true, state: 'stopped' }, 'mystic')?.retry).toBe(false);
    expect(canvasEnded({ ...canvas, trusted: false }, 'mystic')?.retry).toBe(false);
    expect(canvasEnded(null, 'mystic')?.retry).toBe(false);
  });
  it('says in the list what it needs first', () => {
    expect(canvasRowLine(canvas, 'mystic')).toBe('health');
    expect(canvasRowLine({ ...canvas, trusted: false }, 'mystic')).toBe('Trust it on mystic first');
  });
  it('offers a link elsewhere, never one to this site, where an address could pair', () => {
    expect(canvasLink('https://example.com/a?b', 'https://seshboard.test')).toEqual({ url: 'https://example.com/a?b', label: 'example.com' });
    expect(canvasLink('https://seshboard.test/remote/#pair', 'https://seshboard.test')).toBeNull();
    expect(canvasLink('mailto:a@b.c', 'https://seshboard.test')?.label).toBe('a@b.c');
  });
  it('keeps every byte in base64', () => {
    const all = Uint8Array.from({ length: 70_000 }, (_, i) => i % 256);
    expect(new Uint8Array(fromBase64(toBase64(all.buffer)))).toEqual(all);
  });
});

describe('CanvasLine', () => {
  const setup = (answers: Record<string, (params: Record<string, unknown>) => unknown>) => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const said: AppSays[] = [];
    const client = { call: async (method: string, params: Record<string, unknown>) => (calls.push([method, params]), answers[method]?.(params) ?? {}) } as never;
    const line = new CanvasLine((message) => said.push(message), () => 'mystic isn’t connected');
    return { calls, said, client, line };
  };
  const ask = { id: 'p1-1', method: 'POST', path: '/api', headers: [], body: bytes('hi') };
  const answer = { request: 'r1', status: 200, statusText: 'OK', headers: [], path: '/api', elsewhere: null };

  it('asks with its own handle, and passes on every piece in turn', async () => {
    const pieces = [{ body: '', more: true }, { body: btoa('two'), more: true }, { body: '', more: false }];
    const { calls, said, client, line } = setup({ 'canvases.request': () => ({ ...answer, body: btoa('one'), more: true }), 'canvases.read': () => pieces.shift() });
    line.use({ client, handle: 'mine' });
    await line.ask({ ...ask, handle: 'another' } as never);
    expect(calls[0]).toEqual(['canvases.request', { handle: 'mine', method: 'POST', path: '/api', headers: [], body: btoa('hi') }]);
    expect(said.map((m) => ('body' in m ? [m.type, text(m.body), m.more] : m.type))).toEqual([['answer', 'one', true], ['piece', 'two', true], ['piece', '', false]]);
  });

  it('says why while the computer is away, and when a request fails', async () => {
    const { said, client, line } = setup({ 'canvases.request': () => Promise.reject(new Error('The canvas doesn’t answer')) });
    await line.ask(ask);
    line.use({ client, handle: 'mine' });
    await line.ask(ask);
    await line.ask({ ...ask, body: new ArrayBuffer(3 * 1024 * 1024) });
    expect(said.map((m) => m.type === 'fail' && m.message)).toEqual(['mystic isn’t connected', 'The canvas doesn’t answer', 'That is too much to send to a canvas from a phone']);
  });

  it('ends on the computer what the page stopped waiting for', async () => {
    let reply!: (value: unknown) => void;
    const { calls, said, client, line } = setup({ 'canvases.request': () => ({ ...answer, body: '', more: true }), 'canvases.read': () => new Promise((resolve) => (reply = resolve)) });
    line.use({ client, handle: 'mine' });
    const done = line.ask(ask);
    await expect.poll(() => reply).toBeTruthy();
    line.clear();
    reply({ body: btoa('late'), more: true });
    await done;
    expect(calls.at(-1)).toEqual(['canvases.cancel', { handle: 'mine', request: 'r1' }]);
    expect(said.map((m) => m.type)).toEqual(['answer']);
  });

  it('reads only so many at once, and the rest after', async () => {
    const open: Array<() => void> = [];
    const { calls, client, line } = setup({ 'canvases.request': () => new Promise((resolve) => open.push(() => resolve({ ...answer, body: '', more: false }))) });
    line.use({ client, handle: 'mine' });
    const all = Array.from({ length: 40 }, (_, i) => line.ask({ ...ask, id: `p1-${i}` }));
    await expect.poll(() => calls.length).toBe(32);
    for (let i = 0; i < 40; i++) {
      await expect.poll(() => open.length).toBeGreaterThan(i);
      open[i]!();
    }
    await Promise.all(all);
    expect(calls.length).toBe(40);
  });
});
