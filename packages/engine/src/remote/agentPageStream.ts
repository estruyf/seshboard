import { Duplex } from 'node:stream';
import type { AgentPageLine } from '@seshboard/protocol';

/** The next line about the page a session's agent has open: one newer than `after`, or the same `at` when nothing changed for a while. */
export type NextAgentPage = (after: number) => Promise<{ at: number; line: AgentPageLine }>;

/**
 * The page a session's agent has open here, live, for the computer that watches it (#551). The next picture is asked for
 * only when the reader took the last one, so a slow connection skips pictures and never runs behind.
 */
export function agentPageStream(next: NextAgentPage): Duplex {
  let at = 0;
  let asking = false;
  const ask = async () => {
    asking = true;
    try {
      for (;;) {
        const { at: now, line } = await next(at);
        if (stream.destroyed) return;
        if (now === at) continue;
        at = now;
        asking = false;
        return void stream.push(`${JSON.stringify(line)}\n`);
      }
    } catch (error) {
      stream.destroy(error as Error);
    }
  };
  const stream = new Duplex({
    read() {
      if (!asking) void ask();
    },
    // Only looking: nothing that computer sends reaches the page.
    write: (_chunk, _encoding, done) => done(new Error('This stream takes nothing')),
  });
  return stream;
}
