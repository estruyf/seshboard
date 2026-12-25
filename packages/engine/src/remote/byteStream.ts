import { Duplex } from 'node:stream';
import type { WebSocket } from 'ws';
import { MAX_FRAME_TEXT, type NoiseSession } from '@seshboard/protocol';

/**
 * Raw bytes over a socket of its own between two paired computers (docs/remote-access.md, Streams): one per terminal
 * or forwarded connection, next to the socket the messages go over, so a large page can't hold those up. Each side's
 * first frame is JSON (what the stream is for, then the answer); every frame after it is bytes, and an empty frame
 * says that side has sent everything. A reader that is slow stops the socket, which slows the writer down.
 */
export class ByteStream extends Duplex {
  private opened = false;
  /** The other side sent its empty frame: closing after that is a normal end, before it the stream was cut off. */
  private ended = false;

  constructor(
    private readonly ws: WebSocket,
    private readonly session: NoiseSession,
    private readonly opening: { first(frame: Uint8Array): void; undecryptable?(reason: string): void },
  ) {
    super();
    // Whoever uses the stream hears of an error too; without this, one between two users would take the engine down.
    this.on('error', () => {});
    ws.on('message', (data, binary) => this.receive(data as Buffer, binary));
    ws.on('close', () => {
      if (!this.ended) return this.destroy(new Error('The connection to the other computer closed'));
      if (this.readableEnded) this.destroy();
      // What it sent before it closed is still being read.
      else this.once('end', () => this.destroy());
    });
  }

  /** This side's first frame, before any bytes. */
  sendFirst(value: unknown, sent?: () => void): void {
    this.ws.send(this.session.send.encrypt(new TextEncoder().encode(JSON.stringify(value))), () => sent?.());
  }

  private receive(data: Buffer, binary: boolean): void {
    if (this.destroyed) return;
    let bytes: Uint8Array;
    try {
      if (!binary) throw new Error('A frame was not binary');
      bytes = this.session.receive.decrypt(data);
    } catch (error) {
      this.opening.undecryptable?.((error as Error).message);
      return void this.destroy(error as Error);
    }
    if (!this.opened) {
      this.opened = true;
      return this.opening.first(bytes);
    }
    if (this.ended) return void this.destroy(new Error('The other computer sent more after its end'));
    if (bytes.length === 0) {
      this.ended = true;
      this.push(null);
    } else if (!this.push(bytes)) this.ws.pause();
  }

  override _read(): void {
    if (this.ws.isPaused) this.ws.resume();
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: (error?: Error | null) => void): void {
    for (let at = 0; at < chunk.length; at += MAX_FRAME_TEXT) this.transmit(chunk.subarray(at, at + MAX_FRAME_TEXT), at + MAX_FRAME_TEXT >= chunk.length ? done : undefined);
    if (chunk.length === 0) done();
  }

  override _final(done: (error?: Error | null) => void): void {
    this.transmit(new Uint8Array(0), done);
  }

  /** `done` once the frame left for the network, which is what slows a fast writer down. */
  private transmit(bytes: Uint8Array, done?: (error?: Error | null) => void): void {
    // An error after the other side ended isn't one: nobody reads this any more, and what it sent is still to be read.
    this.ws.send(this.session.send.encrypt(bytes), (error) => done?.(this.ended ? null : error));
  }

  override _destroy(error: Error | null, done: (error: Error | null) => void): void {
    // Everything was sent: let it arrive. Otherwise cut it off, so the other side doesn't take half for the whole.
    if (this.writableFinished) {
      this.ws.close();
      // A paused socket never reads the answer to that, and the other side would wait 30 seconds for the end.
      if (this.ws.isPaused) this.ws.resume();
    } else this.ws.terminate();
    done(error);
  }
}
