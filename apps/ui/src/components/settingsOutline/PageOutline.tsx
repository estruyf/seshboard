import { useEffect, useState } from 'react';
import { showsOutline } from './outline.ts';
import { useSettingsOutline } from './outlineStore.ts';

/**
 * The open page's sections under its row in the Settings list: the one being read is marked, and a click scrolls to
 * it. It opens with a short slide down (none with reduced motion), and only for a page with more than one section.
 */
export function PageOutline({ page, pageLabel }: { page: string; pageLabel: string }) {
  const ofPage = useSettingsOutline((s) => s.page === page);
  const items = useSettingsOutline((s) => s.items);
  const active = useSettingsOutline((s) => s.active);
  const scrollTo = useSettingsOutline((s) => s.scrollTo);
  const shown = ofPage && showsOutline(items.length);
  // Closed on the first paint, then open: the grid row grows from nothing to its height.
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!shown) return setOpen(false);
    const frame = requestAnimationFrame(() => setOpen(true));
    return () => cancelAnimationFrame(frame);
  }, [shown]);
  if (!shown) return null;
  return (
    <div
      className={`grid shrink-0 transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}
      data-settings-outline
    >
      <ul aria-label={`${pageLabel} sections`} className="ml-[17px] flex min-h-0 flex-col overflow-hidden border-l border-border py-0.5">
        {items.map((item) => {
          const current = item.id === active;
          return (
            <li key={item.id} className="flex">
              <button
                type="button"
                onClick={() => scrollTo?.(item.id)}
                aria-current={current ? 'location' : undefined}
                data-settings-outline-item={item.label}
                className={`-ml-px flex h-7 min-w-0 flex-1 items-center border-l-2 pr-2 pl-3 text-left text-ui ${current ? 'border-accent-ink font-medium text-text' : 'border-transparent text-muted hover:text-text'}`}
              >
                <span className="truncate">{item.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
