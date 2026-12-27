import type { RemoteMessage } from '@seshboard/protocol/client';

/** A conversation on another computer as this window last showed it. */
export interface KeptTranscript {
  messages: RemoteMessage[];
  hasMore: boolean;
}

/** How many conversations stay in memory. shortcut: counts sessions, not size; cap by size if a window's memory grows from it. */
const KEPT = 8;
const kept = new Map<string, KeptTranscript>();

/** The conversation as you left it, to show at once when you open it again; null when it isn't kept. */
export const keptTranscript = (computerId: string, sessionId: string): KeptTranscript | null => kept.get(`${computerId}:${sessionId}`) ?? null;

/** Keeps the conversation you leave, and lets go of the one left longest ago. */
export function keepTranscript(computerId: string, sessionId: string, transcript: KeptTranscript): void {
  if (!transcript.messages.length) return;
  const key = `${computerId}:${sessionId}`;
  kept.delete(key);
  kept.set(key, transcript);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
}
