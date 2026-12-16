import { REMOTE_FEATURE_ARCHIVED, REMOTE_FEATURE_COMPANION_CHATS } from './remoteConstants.ts';

/*
 * How a companion's chat on another computer opens (#424), here and on the phone. A computer reads a session or takes a
 * message for it only while its list has it. One with `REMOTE_FEATURE_COMPANION_CHATS` always lists its companions'
 * chats; an older one leaves a chat idle past its archive days in Done, out of the list, and it opens only once it is
 * reopened there. Plain TypeScript, no zod.
 */

/**
 * What opening a session of that computer takes, when it is a companion's chat:
 * - `listed`: its list has it, so it opens;
 * - `reopen`: an older computer has it in Done: reopen it there (`session.setFlags` with `archived: false`), then it opens;
 * - `missing`: that computer can't give it: it is gone there, or the computer can't reopen it.
 * Null when no companion of that list has this chat: the session view's own rules apply.
 */
export type CompanionChatAccess = 'listed' | 'reopen' | 'missing';

export function companionChatAccess(
  list: { sessions: readonly { id: string }[]; companions?: readonly { sessionId: string | null }[] },
  sessionId: string,
  features: readonly string[],
): CompanionChatAccess | null {
  if (!list.companions?.some((c) => c.sessionId === sessionId)) return null;
  if (list.sessions.some((s) => s.id === sessionId)) return 'listed';
  // A computer that lists every chat would have it: it is gone there, not in Done.
  if (features.includes(REMOTE_FEATURE_COMPANION_CHATS)) return 'missing';
  return features.includes(REMOTE_FEATURE_ARCHIVED) ? 'reopen' : 'missing';
}
