import { useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { CornerUpLeft, X } from 'lucide-react';
import { COMPANION_COLORS, isCompanionColor, type RemoteCompanionRelay, type ReplyTarget } from '@seshboard/protocol/remote-client';
import { PHONE_CHIP_DOT, REPLY_SWIPE, swipeReplies, type PhoneJobChip, type PhoneReplyDraft } from '../lib/companionReplies.ts';
import { startsEdgeSwipe } from '../lib/drawer.ts';
import { useReducedMotion } from '../lib/media.ts';
import { BoxFace, useDark, type BoxCompanion } from './CompanionParts.tsx';

/*
 * Replies in a companion's chat on the phone (#424, board 10): the quote on a reply, the strip over the message box, the
 * job chips as a row that scrolls sideways, the swipe that starts a reply and the row of a reply sent to a session.
 * The companion's colour only goes on the quote's bar and the strip's bar.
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
      <span className={look} data-reply-quote={to.key}>
        {body}
      </span>
    );
  return (
    <button type="button" onClick={() => onJump(to.key)} className={`${look} active:bg-selected pointer-fine:hover:bg-text/10`} aria-label={`Go to ${theirs ? `${name}'s` : 'your'} message: ${to.excerpt}`} data-reply-quote={to.key}>
      {body}
    </button>
  );
}

/** The strip over the message box while you reply: who and which job, the excerpt, where it goes, and ×. */
export function PhoneReplyStrip({ draft, companion, onRoute, onCancel }: { draft: PhoneReplyDraft; companion: BoxCompanion; onRoute: ((route: PhoneReplyDraft['route']) => void) | null; onCancel: () => void }) {
  const color = useBarColor(companion);
  const who = draft.to.who === 'you' ? 'Replying to you' : `Replying to ${companion.name}`;
  return (
    <div className="mb-1 flex min-w-0 gap-2 rounded-lg bg-text/6 py-1.5 pr-1 pl-1.5" data-reply-strip={draft.to.key} data-reply-route={draft.route}>
      <span aria-hidden className="w-[3px] shrink-0 self-stretch rounded-full" style={{ background: color }} />
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-center gap-1.5 text-meta">
          <span className="shrink-0 font-semibold text-text">{who}</span>
          {draft.to.job && <JobLabel title={draft.to.job.title} />}
        </p>
        {draft.to.excerpt && <p className="truncate text-meta text-muted">{draft.to.excerpt}</p>}
        {draft.update && draft.to.job && onRoute && (
          <div role="radiogroup" aria-label="Send the reply" className="mt-1.5 inline-flex rounded-md bg-card p-0.5">
            {(['companion', 'session'] as const).map((route) => (
              <button
                key={route}
                type="button"
                role="radio"
                aria-checked={draft.route === route}
                onClick={() => onRoute(route)}
                className={`min-h-8 rounded px-2.5 text-ui pointer-fine:min-h-6 ${draft.route === route ? 'bg-selected font-medium text-text' : 'text-muted'}`}
                data-reply-route-option={route}
              >
                {route === 'companion' ? `To ${companion.name}` : 'To the session'}
              </button>
            ))}
          </div>
        )}
      </div>
      <button type="button" onClick={onCancel} aria-label="Cancel reply" className="flex size-8 shrink-0 items-center justify-center self-start rounded-md text-muted hover:bg-border/50 hover:text-text" data-reply-cancel>
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}

/** The job chips over the chat: All, then one per job, in a row that scrolls sideways. A tablist. */
export function PhoneJobChips({ chips, selected, onPick }: { chips: readonly PhoneJobChip[]; selected: string | null; onPick: (job: string | null) => void }) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  if (!chips.length) return null;
  const all: Array<PhoneJobChip | null> = [null, ...chips];
  const move = (from: number, e: KeyboardEvent<HTMLButtonElement>) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const to = (from + step + all.length) % all.length;
    onPick(all[to]?.sessionId ?? null);
    refs.current[to]?.focus();
  };
  return (
    <div className="border-b border-border bg-sidebar">
      <div role="tablist" aria-label="Show messages about" className="mx-auto flex w-full max-w-3xl gap-1.5 overflow-x-auto overscroll-x-contain px-3 py-2 [scrollbar-width:none] sm:px-6" data-job-chips>
        {all.map((chip, i) => {
          const on = (chip?.sessionId ?? null) === selected;
          return (
            <button
              key={chip?.sessionId ?? 'all'}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="tab"
              aria-selected={on}
              tabIndex={on ? 0 : -1}
              onClick={() => onPick(chip?.sessionId ?? null)}
              onKeyDown={(e) => move(i, e)}
              className={`flex min-h-8 max-w-[14rem] shrink-0 items-center gap-1.5 rounded-full px-3 text-ui ${on ? 'bg-selected font-medium text-text' : 'bg-text/6 text-muted'}`}
              data-job-chip={chip?.sessionId ?? 'all'}
            >
              <span className="min-w-0 truncate">{chip ? chip.title : 'All'}</span>
              {chip && <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${PHONE_CHIP_DOT[chip.status] ?? 'bg-faint'}`} />}
            </button>
          );
        })}
      </div>
    </div>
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
export function ReplyButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label="Reply" className="flex min-h-8 w-fit items-center gap-1 rounded-md px-1.5 text-meta text-faint hover:bg-border/50 hover:text-text pointer-fine:min-h-6" data-remote-reply>
      <CornerUpLeft className="size-3.5" aria-hidden />
      Reply
    </button>
  );
}

/** A reply sent straight to one of its sessions: the quote of the update, then "You → Fix login redirect: …". */
export function PhoneRelayRow({ relay, companion, onJump, onOpen }: { relay: RemoteCompanionRelay; companion: BoxCompanion | null; onJump: ((key: string) => void) | null; onOpen: ((sessionId: string) => void) | null }) {
  return (
    <div className="flex justify-end" data-companion-relay={relay.sessionId}>
      <div className="ml-8 min-w-0 rounded-xl bg-text/6 px-3 py-2 sm:ml-16">
        <PhoneQuote to={{ key: relay.quoteKey, who: 'companion', job: null, excerpt: relay.excerpt }} companion={companion} onJump={onJump} className="mb-1.5" />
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
          <span className="whitespace-pre-wrap text-text">{relay.text}</span>
        </p>
      </div>
    </div>
  );
}
