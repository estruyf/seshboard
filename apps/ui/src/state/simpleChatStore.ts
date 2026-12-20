import { create } from 'zustand';

/*
 * Simple chat in this window: the plain sessions you turned it on for (⋯ › Simple chat, kept across restarts; a
 * companion's is its Chat style setting), and the companion chats you switched to Detailed for this visit
 * (⋯ › Show details), which go back once you leave them.
 */

const KEY = 'seshboard.simpleChat.sessions';
/** How many sessions to remember: the oldest go first. */
const MAX_SESSIONS = 500;

function read(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

interface SimpleChatState {
  /** Plain sessions in Simple chat, by session id (a paired computer's: its row id). */
  sessions: ReadonlySet<string>;
  /** Companion chats shown in Detailed for this visit. */
  detailed: ReadonlySet<string>;
  setSession(sessionId: string, on: boolean): void;
  setDetailed(sessionId: string, on: boolean): void;
}

const withOut = (set: ReadonlySet<string>, id: string, on: boolean): ReadonlySet<string> => {
  if (set.has(id) === on) return set;
  const next = new Set(set);
  if (on) next.add(id);
  else next.delete(id);
  return next;
};

export const useSimpleChat = create<SimpleChatState>()((set) => ({
  sessions: new Set(read()),
  detailed: new Set(),
  setSession: (sessionId, on) =>
    set((s) => {
      const sessions = withOut(s.sessions, sessionId, on);
      try {
        localStorage.setItem(KEY, JSON.stringify([...sessions].slice(-MAX_SESSIONS)));
      } catch {
        // Full or unavailable: it holds for this window only.
      }
      return { sessions };
    }),
  setDetailed: (sessionId, on) => set((s) => ({ detailed: withOut(s.detailed, sessionId, on) })),
}));
