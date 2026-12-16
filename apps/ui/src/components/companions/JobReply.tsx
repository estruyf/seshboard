import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from 'react';
import { CornerUpLeft, X } from 'lucide-react';
import { JOB_LANES } from '@seshboard/protocol/client';
import { ariaKeysFor, matches as isShortcut } from '../../lib/shortcuts.ts';
import { Button } from '../ui/Button.tsx';

/*
 * Reply about a job from the overview: the Reply action on a job's card and echo, R on a focused card, and the chip over
 * the message box while the reply is written. No stores, so tests render it.
 */

/** A lane's light and dark values as CSS variables (styles.css picks one by the mode, under `data-lane`). */
export function laneVars(lane: number): CSSProperties {
  const { light, dark } = JOB_LANES[((lane % JOB_LANES.length) + JOB_LANES.length) % JOB_LANES.length]!;
  return { '--lane-light': light, '--lane-dark': dark } as CSSProperties;
}

/** How a card's Reply shows: invisible rather than removed, until the card is hovered or has focus. */
const REVEAL = 'pointer-events-none opacity-0 group-hover/job:pointer-events-auto group-hover/job:opacity-100 group-focus-within/job:pointer-events-auto group-focus-within/job:opacity-100';

/**
 * Reply on a job's card or echo: at its top right, over the edge so it never covers the state. Its parent is the
 * `group/job` frame around the card.
 */
export function JobReplyButton({ job, title, onReply }: { job: string; title: string; onReply(job: string): void }) {
  return (
    <div className={`absolute -top-4 right-2 z-10 flex items-center rounded-md border border-border bg-card px-0.5 shadow-sm ${REVEAL}`} data-job-reply-toolbar>
      <Button variant="quiet" size="sm" icon={<CornerUpLeft size={13} aria-hidden />} aria-label={`Reply about ${title}`} shortcut="companion.reply" onClick={() => onReply(job)} data-job-reply={job}>
        Reply
      </Button>
    </div>
  );
}

/** The keys a card announces for Reply. */
export const jobReplyKeys = () => ariaKeysFor('companion.reply');

/** R on a focused card or echo replies about its job, as its Reply button does. */
export function jobReplyKey(onReply: (job: string) => void, job: string) {
  return (event: ReactKeyboardEvent<HTMLElement>) => {
    if (!isShortcut(event.nativeEvent, 'companion.reply')) return;
    event.preventDefault();
    onReply(job);
  };
}

/** The chip over the message box: "↩ Reply about", the job's lane square and title, and × (Esc does the same). */
export function JobReplyChip({ job, title, lane, onCancel }: { job: string; title: string; lane: number; onCancel(): void }) {
  return (
    <div className="mb-2 flex min-w-0 items-center gap-1.5 rounded-lg bg-text/6 py-1 pr-1 pl-2 text-meta" style={laneVars(lane)} data-lane={lane} data-reply-strip="job" data-reply-strip-job={job} data-reply-route="companion">
      <CornerUpLeft size={12} aria-hidden className="shrink-0 text-muted" />
      <span className="shrink-0 text-muted">Reply about</span>
      <span aria-hidden className="lane-fill size-2 shrink-0 rounded-[2px]" data-reply-strip-lane />
      <span className="min-w-0 flex-1 truncate font-semibold text-text" data-reply-strip-title>
        {title}
      </span>
      <Button variant="quiet" size="sm" iconOnly icon={<X size={13} />} aria-label="Cancel reply" kbd="escape" onMouseDown={(e) => e.preventDefault()} onClick={onCancel} className="shrink-0" data-reply-cancel />
    </div>
  );
}
