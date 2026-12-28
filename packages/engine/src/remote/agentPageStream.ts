import { Duplex } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { AgentPageInput, AgentPageTaken, type AgentPageLine } from '@seshboard/protocol';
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
 * side could hand one on says little: the sockets and a tunnel hold seconds of them. What that computer does in the page
 * goes to `input`, one after the other; `say` tells it something between the pictures, which it doesn't answer.
 */
export function agentPageStream(next: NextAgentPage, input: (input: AgentPageInput) => Promise<void> | void): { stream: Duplex; say(line: AgentPageLine): void } {
  const read = lineReader();
  let at = 0;
  let asking = false;
  let underWay = 0;
  let sentAt = 0;
  const say = (line: AgentPageLine) => !stream.destroyed && stream.push(`${JSON.stringify(line)}\n`);
  const ask = async () => {
    if (asking || underWay >= UNDER_WAY) return;
    asking = true;
    try {
      await delay(Math.min(FRAME_MS, Math.max(0, sentAt + FRAME_MS - Date.now())), undefined, { ref: false });
      if (stream.destroyed) return;
      for (;;) {
        const { at: now, line } = await next(at);
        if (stream.destroyed) return;
        if (now === at) continue;
        at = now;
        asking = false;
        underWay++;
        sentAt = Date.now();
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
      if (AgentPageTaken.safeParse(line).success) {
        underWay = Math.max(0, underWay - 1);
        void ask();
        continue;
      }
      const asked = AgentPageInput.safeParse(line);
      // Its own words: zod's would repeat what was typed.
      if (!asked.success) throw new Error('That computer sent something this version doesn’t know');
      await input(asked.data);
    }
  };
  const stream = new Duplex({
    read: () => void ask(),
    write: (chunk: Buffer, _encoding, done) => void take(chunk).then(() => done(), done),
  });
  return { stream, say };
}
