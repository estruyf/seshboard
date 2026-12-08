import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { X } from 'lucide-react';
import { isPaused } from '@seshboard/protocol/client';
import { companionQuestions, peekOf } from '../../state/companions.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { useReducedMotion } from '../../lib/useMedia.ts';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { MOMENT_GAP_MS, motionMode } from './companionMotion.ts';
import { PEEK_CORNER, peekPlace, type PeekAnchor, type PeekPlace } from './peekPlace.ts';

/** When the peek last rose from below: a moment, so at most one every few minutes. */
let lastRise = Number.NEGATIVE_INFINITY;

/** Whether the peek for this question rises from below (Lively, and no rise in the last few minutes). */
function useRise(requestId: string | null): boolean {
  const mode = motionMode(usePreferences((s) => s.prefs.companionAnimations), useReducedMotion());
  const [rise, setRise] = useState(false);
  useLayoutEffect(() => {
    if (!requestId || mode !== 'lively' || Date.now() - lastRise < MOMENT_GAP_MS) return setRise(false);
    lastRise = Date.now();
    setRise(true);
    const done = setTimeout(() => setRise(false), 600);
    return () => clearTimeout(done);
  }, [requestId]);
  return rise;
}

/** Whether this window has the focus, following it. */
function useWindowFocused(): boolean {
  const [focused, setFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const on = () => setFocused(true);
    const off = () => setFocused(false);
    window.addEventListener('focus', on);
    window.addEventListener('blur', off);
    return () => (window.removeEventListener('focus', on), window.removeEventListener('blur', off));
  }, []);
  return focused;
}

/**
 * Where the peek sits: just above the message box's area (its notices, actions, the box and its tray) in the view
 * furthest right, at the box's right edge, peeking up from it, so it never covers any of them; where there is no message
 * box that shows (Settings, Sync, Activity, Home), the window's bottom right corner. Always the whole peek inside the window (`peekPlace`): a box scrolled away, in a
 * hidden pane, or a short or narrow window never cuts its bubble off.
 */
function usePlace(shown: boolean, peekRef: RefObject<HTMLDivElement | null>): PeekPlace {
  const [place, setPlace] = useState<PeekPlace>(PEEK_CORNER);
  useEffect(() => {
    if (!shown) return;
    const measure = () => {
      // Only boxes that show: a hidden split pane keeps its layout under visibility: hidden, and a view under Settings or
      // reading mode stays on screen, inert, behind it (`covered`).
      const anchors: PeekAnchor[] = [...document.querySelectorAll<HTMLElement>('[data-composer-root]')]
        .filter((el) => el.checkVisibility?.({ visibilityProperty: true }) ?? true)
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, areaTop: (el.closest('[data-composer-area]') ?? el).getBoundingClientRect().top, covered: !!el.closest('[inert]') };
        });
      const peek = peekRef.current;
      const next = peekPlace(anchors, { width: window.innerWidth, height: window.innerHeight }, { width: peek?.offsetWidth ?? 0, height: peek?.offsetHeight ?? 0 });
      setPlace((p) => (p.right === next.right && p.bottom === next.bottom ? p : next));
    };
    measure();
    // The box grows with what you type and moves with panes and the window, and the bubble with its question: follow
    // them while the peek shows.
    const timer = setInterval(measure, 400);
    const sized = new ResizeObserver(measure);
    if (peekRef.current) sized.observe(peekRef.current);
    window.addEventListener('resize', measure);
    return () => (clearInterval(timer), sized.disconnect(), window.removeEventListener('resize', measure));
  }, [shown]);
  return place;
}

/**
 * The corner peek (#424): when a companion moves to a question and its page isn't open, its 64px body peeks up from the
 * message box's top right edge (all of it; the window's corner without a box), with a bubble holding the question's first three lines and Show the
 * question. A click opens the session the question is in; the x or Escape hides it until the next question. One at a
 * time, the oldest, with "+2" for the others. Never while the window isn't focused, under Do not disturb, or when
 * Attention gives questions no banner (Quiet and Pull): the sidebar's badge is enough then.
 */
export function CompanionPeek() {
  const companions = useCompanions((s) => s.companions);
  const permissions = useHosts((s) => s.permissions);
  const openSessionId = useSessions((s) => s.selectedId);
  const quiet = usePreferences((s) => isPaused(s.prefs.notificationsPausedUntil, Date.now()) || !s.prefs.attention.byState.question.banner);
  const focused = useWindowFocused();
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const questions = useMemo(() => companionQuestions(companions, permissions.values()), [companions, permissions]);
  const peek = peekOf(questions, { openSessionId, companions, quiet, focused, dismissed });
  const companion = peek ? (companions.find((c) => c.id === peek.question.companionId) ?? null) : null;
  const hide = () => peek && setDismissed((d) => new Set(d).add(peek.question.requestId));

  useEffect(() => {
    if (!peek) return;
    const onKey = (event: KeyboardEvent) => {
      // Only when nothing else holds the focus that wants Escape (a dialog, a menu, the message box stops Claude).
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return;
      const active = document.activeElement;
      if (active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT')) return;
      hide();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const peekRef = useRef<HTMLDivElement>(null);
  const place = usePlace(!!peek, peekRef);
  const rise = useRise(peek?.question.requestId ?? null);
  if (!peek || !companion) return null;
  const open = () => {
    hide();
    useSessions.getState().select(peek.question.sessionId);
  };
  return (
    <div ref={peekRef} className="no-drag pointer-events-none fixed z-[60] flex max-w-[calc(100vw-16px)] items-end gap-2" style={{ right: place.right, bottom: place.bottom }} data-companion-peek={companion.name}>
      {/* The bubble wraps to three lines at most and shrinks in a narrow window; Show the question opens the whole of it. */}
      <div className="pointer-events-auto mb-3 flex max-w-72 min-w-0 shrink items-start gap-2 rounded-xl overlay px-3 py-2.5" role="status" aria-label={`${companion.name} has a question`}>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-meta text-muted">
            <span className="font-semibold text-text">{companion.name}</span> asks
            {peek.more > 0 && (
              <span className="rounded-full bg-text/10 px-1.5 text-meta text-text tabular-nums" data-companion-peek-more>
                +{peek.more}
              </span>
            )}
          </p>
          <p className="mt-0.5 line-clamp-3 text-ui text-text [overflow-wrap:anywhere]" data-companion-peek-text>
            {peek.question.text}
          </p>
          <button type="button" onClick={open} className="mt-1 text-ui text-link hover:underline" data-companion-peek-open>
            Show the question
          </button>
        </div>
        <button type="button" onClick={hide} aria-label="Hide" data-tooltip="Hide until the next question" className="-mt-0.5 -mr-1 rounded-md p-0.5 text-muted hover:bg-border/50 hover:text-text" data-companion-peek-hide>
          <X size={13} aria-hidden />
        </button>
      </div>
      {/* Its whole body: the rise starts inside the button, which clips it until it is up. */}
      <button type="button" onClick={open} className="pointer-events-auto flex h-16 shrink-0 items-start overflow-hidden" data-companion-peek-rise={rise || undefined} aria-label={`Show ${companion.name}'s question`} data-companion-peek-body>
        <CompanionAvatar companion={companion} state="question" size={64} labelled={false} loop className={rise ? 'companion-peek-rise' : ''} />
      </button>
    </div>
  );
}
