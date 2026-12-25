import type { Duplex } from 'node:stream';
import { setImmediate, setTimeout as delay } from 'node:timers/promises';
import { RpcError, TerminalOutput, type Contract, type HandlerContext, type RemoteStreamRequest, type TerminalInfo } from '@seshboard/protocol';
import { parseRemoteKey, remoteSessionKey } from '../orchestrator/remoteStart.ts';
import { MAX_WAITING, readLines, terminalLine } from './terminalStream.ts';

type Viewer = Pick<HandlerContext<Contract>, 'emit' | 'onDispose'>;

/** A window that shows a terminal there. `stream` is null while it is being opened (again). */
interface View {
  stream: Duplex | null;
  closed: boolean;
  /** Ends the wait before the next try. */
  wake?: () => void;
  /** Something was typed and nothing came back since, so a cut now can have lost it. */
  typed: boolean;
}

export interface ComputerTerminalsOptions {
  /** A stream to that computer. Rejects with its reason. */
  open(computerId: string, request: RemoteStreamRequest): Promise<Duplex>;
  /** How long to wait before a stream that was cut off is opened again (default 2 s). */
  retryMs?: number;
}

/** How long to wait after each `MAX_WAITING` characters: a computer that never stops sending can't flood the window, and what waits there turns into the recent output. */
const PAUSE_MS = 50;

/** That computer said no for good: the terminal was closed, its session left the list, or Full access is gone. */
const ENDED = new Set(['NOT_FOUND', 'FORBIDDEN', 'INVALID_PARAMS']);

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
export class ComputerTerminals {
  private readonly views = new Map<Viewer, Map<string, View>>();

  constructor(private readonly options: ComputerTerminalsOptions) {}

  async attach(key: string, viewer: Viewer): Promise<{ info: TerminalInfo; replay: string }> {
    this.detach(key, viewer);
    let shown = this.views.get(viewer);
    if (!shown) {
      this.views.set(viewer, (shown = new Map()));
      viewer.onDispose(() => {
        for (const view of this.views.get(viewer)?.values() ?? []) close(view);
        this.views.delete(viewer);
      });
    }
    const view: View = { stream: null, closed: false, typed: false };
    shown.set(key, view);
    try {
      return await this.connect(key, view, viewer);
    } catch (error) {
      if (!view.closed && !(error instanceof RpcError && ENDED.has(error.code))) {
        void this.reopen(key, view, viewer);
        throw error instanceof RpcError ? error : new RpcError('UNAVAILABLE', 'Couldn’t reach this terminal');
      }
      if (shown.get(key) === view) shown.delete(key);
      throw error;
    }
  }

  detach(key: string, viewer: Viewer): void {
    const shown = this.views.get(viewer);
    const view = shown?.get(key);
    if (!view) return;
    shown!.delete(key);
    close(view);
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

  /** Ends the views of a computer that was removed here. */
  end(computerId: string): void {
    for (const [viewer, shown] of this.views) for (const key of [...shown.keys()]) if (parseRemoteKey(key)?.computerId === computerId) this.detach(key, viewer);
  }

  /** That computer can be asked again (it is back, or gives Full access): the views that wait try now. */
  retry(computerId: string): void {
    for (const shown of this.views.values()) for (const [key, view] of shown) if (parseRemoteKey(key)?.computerId === computerId) view.wake?.();
  }

  stop(): void {
    for (const shown of this.views.values()) for (const view of shown.values()) close(view);
    this.views.clear();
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
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, this.options.retryMs ?? 2_000);
        timer.unref();
        view.wake = () => (clearTimeout(timer), resolve());
      });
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

function close(view: View): void {
  view.closed = true;
  view.wake?.();
  view.stream?.destroy();
  view.stream = null;
}
