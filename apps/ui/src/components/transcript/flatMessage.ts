import { createContext, useContext } from 'react';

/**
 * Messages as rows of a team chat, in a companion's Detailed chat: the avatar, the name and the time are drawn around
 * them, so your own have no bubble and sit on the left, and a run of steps reads "Ran 2 commands · Show work".
 */
export const FlatMessage = createContext(false);

export const useFlatMessage = (): boolean => useContext(FlatMessage);

/**
 * The row of actions under a reply, hidden until it is hovered, with its space kept. In a companion's chat a message
 * with something under it (a question, its thread) shows them on the right of that instead, over no space. Without, they
 * show in the gap to the next message (`data-reply-row`, styles.css).
 */
export const REPLY_ROW =
  'group/reply-row -ml-1 mt-1 flex h-6 min-w-0 items-center gap-2 group-data-[message-followed]/detailed:z-10 group-data-[message-followed]/detailed:mt-0 group-data-[message-followed]/detailed:h-0 group-data-[message-followed]/detailed:items-start group-data-[message-followed]/detailed:justify-end';

/** The card your own messages have elsewhere, on the right. */
export const YOUR_BUBBLE = 'max-w-[80%] rounded-xl border border-border bg-card px-3.5 py-2.5';
