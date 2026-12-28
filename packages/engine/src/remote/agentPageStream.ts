import { Duplex } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { AgentPageTaken, type AgentPageLine } from '@seshboard/protocol';
import { lineReader } from './terminalStream.ts';

/** The next line about the page a session's agent has open: one newer than `after`, or the same `at` when nothing changed for a while. */
export type NextAgentPage = (after: number) => Promise<{ at: number; line: AgentPageLine }>;

/** How many lines may be under way: one that arrives, and the next one behind it, so a slow answer doesn't halve the pace. */
const UNDER_WAY = 2;
/** The least time between two lines. */
const FRAME_MS = 100;

/**
 * The page a session's agent has open here, live, for the computer that watches it (#551). The next picture is asked for
 * only when the reader said it has an earlier one (`AgentPageTaken`), so a slow connection skips pictures. That this
 * side could hand one on says little: the sockets and a tunnel hold seconds of them.
 */
export function agentPageStream(next: NextAgentPage): Duplex {
  const read = lineReader();
  let at = 0;
  let asking = false;
  let wanted = false;
  let underWay = 0;
  let sentAt = 0;
  const ask = async () => {
    if (asking || !wanted || underWay >= UNDER_WAY) return;
    asking = true;
    try {
      await delay(sentAt + FRAME_MS - Date.now(), undefined, { ref: false });
      if (stream.destroyed) return;
      for (;;) {
        const { at: now, line } = await next(at);
        if (stream.destroyed) return;
        if (now === at) continue;
        at = now;
        asking = wanted = false;
        underWay++;
        sentAt = Date.now();
        return void stream.push(`${JSON.stringify(line)}\n`);
      }
    } catch (error) {
      stream.destroy(error as Error);
    }
  };
  const stream = new Duplex({
    read() {
      wanted = true;
      void ask();
    },
    // Only looking: nothing else that computer sends is taken, and nothing reaches the page.
    write(chunk: Buffer, _encoding, done) {
      try {
        for (const line of read(chunk)) {
          if (!AgentPageTaken.safeParse(line).success) throw new Error('This stream takes nothing else');
          underWay = Math.max(0, underWay - 1);
        }
        done();
        void ask();
      } catch (error) {
        done(error as Error);
      }
    },
  });
  return stream;
}
