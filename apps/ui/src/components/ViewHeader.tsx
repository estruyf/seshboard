import type { HTMLAttributes, ReactNode } from 'react';
import { PANE_HEADER, PANE_HEADER_ROW, PANE_TOOLBAR } from './ui/paneHeader.ts';

/**
 * The header of a view (Home, Upcoming, Activity, Usage, Browser, New session, Projects): the view's name, then its
 * controls (`children`; give them `no-drag`, the header is a window drag handle). The same height, padding and title
 * size as a session's header (`PANE_HEADER`), so the title sits in one place whatever the view. A view's own heading in its content (Home's greeting, the day in Activity) is an `h2` under it.
 *
 * `toolbar` is a second row for the view's filters (Upcoming's Show and project): it sits inside the same header
 * block, under the title row, with the one line under both, so the title and its filters read as one header.
 */
export function ViewHeader({ title, children, toolbar, className = '', ...rest }: { title: ReactNode; children?: ReactNode; toolbar?: ReactNode } & HTMLAttributes<HTMLElement>) {
  const heading = (
    <h1 className="min-w-0 truncate text-title font-semibold text-text" data-view-title="">
      {title}
    </h1>
  );
  if (!toolbar) {
    return (
      <header className={`${PANE_HEADER} ${className}`} {...rest}>
        {heading}
        {children}
      </header>
    );
  }
  return (
    <header className={`drag shrink-0 border-b border-border ${className}`} data-view-header-toolbar="" {...rest}>
      <div className={PANE_HEADER_ROW}>
        {heading}
        {children}
      </div>
      <div className={PANE_TOOLBAR} data-view-toolbar="">
        {toolbar}
      </div>
    </header>
  );
}
