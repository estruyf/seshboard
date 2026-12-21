/** Within this many px of the end counts as at the end of the conversation. */
export const AT_END_PX = 80;

type Scroller = Pick<HTMLElement, 'scrollTop' | 'scrollHeight' | 'clientHeight'>;

export const isAtEnd = (el: Scroller): boolean => el.scrollHeight - el.scrollTop - el.clientHeight < AT_END_PX;

/**
 * Whether the conversation was scrolled up since it was last left at `leftAt` (its `scrollTop` then). A scroll's event
 * comes a frame later, so what grows in between (an image that loads) would otherwise pull you back to the end.
 */
export const scrolledUp = (el: Scroller, leftAt: number): boolean => !isAtEnd(el) && el.scrollTop < leftAt - 1;
