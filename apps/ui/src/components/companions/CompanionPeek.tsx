import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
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
 * furthest right, at the box's right edge, peeking up from it, so it never covers any of them; where there is no message box, the window's bottom right corner.
 */
function usePlace(shown: boolean): { right: number; bottom: number } {
  const [place, setPlace] = useState({ right: 24, bottom: 0 });
  useEffect(() => {
    if (!shown) return;
    const measure = () => {
      // The box of the view furthest right, and the area around it (its notices, actions and tray): the peek sits on
      // the area's top, at the box's right edge.
      const box = [...document.querySelectorAll<HTMLElement>('[data-composer-root]')].filter((el) => el.getBoundingClientRect().width > 0).sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)[0];
      const area = (box?.closest('[data-composer-area]') ?? box)?.getBoundingClientRect();
      const next = box && area ? { right: Math.max(8, Math.round(window.innerWidth - box.getBoundingClientRect().right)), bottom: Math.round(window.innerHeight - area.top) + 4 } : { right: 24, bottom: 0 };
      setPlace((p) => (p.right === next.right && p.bottom === next.bottom ? p : next));
    };
    measure();
    // The box grows with what you type and moves with panes and the window: follow it while the peek shows.
    const timer = setInterval(measure, 400);
    window.addEventListener('resize', measure);
    return () => (clearInterval(timer), window.removeEventListener('resize', measure));
  }, [shown]);
  return place;
}

/**
 * The corner peek (#424): when a companion moves to a question and its page isn't open, its 64px body peeks up from the
 * message box's top right edge (its top two thirds; the window's corner without a box), with a bubble holding the question's first line and Show the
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

  const place = usePlace(!!peek);
  const rise = useRise(peek?.question.requestId ?? null);
  if (!peek || !companion) return null;
  const open = () => {
    hide();
    useSessions.getState().select(peek.question.sessionId);
  };
  return (
    <div className="no-drag pointer-events-none fixed z-[60] flex items-end gap-2" style={{ right: place.right, bottom: place.bottom }} data-companion-peek={companion.name}>
      <div className="pointer-events-auto mb-3 flex max-w-72 min-w-0 items-start gap-2 rounded-xl overlay px-3 py-2.5" role="status" aria-label={`${companion.name} has a question`}>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-meta text-muted">
            <span className="font-semibold text-text">{companion.name}</span> asks
            {peek.more > 0 && (
              <span className="rounded-full bg-text/10 px-1.5 text-meta text-text tabular-nums" data-companion-peek-more>
                +{peek.more}
              </span>
            )}
          </p>
          <p className="mt-0.5 line-clamp-2 text-ui text-text [overflow-wrap:anywhere]" data-companion-peek-text>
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
      {/* Its body, the top two thirds up from the window's edge. */}
      <button type="button" onClick={open} className="pointer-events-auto flex h-[43px] items-start overflow-hidden" data-companion-peek-rise={rise || undefined} aria-label={`Show ${companion.name}'s question`} data-companion-peek-body>
        <CompanionAvatar companion={companion} state="question" size={64} labelled={false} loop className={rise ? 'companion-peek-rise' : ''} />
      </button>
    </div>
  );
}
