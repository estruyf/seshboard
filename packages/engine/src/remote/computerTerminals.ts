import { setImmediate, setTimeout as delay } from 'node:timers/promises';
import { RpcError, TerminalOutput, type TerminalInfo } from '@seshboard/protocol';
import { parseRemoteKey, remoteSessionKey } from '../orchestrator/remoteStart.ts';
import { ENDED, StreamViews, type View, type Viewer } from './streamViews.ts';
import { MAX_WAITING, readLines, terminalLine } from './terminalStream.ts';

/** How long to wait after each `MAX_WAITING` characters: a computer that never stops sending can't flood the window, and what waits there turns into the recent output. */
const PAUSE_MS = 50;

/**
 * A terminal there as this computer's windows know it: `remote:<computer>:<terminal>`, of the session's row. Throws for
 * one without a session: here that means the window's own terminal, and what you type in that one stays on this computer.
 */
export function terminalHere(computerId: string, info: TerminalInfo): TerminalInfo {
  if (!info.sessionId) throw new RpcError('UNREADABLE', 'That computer sent a terminal that belongs to no session');
  return { ...info, id: remoteSessionKey(computerId, info.id), sessionId: remoteSessionKey(computerId, info.sessionId) };
}

/** A computer's list of terminals, without what `terminalHere` refuses. */
export const terminalsHere = (computerId: string, terminals: readonly TerminalInfo[]): TerminalInfo[] => terminals.filter((info) => info.sessionId).map((info) => terminalHere(computerId, info));

/**
 * The windows' views of terminals on other computers (#551). A window attaches with the same `terminal.*` requests as
 * to one here, by the id `terminalHere` gave it, over a stream of its own. A stream that is cut off is opened again
 * for as long as the window shows the terminal, which starts over with the recent output (`terminal.data`'s `replay`).
 * So is one that couldn't be opened at first: `attach` rejects with the reason, and the view goes on trying.
 */
export class ComputerTerminals extends StreamViews {
  async attach(key: string, viewer: Viewer): Promise<{ info: TerminalInfo; replay: string }> {
    const view = this.add(key, viewer);
    try {
      return await this.connect(key, view, viewer);
    } catch (error) {
      if (!view.closed && !(error instanceof RpcError && ENDED.has(error.code))) {
        void this.reopen(key, view, viewer);
        throw error instanceof RpcError ? error : new RpcError('UNAVAILABLE', 'Couldn’t reach this terminal');
      }
      if (this.views.get(viewer)?.get(key) === view) this.detach(key, viewer);
      throw error;
    }
  }

  /** Types into it. Rejects while it can't be reached. A connection that just dropped takes it until that shows (`terminal.notSent`). */
  write(key: string, viewer: Viewer, data: string): void {
    const view = this.views.get(viewer)?.get(key);
    if (!view?.stream) throw new RpcError('UNAVAILABLE', 'Not connected to this terminal');
    view.typed = true;
    view.stream.write(terminalLine({ write: data }));
  }

  resize(key: string, viewer: Viewer, cols: number, rows: number): void {
    this.views.get(viewer)?.get(key)?.stream?.write(terminalLine({ resize: { cols, rows } }));
  }

  /** Opens the stream; resolves with the recent output, and what follows goes to the window. */
  private async connect(key: string, view: View, viewer: Viewer): Promise<{ info: TerminalInfo; replay: string }> {
    const { computerId, sessionId: id } = parseRemoteKey(key)!;
    const stream = await this.options.open(computerId, { kind: 'terminal', id });
    if (view.closed) {
      stream.destroy();
      throw new RpcError('NOT_FOUND', 'This terminal is no longer shown');
    }
    view.stream = stream;
    const lines = readLines(stream);
    try {
      const { value } = await lines.next();
      const first = TerminalOutput.parse(value);
      if (!('replay' in first)) throw new Error('It did not start with the recent output');
      const info = terminalHere(computerId, first.info);
      void this.follow(key, view, viewer, lines);
      return { info, replay: first.replay };
    } catch {
      view.stream = null;
      stream.destroy();
      throw new RpcError('UNAVAILABLE', 'The connection to this terminal dropped');
    }
  }

  private async follow(key: string, view: View, viewer: Viewer, lines: AsyncGenerator<unknown>): Promise<void> {
    // The answer with the recent output goes first.
    await setImmediate();
    try {
      let sent = 0;
      for await (const line of lines) {
        const output = TerminalOutput.parse(line);
        if (view.closed) return;
        view.typed = false;
        viewer.emit('terminal.data', 'replay' in output ? { id: key, data: output.replay, replay: true } : { id: key, data: output.data });
        sent += 'replay' in output ? output.replay.length : output.data.length;
        if (sent < MAX_WAITING) continue;
        sent = 0;
        await delay(PAUSE_MS, undefined, { ref: false });
      }
    } catch {
      // Cut off, or a line this version can't read: it starts over below.
    }
    if (view.closed) return;
    if (view.typed) viewer.emit('terminal.notSent', { id: key });
    await this.reopen(key, view, viewer);
  }

  /** Tries again until it is open, that computer says no, or the window shows it no more. */
  private async reopen(key: string, view: View, viewer: Viewer): Promise<void> {
    view.stream?.destroy();
    view.stream = null;
    view.typed = false;
    while (!view.closed) {
      await this.pause(view);
      if (view.closed) return;
      try {
        const { replay } = await this.connect(key, view, viewer);
        return viewer.emit('terminal.data', { id: key, data: replay, replay: true });
      } catch (error) {
        if (error instanceof RpcError && ENDED.has(error.code)) return;
      }
    }
  }
}
