import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { isPaused } from '@seshboard/protocol/client';
import { companionQuestions, peekOf } from '../../state/companions.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { CompanionAvatar } from './CompanionAvatar.tsx';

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
 * The corner peek (#424): when a companion moves to a question and its page isn't open, its 64px body peeks up from the
 * window's bottom right corner (its top two thirds), with a bubble holding the question's first line and Show the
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

  if (!peek || !companion) return null;
  const open = () => {
    hide();
    useSessions.getState().select(peek.question.sessionId);
  };
  return (
    <div className="no-drag pointer-events-none fixed right-6 bottom-0 z-[60] flex items-end gap-2" data-companion-peek={companion.name}>
      <div className="pointer-events-auto mb-6 flex max-w-72 min-w-0 items-start gap-2 rounded-xl overlay px-3 py-2.5" role="status" aria-label={`${companion.name} has a question`}>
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
      <button type="button" onClick={open} className="pointer-events-auto h-[43px] overflow-hidden" aria-label={`Show ${companion.name}'s question`} data-companion-peek-body>
        <CompanionAvatar companion={companion} state="question" size={64} labelled={false} />
      </button>
    </div>
  );
}
