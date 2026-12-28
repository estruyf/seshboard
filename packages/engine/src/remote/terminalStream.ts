import { StringDecoder } from 'node:string_decoder';
import { Duplex, type Readable } from 'node:stream';
import { RpcError, TerminalInput, type TerminalInfo, type TerminalOutput } from '@seshboard/protocol';

/** The terminals of this computer's sessions, as a paired computer with Full access uses them (#551). */
export interface SharedTerminals {
  list(): readonly TerminalInfo[];
  /** A shell in the session's folder. */
  open(sessionId: string, cols: number, rows: number): Promise<TerminalInfo>;
  restart(id: string): Promise<TerminalInfo>;
  stop(id: string): Promise<unknown>;
  close(id: string): Promise<unknown>;
  /** What it printed lately. Throws once it was closed. */
  replay(id: string): { info: TerminalInfo; replay: string };
  /** Hears what it prints from now on, until the returned function is called. */
  watch(id: string, listener: (data: string) => void): () => void;
  write(id: string, data: string): void;
  resize(id: string, cols: number, rows: number): void;
}

/** Output kept for a reader that is behind; with more than this it gets the recent output instead. */
export const MAX_WAITING = 256_000;
/** The longest line of a stream: a paste of a million characters, or the recent output, as JSON with every character escaped. */
const MAX_LINE = 7_000_000;

/** A line of a terminal's stream: JSON, so text is never cut inside a character. */
export const terminalLine = (value: TerminalOutput | TerminalInput): string => `${JSON.stringify(value)}\n`;

/** A line of a terminal's stream that is too long, no JSON, or not what this version reads: it would come again. */
export class UnreadableLine extends Error {}

/** The JSON lines of a stream, or of one chunk after another (`lineReader`). Throws `UnreadableLine` on one that is too long or no JSON. */
export async function* readLines(stream: Readable): AsyncGenerator<unknown> {
  const read = lineReader();
  for await (const chunk of stream) yield* read(chunk as Buffer);
}

/** Reads the JSON lines in one chunk after another. */
export function lineReader(): (chunk: Buffer) => unknown[] {
  const decoder = new StringDecoder('utf8');
  let rest = '';
  return (chunk) => {
    // Only the new text is searched: a long line that comes in small pieces isn't read again for each one.
    const text = decoder.write(chunk);
    const end = text.lastIndexOf('\n');
    if (end === -1) {
      rest += text;
      if (rest.length > MAX_LINE) throw new UnreadableLine('A line of the terminal is too long');
      return [];
    }
    const lines = (rest + text.slice(0, end)).split('\n');
    rest = text.slice(end + 1);
    if (rest.length > MAX_LINE) throw new UnreadableLine('A line of the terminal is too long');
    return lines.map((line) => {
      try {
        return JSON.parse(line) as unknown;
      } catch {
        throw new UnreadableLine('A line of the terminal is no JSON');
      }
    });
  };
}

/**
 * One viewer of a terminal here, for the computer it is on: first what the terminal printed lately, then what follows,
 * and what is typed there comes in. A reader that can't keep up isn't sent everything late: it skips ahead to the
 * recent output (`replay` again). Ending it never ends the terminal.
 */
export function terminalStream(terminals: SharedTerminals, id: string): Duplex {
  const read = lineReader();
  let waiting = '';
  let behind = true;
  /** The reader takes more. */
  let wanted = false;
  let unwatch = () => {};
  const send = () => {
    if (!wanted || (!behind && !waiting)) return;
    // Reading the recent output can print what was still held back, which comes back here through `watch`.
    wanted = false;
    let output: TerminalOutput;
    try {
      output = behind ? terminals.replay(id) : { data: waiting };
    } catch (error) {
      return void stream.destroy(error as Error);
    }
    behind = false;
    waiting = '';
    wanted = stream.push(terminalLine(output));
  };
  const stream = new Duplex({
    read() {
      wanted = true;
      send();
    },
    write(chunk: Buffer, _encoding, done) {
      try {
        for (const line of read(chunk)) {
          const input = TerminalInput.parse(line);
          if ('write' in input) terminals.write(id, input.write);
          else terminals.resize(id, input.resize.cols, input.resize.rows);
        }
        done();
      } catch (error) {
        done(error as Error);
      }
    },
    destroy(error, done) {
      unwatch();
      done(error);
    },
  });
  unwatch = terminals.watch(id, (data) => {
    if (behind) return;
    waiting += data;
    if (waiting.length > MAX_WAITING) {
      behind = true;
      waiting = '';
    }
    send();
  });
  return stream;
}

/** What a computer is told about a terminal it can't have: closed, or of no session it sees. */
export const noTerminal = () => new RpcError('NOT_FOUND', 'This terminal is gone');
