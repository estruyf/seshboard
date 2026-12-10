import { create } from 'zustand';

/*
 * The job thread open beside a companion's overview (#424, board 14), by the chat's session id. Window state, never
 * saved; back and forward (`navHistoryStore`) step through the threads you opened, as places of their own.
 */
export interface CompanionThreadState {
  /** The open thread's job (its session id), by the companion chat's session id. */
  open: Readonly<Record<string, string>>;
  setThread(chatSessionId: string, job: string | null): void;
  /** When each job's newest message came, as the chat's overview reads it, by the chat's session id (the panel's NEW). */
  lastAt: Readonly<Record<string, Readonly<Record<string, number>>>>;
  setLastAt(chatSessionId: string, lastAt: ReadonlyMap<string, number | null>): void;
}

export const useCompanionThread = create<CompanionThreadState>()((set) => ({
  open: {},
  setThread: (chatSessionId, job) =>
    set((s) => {
      if ((s.open[chatSessionId] ?? null) === job) return s;
      const open = { ...s.open };
      if (job) open[chatSessionId] = job;
      else delete open[chatSessionId];
      return { open };
    }),
  lastAt: {},
  setLastAt: (chatSessionId, lastAt) =>
    set((s) => {
      const next: Record<string, number> = {};
      for (const [job, at] of lastAt) if (at !== null) next[job] = at;
      if (JSON.stringify(s.lastAt[chatSessionId] ?? {}) === JSON.stringify(next)) return s;
      return { lastAt: { ...s.lastAt, [chatSessionId]: next } };
    }),
}));

/** The job whose thread is open beside this chat, or null. */
export const openThreadOf = (chatSessionId: string | null): string | null => (chatSessionId ? (useCompanionThread.getState().open[chatSessionId] ?? null) : null);
