/**
 * The quiet buttons under a message (Copy, Read, Listen, Reply). `compact`: the icon alone, for a companion's chat on a
 * phone, where they share one line with the turn's time; each keeps its name for a screen reader.
 */
export const actionClass = (compact: boolean) => `flex shrink-0 items-center rounded-md text-meta hover:bg-border/50 hover:text-text ${compact ? 'size-9 justify-center' : 'min-h-8 w-fit gap-1 px-1.5 pointer-fine:min-h-6'}`;
