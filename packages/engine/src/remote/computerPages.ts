import { setTimeout as delay } from 'node:timers/promises';
import { AgentPageLine, RpcError } from '@seshboard/protocol';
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
      tell({ stopped: refused?.message ?? null });
      if (refused && ENDED.has(refused.code)) return;
      await this.pause(view);
    }
  }
}
