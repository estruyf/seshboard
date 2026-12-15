import { open, stat } from 'node:fs/promises';
import type { CopilotEvent } from './copilotEvents.ts';

/**
 * The events the transcript is made from (`CopilotConverter.push`, and `subagent.started` for a subagent's name). The
 * rest of `events.jsonl` is left unparsed: a permission request carries whole files before and after an edit, and in
 * a long session those lines are most of the file (one of 176 MB was 165 MB of them).
 */
export const TRANSCRIPT_EVENTS: ReadonlySet<string> = new Set([
  'session.binary_asset',
  'user.message',
  'assistant.reasoning',
  'assistant.message',
  'tool.execution_start',
  'tool.execution_complete',
  'exit_plan_mode.requested',
  'session.idle',
  'session.error',
  'abort',
  'session.shutdown',
  'session.resume',
  'session.compaction_complete',
  'session.warning',
  'subagent.started',
]);

/** How much of a line is looked at for its type before it is parsed or skipped. Copilot writes `type` first. */
const SNIFF_BYTES = 256;
const NEWLINE = 0x0a;
/** The type of a line, from its start, when it starts as Copilot writes it (`{"type":"…"`); null otherwise. */
const TYPE_AT_START = /^\s*\{\s*"type"\s*:\s*"([^"\\]{1,128})"/;

/**
 * Splits `events.jsonl` into lines as its bytes come, and parses only the lines whose type `keep` wants. A line's type
 * is read from its first bytes, so a skipped line is never decoded or parsed, however long. A line whose start doesn't
 * name its type (a format change) is parsed whole and kept or left by its parsed `type`. Bytes after the last newline
 * are a line still being written: `consumed` stops before them, and the next read starts there.
 */
export class EventLineScanner {
  readonly events: CopilotEvent[] = [];
  /** Bytes of whole lines seen so far, from where the scan started. */
  consumed = 0;
  /** The current line's first bytes, until its type is known. */
  private head: Buffer[] = [];
  private headLength = 0;
  /** Null: not decided yet. */
  private keeping: boolean | null = null;
  /** The current line's bytes, once it is kept. */
  private parts: Buffer[] = [];
  private lineLength = 0;

  constructor(private readonly keep: (type: string) => boolean = () => true) {}

  push(chunk: Buffer): void {
    let at = 0;
    while (at < chunk.length) {
      const newline = chunk.indexOf(NEWLINE, at);
      const end = newline < 0 ? chunk.length : newline;
      const piece = chunk.subarray(at, end);
      this.lineLength += piece.length;
      if (this.keeping === null) {
        this.head.push(piece);
        this.headLength += piece.length;
        if (this.headLength >= SNIFF_BYTES || newline >= 0) this.decide();
      } else if (this.keeping) this.parts.push(piece);
      if (newline < 0) return;
      this.endLine();
      at = newline + 1;
    }
  }

  private decide(): void {
    const head = Buffer.concat(this.head, this.headLength);
    this.head = [];
    this.headLength = 0;
    const type = TYPE_AT_START.exec(head.subarray(0, SNIFF_BYTES).toString('latin1'))?.[1];
    this.keeping = type === undefined || this.keep(type);
    if (this.keeping) this.parts.push(head);
  }

  private endLine(): void {
    if (this.keeping) {
      const line = Buffer.concat(this.parts).toString('utf8');
      if (line.trim()) {
        try {
          const event = JSON.parse(line) as CopilotEvent;
          if (event && typeof event.type === 'string' && this.keep(event.type)) this.events.push(event);
        } catch {
          // A format change: leave it out, as `parseEvents` does.
        }
      }
    }
    this.consumed += this.lineLength + 1;
    this.parts = [];
    this.lineLength = 0;
    this.keeping = null;
  }
}

const CHUNK_BYTES = 1024 * 1024;
/** Bytes just before where a read stopped, compared on the next read: different, the file was rewritten. */
const MARK_BYTES = 64;

interface Cached {
  mtime: number;
  size: number;
  /** Where the next read starts: the end of the last whole line. */
  end: number;
  /** The `MARK_BYTES` bytes before `end`. */
  mark: Buffer;
  events: CopilotEvent[];
}

/**
 * The transcript events of Copilot sessions, read from `events.jsonl` and kept per session (most recently read first,
 * up to `max`). Copilot only appends to the file, so a file that grew is read from where the last read stopped; one
 * that shrank, or whose bytes before that point changed (a rewind rewrites it), is read again whole.
 */
export class CopilotEventLog {
  private readonly cache = new Map<string, Cached>();

  constructor(
    private readonly keep: (type: string) => boolean = (type) => TRANSCRIPT_EVENTS.has(type),
    private readonly max = 16,
  ) {}

  /** The file's events; throws ENOENT when there is no file. */
  async read(path: string): Promise<CopilotEvent[]> {
    const info = await stat(path);
    const cached = this.cache.get(path);
    this.cache.delete(path);
    if (cached && cached.mtime === info.mtimeMs && cached.size === info.size) {
      this.remember(path, cached);
      return cached.events;
    }
    const handle = await open(path, 'r');
    try {
      const from = cached && info.size >= cached.end && (await sameBytes(handle, cached.end - cached.mark.length, cached.mark)) ? cached : null;
      const start = from?.end ?? 0;
      const scanner = new EventLineScanner(this.keep);
      const buffer = Buffer.alloc(CHUNK_BYTES);
      for (let position = start; position < info.size; ) {
        const { bytesRead } = await handle.read(buffer, 0, Math.min(CHUNK_BYTES, info.size - position), position);
        if (bytesRead === 0) break;
        scanner.push(buffer.subarray(0, bytesRead));
        position += bytesRead;
      }
      const end = start + scanner.consumed;
      const mark = Buffer.alloc(Math.min(MARK_BYTES, end));
      if (mark.length) await handle.read(mark, 0, mark.length, end - mark.length);
      // A copy: the cached list grows with later reads, and a caller may hold the one returned now.
      const events = from ? [...from.events, ...scanner.events] : scanner.events;
      this.remember(path, { mtime: info.mtimeMs, size: info.size, end, mark, events });
      return events;
    } finally {
      await handle.close();
    }
  }

  /** Drops a session's events (its file was deleted). */
  forget(path: string): void {
    this.cache.delete(path);
  }

  private remember(path: string, entry: Cached): void {
    this.cache.set(path, entry);
    for (const oldest of this.cache.keys()) {
      if (this.cache.size <= this.max) break;
      this.cache.delete(oldest);
    }
  }
}

async function sameBytes(handle: Awaited<ReturnType<typeof open>>, position: number, expected: Buffer): Promise<boolean> {
  if (position < 0) return false;
  const actual = Buffer.alloc(expected.length);
  const { bytesRead } = await handle.read(actual, 0, expected.length, position);
  return bytesRead === expected.length && actual.equals(expected);
}
