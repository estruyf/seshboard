import { create } from 'zustand';
import type { NewsMarks } from '@seshboard/protocol/client';

/*
 * The pill over a companion's Messages in Detailed, by the chat's row id: what you hid with its ×, where you have been
 * with it or its key, and whether there is anything to go to (for the palette). Window state, never saved, and never
 * what you have read: only reading a thread does that (`companionSeenStore.ts`).
 */
interface CompanionNewsState {
  hidden: Readonly<Record<string, NewsMarks>>;
  been: Readonly<Record<string, NewsMarks>>;
  /** How many messages have something for you. */
  count: Readonly<Record<string, number>>;
  hide(chat: string, marks: NewsMarks): void;
  went(chat: string, marks: NewsMarks): void;
  setCount(chat: string, count: number): void;
}

export const useCompanionNews = create<CompanionNewsState>()((set) => ({
  hidden: {},
  been: {},
  count: {},
  hide: (chat, marks) => set((s) => ({ hidden: { ...s.hidden, [chat]: marks } })),
  went: (chat, marks) => set((s) => ({ been: { ...s.been, [chat]: marks } })),
  setCount: (chat, count) => set((s) => ((s.count[chat] ?? 0) === count ? s : { count: { ...s.count, [chat]: count } })),
}));
