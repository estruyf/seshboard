import { setTimeout as delay } from 'node:timers/promises';
import { AgentPageLine, RpcError, type AgentPageInput } from '@seshboard/protocol';
import { parseRemoteKey } from '../orchestrator/remoteStart.ts';
import { peerLine } from './peerLine.ts';
import { ENDED, StreamViews, type View, type Viewer } from './streamViews.ts';
import { readLines, UnreadableLine } from './terminalStream.ts';

/** The least time between two pictures: a computer that never stops sending can't flood the window, and has to wait itself. */
const PAUSE_MS = 50;
/** A large picture waits longer: this many characters each millisecond, about what a terminal there may print. */
const PACE = 5_000;

const TAKEN = `${JSON.stringify({ taken: true })}\n`;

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
          const parsed = AgentPageLine.safeParse(line);
          if (!parsed.success) throw new UnreadableLine('A line of the page isn’t one this version reads');
          const said = parsed.data;
          if ('stopped' in said) tell({ stopped: peerLine(said.stopped, 1_000) });
          else if ('control' in said) tell({ control: said.control });
          else tell({ page: said.page && { ...said.page, url: peerLine(said.page.url, 4_096) } });
          // Before the pause, which would slow a far computer down: the next line isn't read until after it. Who has the
          // page comes between the pictures and is not one of them.
          if (!('control' in said)) stream.write(TAKEN);
          await delay(Math.max(PAUSE_MS, ('page' in said ? (said.page?.data.length ?? 0) : 0) / PACE), undefined, { ref: false });
        }
      } catch (error) {
        // A line this version can't read (from a newer Seshboard there) would come again after each start: the view ends.
        if (error instanceof UnreadableLine) refused = new RpcError('UNREADABLE', 'Update Seshboard to see this page live');
        // Anything else is a cut: it starts over below.
        else if (error instanceof RpcError) refused = error;
      }
      view.stream?.destroy();
      view.stream = null;
      if (view.closed) return;
      // That computer gave the page back to its agent with the stream.
      tell({ control: false });
      tell({ stopped: refused && peerLine(refused.message, 1_000) });
      if (refused && ENDED.has(refused.code)) return;
      await this.pause(view);
    }
  }
}
