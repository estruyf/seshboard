import type { ReactNode } from 'react';

/**
 * An icon with its count on the corner, or a dot: the nav rail and the session's rail of tools. The count is
 * hidden from screen readers; the control's label says it. `ring` is the surface the icon sits on, so the badge
 * stands clear of it.
 */
export function Badged({
  icon,
  count,
  text,
  dot,
  tone = 'default',
  ring = 'sidebar',
  data,
  minimal = false,
}: {
  icon: ReactNode;
  count?: number;
  /** A short word or count of its own in place of `count` (a canvas's `host.badge`: "3", "99+", "new"). */
  text?: string | null;
  /** A dot in place of a count: pink for what needs you (pulsing), blue for something ready to look at. */
  dot?: boolean | 'warn' | 'link';
  /** `warn`: what needs you (the nav rail's Sessions). `accent`: something ready to start (Upcoming), in the yellow of New session. */
  tone?: 'default' | 'ok' | 'warn' | 'accent';
  ring?: 'sidebar' | 'bg' | 'chrome';
  data?: Record<`data-${string}`, boolean | string | number>;
  /** Minimal mode: no numbers on icons. A count or a dot becomes a 6px dot in the text colour; the label keeps the number. */
  minimal?: boolean;
}) {
  const ringClass = ring === 'bg' ? 'ring-bg' : ring === 'chrome' ? 'ring-chrome' : 'ring-sidebar';
  if (minimal) {
    const shown = (count !== undefined && count > 0) || !!text || !!dot;
    return (
      <span className="relative flex">
        {icon}
        {shown && <span aria-hidden className={`pointer-events-none absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-text ring-2 ${ringClass}`} data-badge-dot {...data} />}
      </span>
    );
  }
  const dotTone = dot === 'link' ? 'link' : dot ? 'warn' : null;
  return (
    <span className="relative flex">
      {icon}
      {(text || (count !== undefined && count > 0)) && (
        <span
          aria-hidden
          className={`pointer-events-none absolute -top-2.5 -right-3.5 flex h-4.5 min-w-4.5 items-center justify-center rounded-full px-1.5 text-meta leading-none font-semibold tabular-nums ring-2 ${ringClass} ${tone === 'ok' ? 'bg-ok text-bg' : tone === 'warn' ? 'bg-warn text-bg' : tone === 'accent' ? 'bg-accent text-on-accent' : 'bg-border text-text'}`}
          {...data}
        >
          {text || (count! > 99 ? '99+' : count)}
        </span>
      )}
      {dotTone === 'warn' && <span aria-hidden className={`absolute -top-1 -right-1 size-2 animate-pulse rounded-full bg-warn ring-2 ${ringClass}`} data-nav-needs-you />}
      {dotTone === 'link' && <span aria-hidden className={`absolute -top-1 -right-1 size-2 rounded-full bg-link ring-2 ${ringClass}`} data-badge-dot />}
    </span>
  );
}
