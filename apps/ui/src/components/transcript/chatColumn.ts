/*
 * The centred column a conversation is read in. A companion's own chat and its jobs' threads share it, here and on
 * another computer, so going from one to the other never changes the width of what you read.
 */

/** The column: its width, centred, and the room at its sides (`--chat-inset`, 24px unless a view sets it). */
export const CHAT_COLUMN = 'mx-auto w-full max-w-3xl px-[var(--chat-inset,1.5rem)]';

/** A virtualised row in the column: it is positioned, so it leaves the column's room itself. */
export const CHAT_COLUMN_ROW = 'absolute inset-x-[var(--chat-inset,1.5rem)]';

/** On the body of a companion's view: its chat and its threads keep less room at their sides in a narrow pane. */
export const COMPANION_CHAT_INSET = '[--chat-inset:1.5rem] @max-[560px]:[--chat-inset:0.75rem]';

/** On what scrolls in a companion's view: the scrollbar's room is always there, so a short thread and a long chat have the same column. */
export const COMPANION_SCROLL = '[scrollbar-gutter:stable]';
