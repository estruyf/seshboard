import { create } from 'zustand';

/*
 * What shows in a companion's chat in Detailed (#424, boards 22 to 24), by the chat's row id: the thread open beside
 * Messages (by the message it hangs off), a session's own conversation opened inside it, and the item open under
 * Waiting on you. Window state, never saved; back and forward (`navHistoryStore`) step through the threads you opened,
 * as places of their own. The tab itself is a preference (`companionTabs`).
 */
export interface CompanionThreadState {
  /** The open thread, by the key of its root (`ChatThread.root`). */
  open: Readonly<Record<string, string>>;
  /**
   * A session whose thread something asked for (Started by, Needs you, a chip): only the chat knows which thread holds
   * it, so the chat opens that one, scrolls to its latest message about the session, and clears this.
   */
  wanted: Readonly<Record<string, { job: string; ask: boolean }>>;
  /** The session whose own conversation shows inside the open thread. */
  session: Readonly<Record<string, string>>;
  /** The open thread fills the pane, over Messages. */
  full: Readonly<Record<string, boolean>>;
  /** The session whose question card takes focus once its thread shows, cleared once the card has it. */
  askFocus: Readonly<Record<string, string>>;
  /** The item to open under Waiting on you (`WaitingItem.key`), from Overview or the working line. */
  waiting: Readonly<Record<string, string>>;
  setThread(chat: string, root: string | null): void;
  /** Opens the thread that holds a session; `ask`: at what it asks you, its card focused. */
  want(chat: string, job: string, ask?: boolean): void;
  settle(chat: string): void;
  setSession(chat: string, job: string | null): void;
  setFull(chat: string, full: boolean): void;
  focusAsk(chat: string, job: string): void;
  clearAskFocus(chat: string): void;
  setWaiting(chat: string, key: string | null): void;
}

/** The record with `key` set, or without it; the same one when nothing changes, so nothing draws again. */
function put<V>(record: Readonly<Record<string, V>>, key: string, value: V | null): Readonly<Record<string, V>> {
  if ((record[key] ?? null) === value) return record;
  const next = { ...record };
  if (value === null) delete next[key];
  else next[key] = value;
  return next;
}

export const useCompanionThread = create<CompanionThreadState>()((set) => ({
  open: {},
  wanted: {},
  session: {},
  full: {},
  askFocus: {},
  waiting: {},
  setThread: (chat, root) =>
    set((s) => {
      if ((s.open[chat] ?? null) === root) return s;
      // Another thread starts on its own messages; closed, the next one opens beside Messages again.
      return { open: put(s.open, chat, root), session: put(s.session, chat, null), ...(root === null ? { full: put(s.full, chat, null) } : {}) };
    }),
  want: (chat, job, ask = false) => set((s) => ({ wanted: { ...s.wanted, [chat]: { job, ask } } })),
  settle: (chat) => set((s) => ({ wanted: put(s.wanted, chat, null) })),
  setSession: (chat, job) => set((s) => ({ session: put(s.session, chat, job) })),
  setFull: (chat, full) => set((s) => ({ full: put(s.full, chat, full || null) })),
  focusAsk: (chat, job) => set((s) => ({ askFocus: put(s.askFocus, chat, job) })),
  clearAskFocus: (chat) => set((s) => ({ askFocus: put(s.askFocus, chat, null) })),
  setWaiting: (chat, key) => set((s) => ({ waiting: put(s.waiting, chat, key) })),
}));

/** The root of the thread open in this chat, or null. */
export const openThreadOf = (chat: string | null): string | null => (chat ? (useCompanionThread.getState().open[chat] ?? null) : null);
