import { create } from 'zustand';
import type { ThreadNav } from '../components/companions/threadNav.ts';

/*
 * The job thread open beside a companion's overview (#424, board 14), by the chat's session id. Window state, never
 * saved; back and forward (`navHistoryStore`) step through the threads you opened, as places of their own.
 */
export interface CompanionThreadState {
  /** The open thread's job (its session id), by the companion chat's session id. */
  open: Readonly<Record<string, string>>;
  /**
   * Opens a job's thread (null closes it). `nav`: the run through a tray state that previous, next and Done move through
   * (`threadNav.ts`); without it, a thread opened anew starts a run from its job's state, and one opened again keeps it.
   */
  setThread(chatSessionId: string, job: string | null, nav?: ThreadNav): void;
  /** The open thread's run through its tray state, by the chat's session id, once it started one. */
  nav: Readonly<Record<string, ThreadNav>>;
  /** When each job's newest report came, as the chat's overview reads it, by the chat's session id (the panel's NEW). */
  newsAt: Readonly<Record<string, Readonly<Record<string, number>>>>;
  setNewsAt(chatSessionId: string, newsAt: ReadonlyMap<string, number | null>): void;
  /**
   * The job whose question card takes focus when its thread shows, by the chat's session id: set by the clicks that
   * open a thread at its question (Needs you, Waiting for you, a chip, the card's Answer), cleared once the card has it.
   */
  askFocus: Readonly<Record<string, string>>;
  /** Opens a job's thread with its question card in view and focused. */
  openAtQuestion(chatSessionId: string, job: string): void;
  clearAskFocus(chatSessionId: string): void;
}

export const useCompanionThread = create<CompanionThreadState>()((set) => ({
  open: {},
  nav: {},
  setThread: (chatSessionId, job, nav) =>
    set((s) => {
      const same = (s.open[chatSessionId] ?? null) === job;
      if (same && !nav) return s;
      const open = { ...s.open };
      if (job) open[chatSessionId] = job;
      else delete open[chatSessionId];
      // A thread opened from anywhere but its own previous, next or Done starts a new run.
      const navs = { ...s.nav };
      if (nav && job) navs[chatSessionId] = nav;
      else if (!same) delete navs[chatSessionId];
      return { open, nav: navs };
    }),
  newsAt: {},
  setNewsAt: (chatSessionId, newsAt) =>
    set((s) => {
      const next: Record<string, number> = {};
      for (const [job, at] of newsAt) if (at !== null) next[job] = at;
      if (JSON.stringify(s.newsAt[chatSessionId] ?? {}) === JSON.stringify(next)) return s;
      return { newsAt: { ...s.newsAt, [chatSessionId]: next } };
    }),
  askFocus: {},
  openAtQuestion: (chatSessionId, job) =>
    set((s) => {
      const navs = { ...s.nav };
      if (s.open[chatSessionId] !== job) delete navs[chatSessionId];
      return { open: { ...s.open, [chatSessionId]: job }, askFocus: { ...s.askFocus, [chatSessionId]: job }, nav: navs };
    }),
  clearAskFocus: (chatSessionId) =>
    set((s) => {
      if (!(chatSessionId in s.askFocus)) return s;
      const askFocus = { ...s.askFocus };
      delete askFocus[chatSessionId];
      return { askFocus };
    }),
}));

/** Stores a thread's run (`threadNav.ts`) without opening anything: once, when a thread opens anew. */
export function keepThreadNav(chatSessionId: string, job: string, nav: ThreadNav): void {
  if (useCompanionThread.getState().open[chatSessionId] === job) useCompanionThread.getState().setThread(chatSessionId, job, nav);
}

/** The job whose thread is open beside this chat, or null. */
export const openThreadOf = (chatSessionId: string | null): string | null => (chatSessionId ? (useCompanionThread.getState().open[chatSessionId] ?? null) : null);
