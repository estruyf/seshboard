import type { RemoteConversation } from '@seshboard/protocol/client';

/** How many conversations stay in memory. shortcut: counts sessions, not size; cap by size if a window's memory grows from it. */
const KEPT = 8;
const kept = new Map<string, RemoteConversation>();

/** The conversation as you left it, to show at once when you open it again; null when it isn't kept. */
export const keptTranscript = (computerId: string, sessionId: string): RemoteConversation | null => kept.get(`${computerId}:${sessionId}`) ?? null;

/** Keeps the conversation you leave, and lets go of the one left longest ago. */
export function keepTranscript(computerId: string, sessionId: string, transcript: RemoteConversation): void {
  if (!transcript.messages.length) return;
  const key = `${computerId}:${sessionId}`;
  kept.delete(key);
  kept.set(key, transcript);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
}

/** That computer doesn't share the session any more. */
export const forgetTranscript = (computerId: string, sessionId: string): void => void kept.delete(`${computerId}:${sessionId}`);
