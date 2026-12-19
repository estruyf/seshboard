import type { MidTurnReply } from '@seshboard/protocol/client';

/** Claude's answers to messages sent while it worked: each session's own list, and all of them by the message they answer. */
export interface MidTurnReplyMap {
  sessions: ReadonlyMap<string, readonly MidTurnReply[]>;
  byMessage: ReadonlyMap<string, MidTurnReply>;
}

export const NO_REPLIES: MidTurnReplyMap = { sessions: new Map(), byMessage: new Map() };

/** A session's list replaced by a new one (it always comes whole); the other sessions' answers stay. */
export function withReplies(current: MidTurnReplyMap, sessionKey: string, replies: readonly MidTurnReply[]): MidTurnReplyMap {
  if (replies.length === 0 && !current.sessions.has(sessionKey)) return current;
  const sessions = new Map(current.sessions);
  if (replies.length) sessions.set(sessionKey, replies);
  else sessions.delete(sessionKey);
  return { sessions, byMessage: new Map([...sessions.values()].flatMap((list) => list.map((reply) => [reply.messageUuid, reply] as const))) };
}
