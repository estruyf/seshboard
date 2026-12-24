import { setImmediate } from 'node:timers/promises';
import { RpcError, TerminalOutput, type TerminalInfo } from '@seshboard/protocol';
import { parseRemoteKey, remoteSessionKey } from '../orchestrator/remoteStart.ts';
import { ENDED, StreamViews, type View, type Viewer } from './streamViews.ts';
import { readLines, terminalLine } from './terminalStream.ts';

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
 */
export class ComputerTerminals extends StreamViews {
  async attach(key: string, viewer: Viewer): Promise<{ info: TerminalInfo; replay: string }> {
    const view = this.add(key, viewer);
    try {
      return await this.connect(key, view, viewer);
    } catch (error) {
      if (this.views.get(viewer)?.get(key) === view) this.detach(key, viewer);
      throw error;
    }
  }

  /** Types into it. Rejects while it can't be reached, so nothing is typed later than it was meant. */
  write(key: string, viewer: Viewer, data: string): void {
    const stream = this.views.get(viewer)?.get(key)?.stream;
    if (!stream) throw new RpcError('UNAVAILABLE', 'Not connected to this terminal');
    stream.write(terminalLine({ write: data }));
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
      for await (const line of lines) {
        const output = TerminalOutput.parse(line);
        if (view.closed) return;
        viewer.emit('terminal.data', 'replay' in output ? { id: key, data: output.replay, replay: true } : { id: key, data: output.data });
      }
    } catch {
      // Cut off, or a line this version can't read: it starts over below.
    }
    view.stream?.destroy();
    view.stream = null;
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
