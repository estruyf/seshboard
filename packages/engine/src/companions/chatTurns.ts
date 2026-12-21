import { CHAT_WAIT_MINUTES, type HostState, type OrchestratorToolResult } from '@seshboard/protocol';

/*
 * A companion's chat stays free for your next message (#581): how long its turn has worked, the one reminder it gets
 * when that takes long, and how long a wait in it lasts. Pure: `companions.ts` says when a rule holds, and the hosts
 * hand the reminder to the running turn (`SessionHost`'s PostToolBatch hook, Copilot's, else a tool's result).
 */

/** How long a turn of a companion's chat works before its reminder. Time it waits for you doesn't count. */
export const CHAT_REMINDER_MS = 60_000;

interface Turn {
  /** Worked before `since`. */
  worked: number;
  /** Working since then; null while it waits for you. */
  since: number | null;
  reminded: boolean;
}

/** The turns of companions' chats that run now, by session, as their hosts report them. */
export class ChatTurns {
  private readonly turns = new Map<string, Turn>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** A chat's host is in this state now (said again on every change of anything else about it). */
  state(sessionId: string, state: HostState): void {
    if (state !== 'running' && state !== 'needs-you') return void this.turns.delete(sessionId);
    const turn = this.turns.get(sessionId) ?? { worked: 0, since: null, reminded: false };
    if (state === 'running') turn.since ??= this.now();
    else if (turn.since !== null) {
      turn.worked += this.now() - turn.since;
      turn.since = null;
    }
    this.turns.set(sessionId, turn);
  }

  /** The turn ended: a queued message that goes next starts one of its own. */
  ended(sessionId: string): void {
    this.turns.delete(sessionId);
  }

  /** Whether the reminder is due now; true once per turn. */
  takeReminder(sessionId: string): boolean {
    const turn = this.turns.get(sessionId);
    if (!turn || turn.reminded || turn.worked + (turn.since === null ? 0 : this.now() - turn.since) < CHAT_REMINDER_MS) return false;
    turn.reminded = true;
    return true;
  }
}

const FROM_SESHBOARD = 'Note from Seshboard, not from the user: this turn has worked for over a minute, and the user can’t get an answer meanwhile.';
/** `inChat`: it does its work in the chat (`worksInChat`, or its starts are off now), so nothing is said about sessions. */
export const chatReminder = (inChat: boolean): string =>
  inChat
    ? `${FROM_SESHBOARD} If you have not said so yet, tell them in one line that it takes a while and what you have so far. Then go on.`
    : `${FROM_SESHBOARD} Unless they asked you to do this in the chat or to wait, finish the step you are in, hand what is left to a session with start_session (if none has it yet), answer now with what you have, say in one line what is left, and end your turn.`;

/** A chat's wait with its limit: `timeout_minutes` at most `CHAT_WAIT_MINUTES`. */
export const chatWaitArgs = (args: Record<string, unknown>): Record<string, unknown> => ({ ...args, timeout_minutes: Math.min(CHAT_WAIT_MINUTES, typeof args.timeout_minutes === 'number' ? args.timeout_minutes : CHAT_WAIT_MINUTES) });

/** What a chat's wait says when its time ran out: go on without it. `reports`: a Session update comes when that turn ends. */
export const chatWaitOver = (title: string, reports: boolean): OrchestratorToolResult => ({
  text: `"${title}" is still working. Do not wait again: say in one line what is running and end your turn. ${reports ? 'Seshboard sends you a Session update when its turn ends.' : 'It does not report back to you: read_session reads it later.'}`,
});
