import { createContext, useContext } from 'react';

/**
 * Messages as rows of a team chat, in a companion's Detailed chat: the avatar, the name and the time are drawn around
 * them, so your own have no bubble and sit on the left, and a run of steps reads "Ran 2 commands · Show work".
 */
export const FlatMessage = createContext(false);

export const useFlatMessage = (): boolean => useContext(FlatMessage);

/**
 * The message whose actions are on its frame's toolbar, by its key: it draws no row of them under its text. A companion's
 * chat puts what a message led to right there ("Ran 2 commands · Show work", a question, its thread).
 */
export const FramedMessage = createContext<string | null>(null);

/** The row of actions under a reply, hidden until it is hovered, with its space kept (`data-reply-row`). */
export const REPLY_ROW = 'group/reply-row -ml-1 mt-1 flex h-6 min-w-0 items-center gap-2';

/** The card your own messages have elsewhere, on the right. */
export const YOUR_BUBBLE = 'max-w-[80%] rounded-xl border border-border bg-card px-3.5 py-2.5';
