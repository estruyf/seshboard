import { Duplex } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { ComputerPages } from './computerPages.ts';
import type { StreamViewsOptions, Viewer } from './streamViews.ts';

describe('ComputerPages', () => {
  it('leaves out where the pointer went while the connection is behind, and nothing else', async () => {
    const sent: string[] = [];
    let taken = () => {};
    // A connection that takes nothing until `taken`.
    const stream = new Duplex({ highWaterMark: 1, read() {}, write: (chunk: Buffer, _encoding, done) => (sent.push(...String(chunk).trim().split('\n')), void (taken = done)) });
    const pages = new ComputerPages({ open: async () => stream } as unknown as StreamViewsOptions);
    const viewer = { emit: () => {}, onDispose: () => {} } as unknown as Viewer;
    const key = 'remote:mac:s1';
    pages.watch(key, viewer);
    const at = { x: 0.5, y: 0.5, clicks: 1 };
    await vi.waitFor(() => pages.send(key, viewer, { mouse: 'move', ...at }));
    // Behind from here on.
    for (const mouse of ['move', 'down', 'drag', 'move', 'up'] as const) pages.send(key, viewer, { mouse, ...at });
    pages.send(key, viewer, { text: 'a' });
    for (let n = 0; n < 10; n++) await new Promise((resolve) => (taken(), setImmediate(resolve)));
    expect(sent.map((line) => JSON.parse(line).mouse ?? JSON.parse(line).text)).toEqual(['move', 'down', 'drag', 'up', 'a']);
    pages.stop();
  });
});
