import type { ReactNode } from 'react';
import type { CompanionIndicator } from './companionIndicator.ts';

const RING: Record<CompanionIndicator['ring'], string> = {
  none: '',
  // The session rows' spinner: a faint full circle with a bright arc in the working colour.
  working: 'border-[1.5px] border-accent-ink/25 border-t-accent-ink',
  // Needs you: a solid ring in the attention colour, louder than working.
  'needs-you': 'border-2 border-warn',
};

const MOTION: Record<CompanionIndicator['motion'], string> = { spin: 'companion-ring-spin', 'spin-slow': 'companion-ring-spin companion-ring-slow', pulse: '', still: '' };

/**
 * A 32px face with its state around it (`companionIndicator`): the ring, how many things wait on you, or sessions
 * it runs, at the bottom right, and the unread dot at the top right (`unreadDot`: off where the row shows its own). Drawn whatever the motion
 * says; only the ring's motion stops with Animations Off or Reduce motion. CSS only (styles.css), no stores, so tests
 * render it. Hidden from screen readers: the button's label says the state.
 */
export function CompanionIndicatorView({ indicator, ring = 'sidebar', unreadDot = true, children }: { indicator: CompanionIndicator; ring?: 'sidebar' | 'chrome'; unreadDot?: boolean; children: ReactNode }) {
  const edge = ring === 'chrome' ? 'ring-chrome' : 'ring-sidebar';
  return (
    <span className="relative inline-flex shrink-0" data-companion-indicator={indicator.ring} data-companion-indicator-motion={indicator.motion}>
      {/* The rings go before the face, so the face's "?" badge (positioned, later in the DOM) paints over them. */}
      {indicator.ring !== 'none' && <span aria-hidden className={`pointer-events-none absolute -inset-0.5 rounded-full ${RING[indicator.ring]} ${MOTION[indicator.motion]}`} data-companion-ring={indicator.ring} />}
      {indicator.motion === 'pulse' && <span aria-hidden className="companion-ring-pulse pointer-events-none absolute -inset-0.5 rounded-full border-2 border-warn" data-companion-ring-pulse />}
      {children}
      {indicator.count !== null && (
        <span aria-hidden className={`pointer-events-none absolute -right-1 -bottom-1 flex h-[15px] min-w-[15px] items-center justify-center rounded-full ${indicator.ring === 'needs-you' ? 'bg-warn' : 'bg-accent-ink'} px-0.5 text-[10px] leading-none font-bold text-bg tabular-nums ring-2 ${edge}`} data-companion-count={indicator.count} data-companion-count-of={indicator.ring === 'needs-you' ? 'waiting' : 'running'}>
          {indicator.count > 9 ? '9+' : indicator.count}
        </span>
      )}
      {/* The face's "?" badge is at the top right while it needs you: the dot waits for that to pass (the label still says it). */}
      {unreadDot && indicator.unread && indicator.ring !== 'needs-you' && <span aria-hidden className={`pointer-events-none absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-unread ring-2 ${edge}`} data-companion-face-unread />}
    </span>
  );
}
