import { setTimeout as delay } from 'node:timers/promises';
import { AgentPageLine, RpcError, type AgentPageInput } from '@seshboard/protocol';
import { parseRemoteKey } from '../orchestrator/remoteStart.ts';
import { ENDED, StreamViews, type View, type Viewer } from './streamViews.ts';
import { readLines } from './terminalStream.ts';

/** The least time between two pictures: a computer that never stops sending can't flood the window, and has to wait itself. */
const PAUSE_MS = 50;

/**
 * The windows that watch the page an agent on another computer has open there (#551), by the session's
 * `remote:<computer>:<session>`. Each picture goes to the window as `computers.page`. A stream that is cut off is opened
 * again for as long as the window watches.
 */
export class ComputerPages extends StreamViews {
  watch(key: string, viewer: Viewer): void {
    void this.follow(key, this.add(key, viewer), viewer);
  }

  /** Takes the page over, gives it back or acts in it. Rejects while it can't be reached, so no click comes later than it was meant. */
  send(key: string, viewer: Viewer, input: AgentPageInput): void {
    const stream = this.views.get(viewer)?.get(key)?.stream;
    if (!stream) throw new RpcError('UNAVAILABLE', 'Not connected to this page');
    // Where the pointer went on the way is the first thing a slow connection can do without.
    if ('mouse' in input && input.mouse === 'move' && stream.writableNeedDrain) return;
    stream.write(`${JSON.stringify(input)}\n`);
  }

  private async follow(key: string, view: View, viewer: Viewer): Promise<void> {
    const { computerId, sessionId } = parseRemoteKey(key)!;
    const tell = (line: AgentPageLine | { stopped: null }) => viewer.emit('computers.page', { computerId, sessionId, line });
    while (!view.closed) {
      let refused: RpcError | null = null;
      try {
        const stream = await this.options.open(computerId, { kind: 'page', sessionId });
        if (view.closed) return void stream.destroy();
        view.stream = stream;
        for await (const line of readLines(stream)) {
          if (view.closed) return;
          tell(AgentPageLine.parse(line));
          await delay(PAUSE_MS, undefined, { ref: false });
        }
      } catch (error) {
        // Cut off, or a line this version can't read: it starts over below.
        if (error instanceof RpcError) refused = error;
      }
      view.stream?.destroy();
      view.stream = null;
      if (view.closed) return;
      // That computer gave the page back to its agent with the stream.
      tell({ control: false });
      tell({ stopped: refused?.message ?? null });
      if (refused && ENDED.has(refused.code)) return;
      await this.pause(view);
    }
  }
}
