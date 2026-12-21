import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { CornerUpLeft } from 'lucide-react';
import { COMPANION_COLORS, isCompanionColor, type RemoteCompanionRelay, type ReplyTarget } from '@seshboard/protocol/remote-client';
import { REPLY_SWIPE, swipeReplies } from '../lib/companionReplies.ts';
import { startsEdgeSwipe } from '../lib/drawer.ts';
import { useReducedMotion } from '../lib/media.ts';
import { actionClass } from './messageActions.ts';
import { BoxFace, useDark, type BoxCompanion } from './CompanionParts.tsx';
import { LinkedText } from './LinkedText.tsx';

/*
 * Replies in a companion's chat on the phone (#424, board 10): the quote on a reply, the swipe that starts one and the
 * row of a reply sent to a session. The companion's colour only goes on the quote's bar.
 */

/** The companion's colour for its bars, in this mode (violet for one deleted since). */
function useBarColor(companion: BoxCompanion | null): string {
  const dark = useDark();
  return COMPANION_COLORS[companion && isCompanionColor(companion.color) ? companion.color : 'violet'][dark ? 'dark' : 'light'];
}

function JobLabel({ title }: { title: string }) {
  return (
    <span className="max-w-[12rem] min-w-0 truncate rounded bg-text/6 px-1.5 text-meta font-normal text-muted" data-reply-job={title}>
      {title}
    </span>
  );
}

/** The quote at the top of a reply: the bar, whose message and its job, then one line of it. A tap jumps to it. */
export function PhoneQuote({ to, companion, onJump, className = '' }: { to: ReplyTarget; companion: BoxCompanion | null; onJump: ((key: string) => void) | null; className?: string }) {
  const color = useBarColor(companion);
  const theirs = to.who === 'companion';
  const name = theirs ? (companion?.name ?? 'The companion') : 'You';
  const body = (
    <>
      <span aria-hidden className={`w-[3px] shrink-0 self-stretch rounded-full ${theirs ? '' : 'bg-faint'}`} style={theirs ? { background: color } : undefined} />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5 text-meta">
          {theirs && companion && <BoxFace companion={companion} state="default" size={16} />}
          <span className="shrink-0 font-semibold text-text">{name}</span>
          {to.job && <JobLabel title={to.job.title} />}
        </span>
        {to.excerpt && <span className="block truncate text-meta text-muted">{to.excerpt}</span>}
      </span>
    </>
  );
  const look = `flex w-full min-w-0 gap-2 rounded-lg bg-text/6 py-1.5 pr-2.5 pl-1.5 text-left ${className}`;
  if (!onJump)
    return (
      <span className={look} data-reply-quote={to.key ?? undefined}>
        {body}
      </span>
    );
  return (
    <button type="button" onClick={() => to.key !== null && onJump(to.key)} className={`${look} active:bg-selected pointer-fine:hover:bg-text/10`} aria-label={`Go to ${theirs ? `${name}'s` : 'your'} message: ${to.excerpt}`} data-reply-quote={to.key ?? undefined}>
      {body}
    </button>
  );
}

/**
 * A message you can swipe to the right to reply to it: it follows the finger up to `REPLY_SWIPE`, with the reply arrow
 * showing behind it, and letting go past it replies. Only with a finger; a drag that goes up or down is a scroll.
 */
export function SwipeToReply({ onReply, children }: { onReply: () => void; children: ReactNode }) {
  const [dx, setDx] = useState(0);
  const drag = useRef<{ x: number; y: number; axis: 'x' | 'y' | null; id: number } | null>(null);
  const reduced = useReducedMotion();
  const onPointerDown = (event: ReactPointerEvent) => {
    if (event.pointerType === 'mouse' || !event.isPrimary || startsEdgeSwipe(event.clientX)) return;
    drag.current = { x: event.clientX, y: event.clientY, axis: null, id: event.pointerId };
  };
  const onPointerMove = (event: ReactPointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    const x = event.clientX - d.x;
    const y = event.clientY - d.y;
    if (!d.axis && Math.hypot(x, y) > 8) d.axis = Math.abs(x) > Math.abs(y) && x > 0 ? 'x' : 'y';
    if (d.axis === 'x') setDx(Math.max(0, Math.min(REPLY_SWIPE + 16, x)));
  };
  const end = (event: ReactPointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (d && d.axis === 'x' && swipeReplies(event.clientX - d.x, event.clientY - d.y)) onReply();
    setDx(0);
  };
  return (
    <div className="relative touch-pan-y" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={end} onPointerCancel={end} data-swipe-reply>
      {dx > 0 && (
        <span aria-hidden className={`absolute top-1/2 left-0 flex size-7 -translate-y-1/2 items-center justify-center rounded-full ${dx >= REPLY_SWIPE ? 'bg-accent text-on-accent' : 'bg-text/6 text-muted'}`}>
          <CornerUpLeft className="size-4" />
        </span>
      )}
      <div style={{ transform: dx ? `translateX(${dx}px)` : undefined, transition: dx || reduced ? undefined : 'transform 150ms ease-out' }}>{children}</div>
    </div>
  );
}

/** Reply, under a message where Copy is: the way to reply without a swipe. */
export function ReplyButton({ onClick, compact = false }: { onClick: () => void; compact?: boolean }) {
  return (
    <button type="button" onClick={onClick} aria-label="Reply" className={`${actionClass(compact)} text-faint`} data-remote-reply>
      <CornerUpLeft className={compact ? 'size-4' : 'size-3.5'} aria-hidden />
      {!compact && 'Reply'}
    </button>
  );
}

/** A reply sent straight to one of its sessions: the quote of the update, then "You → Fix login redirect: …". */
export function PhoneRelayRow({ relay, companion, onJump, onOpen }: { relay: RemoteCompanionRelay; companion: BoxCompanion | null; onJump: ((key: string) => void) | null; onOpen: ((sessionId: string) => void) | null }) {
  return (
    <div className="flex justify-end" data-companion-relay={relay.sessionId}>
      <div className="ml-8 min-w-0 rounded-xl bg-text/6 px-3 py-2 sm:ml-16">
        {/* One from a thread's box quotes nothing. */}
        {relay.excerpt && <PhoneQuote to={{ key: relay.quoteKey, who: 'companion', job: null, excerpt: relay.excerpt }} companion={companion} onJump={onJump} className="mb-1.5" />}
        <p className="text-ui break-words text-muted">
          <span className="font-semibold text-text">You</span>
          {' → '}
          {onOpen ? (
            <button type="button" onClick={() => onOpen(relay.sessionId)} className="font-semibold text-text underline-offset-2 hover:underline">
              {relay.title}
            </button>
          ) : (
            <span className="font-semibold text-text">{relay.title}</span>
          )}
          {': '}
          <span className="whitespace-pre-wrap text-text">
            <LinkedText text={relay.text} />
          </span>
        </p>
      </div>
    </div>
  );
}
