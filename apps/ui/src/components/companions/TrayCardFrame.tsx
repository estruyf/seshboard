import type { CSSProperties, MouseEvent, ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';

/*
 * A job's card in the tray (#424, board 17), as a whole a way into its thread: one button covers the card (its label
 * "Open thread: <title>"), and the card's own buttons (Allow, Commit…) sit above it, each its own focus stop. They are
 * siblings of that button, never inside it, so a click on one never opens the thread; their wrapper also stops the
 * click, in case a handler on the card is added later. No stores here, so tests render it.
 */

/** Stops a click on the card's own buttons from reaching the card. */
export const stopCardClick = (event: Pick<MouseEvent, 'stopPropagation'>): void => event.stopPropagation();

/**
 * Whether a click on a job card's frame in the overview opens its thread: not when it lands on (or in) one of its
 * buttons, links or fields, which do their own thing.
 */
export const opensFromFrame = (target: EventTarget | null): boolean => !(target as Partial<Element> | null)?.closest?.('button, a, [role="button"], input, textarea');

export function TrayCardFrame({
  title,
  onOpen,
  stripe,
  actions,
  children,
  className = '',
  style,
  data,
}: {
  title: string;
  onOpen(): void;
  /** Its lane stripe, on the card's left edge (absolutely placed). */
  stripe?: ReactNode;
  /** The card's own buttons, on the right. */
  actions?: ReactNode;
  /** What the card shows: its icon, title and line. Clicks go through it to the card's button. */
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  data?: Record<`data-${string}`, string | number | boolean | undefined>;
}) {
  return (
    <li style={style} className={`relative flex min-w-0 shrink-0 items-center gap-2 rounded-[10px] bg-bg py-1.5 pr-1.5 pl-3 ${className}`} {...data}>
      <button type="button" onClick={onOpen} aria-label={`Open thread: ${title}`} data-tooltip={title} className="absolute inset-0 cursor-pointer rounded-[10px] hover:bg-border/45" data-job-tray-open />
      {stripe && <span className="pointer-events-none">{stripe}</span>}
      <span className="pointer-events-none relative flex min-w-0 flex-1 items-center gap-2">{children}</span>
      {actions && (
        <span className="relative flex shrink-0 items-center" onClick={stopCardClick} data-job-tray-actions>
          {actions}
        </span>
      )}
      <ChevronRight size={14} aria-hidden className="pointer-events-none relative shrink-0 text-faint" data-job-tray-chevron />
    </li>
  );
}
