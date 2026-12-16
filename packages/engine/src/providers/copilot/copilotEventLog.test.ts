import { appendFileSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CopilotEventLog, EventLineScanner, TRANSCRIPT_EVENTS } from './copilotEventLog.ts';
import { copilotMessages, parseEvents } from './copilotEvents.ts';

const line = (type: string, id: string, data: Record<string, unknown> = {}) => `${JSON.stringify({ type, id, data })}\n`;
const keep = (type: string) => TRANSCRIPT_EVENTS.has(type);

/** Feeds the text in chunks of `size` bytes. */
function scan(text: string, size: number): EventLineScanner {
  const scanner = new EventLineScanner(keep);
  const bytes = Buffer.from(text, 'utf8');
  for (let at = 0; at < bytes.length; at += size) scanner.push(bytes.subarray(at, at + size));
  return scanner;
}

describe('EventLineScanner', () => {
  const big = 'x'.repeat(5000);
  const text = [
    line('session.start', 's1', { context: { cwd: '/p' } }),
    line('user.message', 'u1', { content: 'héllo ✓' }),
    line('permission.requested', 'p1', { permissionRequest: { newFileContents: big } }),
    line('assistant.message', 'a1', { content: 'hi' }),
    // Not as Copilot writes it (type not first): parsed whole, kept by its type.
    `${JSON.stringify({ id: 'u2', type: 'user.message', data: { content: 'later' } })}\n`,
    `${JSON.stringify({ id: 'x1', type: 'permission.completed', data: {} })}\n`,
    'not json\n',
  ].join('');

  it('keeps the transcript events in order, whatever the chunk size', () => {
    for (const size of [1, 7, 64, 255, 256, 4096, 1 << 20]) {
      const scanner = scan(text, size);
      expect(scanner.events.map((e) => e.id), `chunks of ${size}`).toEqual(['u1', 'a1', 'u2']);
      expect(scanner.events[0]!.data?.content).toBe('héllo ✓');
      expect(scanner.consumed).toBe(Buffer.byteLength(text));
    }
  });

  it('gives the same transcript as parsing every line', () => {
    expect(copilotMessages(scan(text, 100).events)).toEqual(copilotMessages(parseEvents(text)));
  });

  it('stops before a line still being written', () => {
    const whole = line('user.message', 'u1', { content: 'a' });
    const scanner = scan(`${whole}{"type":"assistant.message","id":"a1"`, 3);
    expect(scanner.events.map((e) => e.id)).toEqual(['u1']);
    expect(scanner.consumed).toBe(Buffer.byteLength(whole));
  });
});

describe('CopilotEventLog', () => {
  let dir: string;
  let path: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'copilot-log-'));
    path = resolve(dir, 'events.jsonl');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('reads only what was appended, and again whole after a rewrite', async () => {
    const log = new CopilotEventLog();
    writeFileSync(path, line('user.message', 'u1', { content: 'a' }) + line('permission.requested', 'p1'));
    expect((await log.read(path)).map((e) => e.id)).toEqual(['u1']);

    // A line still being written is read once it is whole.
    const next = line('assistant.message', 'a1', { content: 'b' });
    appendFileSync(path, next.slice(0, 10));
    expect((await log.read(path)).map((e) => e.id)).toEqual(['u1']);
    appendFileSync(path, next.slice(10));
    const grown = await log.read(path);
    expect(grown.map((e) => e.id)).toEqual(['u1', 'a1']);
    // Unchanged: the same list, not read again.
    expect(await log.read(path)).toBe(grown);

    // A rewind truncates the file and Copilot writes on from there.
    truncateSync(path, Buffer.byteLength(line('user.message', 'u1', { content: 'a' })));
    appendFileSync(path, line('user.message', 'u9', { content: 'c' }));
    expect((await log.read(path)).map((e) => e.id)).toEqual(['u1', 'u9']);

    // Rewritten from the start, longer than before: the bytes before the last read's end differ.
    writeFileSync(path, line('user.message', 'n1', { content: 'new' }) + line('user.message', 'n2', { content: 'newer' }) + line('user.message', 'n3', { content: 'newest' }));
    expect((await log.read(path)).map((e) => e.id)).toEqual(['n1', 'n2', 'n3']);
  });

  it('throws ENOENT for a missing file', async () => {
    await expect(new CopilotEventLog().read(resolve(dir, 'missing.jsonl'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('skips large lines quickly', async () => {
    // A cheap guard: 40 MB of permission requests between two messages.
    const blob = 'y'.repeat(2 * 1024 * 1024);
    const body = Array.from({ length: 20 }, (_, i) => line('permission.requested', `p${i}`, { permissionRequest: { newFileContents: blob } })).join('');
    writeFileSync(path, line('user.message', 'u1', { content: 'a' }) + body + line('assistant.message', 'a1', { content: 'b' }));
    const started = performance.now();
    expect((await new CopilotEventLog().read(path)).map((e) => e.id)).toEqual(['u1', 'a1']);
    expect(performance.now() - started).toBeLessThan(1500);
  });
});
