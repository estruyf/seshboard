import { Duplex } from 'node:stream';
import { AgentPageInput, type AgentPageLine } from '@seshboard/protocol';
import { lineReader } from './terminalStream.ts';

/** The next line about the page a session's agent has open: one newer than `after`, or the same `at` when nothing changed for a while. */
export type NextAgentPage = (after: number) => Promise<{ at: number; line: AgentPageLine }>;

/**
 * The page a session's agent has open here, live, for the computer that watches it (#551). The next picture is asked for
 * only when the reader took the last one, so a slow connection skips pictures and never runs behind. What that computer
 * does in the page goes to `input`, one after the other; `say` tells it something between the pictures.
 */
export function agentPageStream(next: NextAgentPage, input: (input: AgentPageInput) => Promise<void> | void): { stream: Duplex; say(line: AgentPageLine): void } {
  const read = lineReader();
  let at = 0;
  let asking = false;
  const say = (line: AgentPageLine) => !stream.destroyed && stream.push(`${JSON.stringify(line)}\n`);
  const ask = async () => {
    asking = true;
    try {
      for (;;) {
        const { at: now, line } = await next(at);
        if (stream.destroyed) return;
        if (now === at) continue;
        at = now;
        asking = false;
        return void say(line);
      }
    } catch (error) {
      stream.destroy(error as Error);
    }
  };
  const take = async (chunk: Buffer) => {
    for (const line of read(chunk)) {
      // Ended while the one before it was done: a take over now would never be given back.
      if (stream.destroyed) return;
      const asked = AgentPageInput.safeParse(line);
      // Its own words: zod's would repeat what was typed.
      if (!asked.success) throw new Error('That computer sent something this version doesn’t know');
      await input(asked.data);
    }
  };
  const stream = new Duplex({
    read() {
      if (!asking) void ask();
    },
    write: (chunk: Buffer, _encoding, done) => void take(chunk).then(() => done(), done),
  });
  return { stream, say };
}
