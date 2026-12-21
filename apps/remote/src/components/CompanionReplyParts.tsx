import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { CornerUpLeft, X } from 'lucide-react';
import { COMPANION_COLORS, isCompanionColor, type RemoteCompanionRelay, type ReplyTarget } from '@seshboard/protocol/remote-client';
import { REPLY_SWIPE, swipeAxis, swipeReplies } from '../lib/companionReplies.ts';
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

/**
 * The quote at the top of a reply: the bar, whose message and its job, then one line of it. A tap jumps to it.
 * `onAccent`: inside your bubble in Simple chat, in the colours that read there, with up to two lines.
 */
export function PhoneQuote({ to, companion, onJump, onAccent = false, className = '' }: { to: ReplyTarget; companion: BoxCompanion | null; onJump: ((key: string) => void) | null; onAccent?: boolean; className?: string }) {
  const color = useBarColor(companion);
  const theirs = to.who === 'companion';
  const name = theirs ? (companion?.name ?? 'The companion') : 'You';
  const body = (
    <>
      <span aria-hidden className={`w-[3px] shrink-0 self-stretch rounded-full ${theirs ? '' : onAccent ? 'bg-on-accent/50' : 'bg-faint'}`} style={theirs ? { background: color } : undefined} />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5 text-meta">
          {theirs && companion && <BoxFace companion={companion} state="default" size={16} />}
          <span className={`font-semibold ${to.job ? 'shrink-0' : 'min-w-0 truncate'} ${onAccent ? '' : 'text-text'}`}>{name}</span>
          {to.job && <JobLabel title={to.job.title} />}
        </span>
        {to.excerpt && <span className={`text-meta ${onAccent ? 'line-clamp-2 [overflow-wrap:anywhere]' : 'block truncate text-muted'}`}>{to.excerpt}</span>}
      </span>
    </>
  );
  const look = `flex w-full min-w-0 gap-2 rounded-lg ${onAccent ? 'bg-on-accent/10' : 'bg-text/6'} py-1.5 pr-2.5 pl-1.5 text-left select-none ${className}`;
  if (!onJump)
    return (
      <span className={look} data-reply-quote={to.key ?? undefined}>
        {body}
      </span>
    );
  return (
    <button type="button" onClick={() => to.key !== null && onJump(to.key)} className={`${look} ${onAccent ? 'active:bg-on-accent/20 pointer-fine:hover:bg-on-accent/15' : 'active:bg-selected pointer-fine:hover:bg-text/10'}`} aria-label={`Go to ${theirs ? `${name}'s` : 'your'} message: ${to.excerpt}`} data-reply-quote={to.key ?? undefined}>
      {body}
    </button>
  );
}

/** Over the text in the message box in Simple chat: the message you reply to, and × to write a plain message after all. */
export function PhoneReplyStrip({ to, companion, onCancel, className = '' }: { to: ReplyTarget; companion: BoxCompanion | null; onCancel: () => void; className?: string }) {
  return (
    <div className={`flex min-w-0 items-center gap-1 ${className}`} role="group" aria-label={`Replying to ${to.who === 'you' ? 'yourself' : (companion?.name ?? 'the companion')}`} data-reply-strip={to.key ?? undefined}>
      <PhoneQuote to={to} companion={companion} onJump={null} className="flex-1" />
      <button type="button" onClick={onCancel} aria-label="Cancel reply" className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted active:bg-selected pointer-fine:size-7 pointer-fine:hover:bg-border/45" data-reply-cancel>
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}

/** Whether text is selected on the page. */
export const textSelected = (): boolean => window.getSelection()?.isCollapsed === false;

/** Whether a finger there moves something else: what scrolls sideways under it (code, a table), or the text you selected. */
function movesSomethingElse(target: EventTarget, inside: Element): boolean {
  if (textSelected()) return true;
  for (let el = target instanceof Element ? target : null; el && el !== inside; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
  }
  return false;
}

/**
 * A message you can swipe to the right to reply to it: it follows the finger up to `REPLY_SWIPE`, with the reply arrow
 * showing behind it, and letting go past it replies. Only with a finger; a drag that goes up or down is a scroll.
 * `bubble`: in Simple chat, where a finger that rests first selects text, and wide content in the bubble scrolls.
 */
export function SwipeToReply({ onReply, bubble = false, children }: { /** Null: it can't be replied to. */ onReply: (() => void) | null; bubble?: boolean; children: ReactNode }) {
  const [dx, setDx] = useState(0);
  const drag = useRef<{ x: number; y: number; axis: 'x' | 'y' | null; id: number; at: number } | null>(null);
  const reduced = useReducedMotion();
  const onPointerDown = (event: ReactPointerEvent) => {
    if (!onReply || event.pointerType === 'mouse' || !event.isPrimary || startsEdgeSwipe(event.clientX)) return;
    if (bubble && movesSomethingElse(event.target, event.currentTarget)) return;
    drag.current = { x: event.clientX, y: event.clientY, axis: null, id: event.pointerId, at: event.timeStamp };
  };
  const onPointerMove = (event: ReactPointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    const x = event.clientX - d.x;
    const y = event.clientY - d.y;
    d.axis ??= bubble && textSelected() ? 'y' : swipeAxis(x, y, bubble ? event.timeStamp - d.at : 0);
    if (d.axis === 'x') setDx(Math.max(0, Math.min(REPLY_SWIPE + 16, x)));
  };
  const end = (event: ReactPointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (d && d.axis === 'x' && swipeReplies(event.clientX - d.x, event.clientY - d.y)) onReply?.();
    setDx(0);
  };
  /** The browser took the finger over (a scroll, a system gesture): nothing was let go of. */
  const cancel = (event: ReactPointerEvent) => {
    if (!bubble) return end(event);
    drag.current = null;
    setDx(0);
  };
  return (
    <div className="relative touch-pan-y" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={end} onPointerCancel={cancel} data-swipe-reply>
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

/** A reply sent straight to one of its sessions, under your name: the quote of the update, then "→ Fix login redirect: …". */
export function PhoneRelayRow({ relay, companion, onJump, onOpen }: { relay: RemoteCompanionRelay; companion: BoxCompanion | null; onJump: ((key: string) => void) | null; onOpen: ((sessionId: string) => void) | null }) {
  return (
    <div data-companion-relay={relay.sessionId}>
      <div className="min-w-0">
        {/* One from a thread's box quotes nothing. */}
        {relay.excerpt && <PhoneQuote to={{ key: relay.quoteKey, who: 'companion', job: null, excerpt: relay.excerpt }} companion={companion} onJump={onJump} className="mb-1.5" />}
        <p className="text-ui break-words text-muted">
          {'→ '}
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
