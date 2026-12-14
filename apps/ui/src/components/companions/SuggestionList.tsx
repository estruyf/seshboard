import { useEffect, useId, useLayoutEffect, useRef, useState, type HTMLAttributes, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { placeSuggestions, stepActive, suggestionKeyAction, type SuggestionPlacement } from './suggestionList.ts';

/** How tall the list may grow before it scrolls on its own (about eight lines). */
const WANTED_HEIGHT = 320;

/**
 * The keys of a field with a `/` and `@` list: ↑ and ↓ move the highlight (wrapping), Enter or Tab picks, and Escape
 * closes the list until the word changes (`query`), so a second Escape reaches the dialog. Spread `inputProps` on the
 * field (a combobox) and pass the rest to `SuggestionList`.
 */
export function useSuggestions<T>(items: readonly T[], query: string, onPick: (item: T) => void) {
  const listId = useId();
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  // A new word starts at the top, and a list closed with Escape comes back for it.
  useEffect(() => {
    setActive(0);
    setDismissed((d) => (d === query ? d : null));
  }, [query]);
  const open = items.length > 0 && dismissed !== query;
  const current = Math.min(active, Math.max(0, items.length - 1));
  const pick = (item: T) => {
    setActive(0);
    onPick(item);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const action = suggestionKeyAction({ key: event.key, shiftKey: event.shiftKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, isComposing: event.nativeEvent.isComposing }, open);
    if (!action) return;
    event.preventDefault();
    if (action === 'next' || action === 'previous') setActive(stepActive(current, action === 'next' ? 1 : -1, items.length));
    else if (action === 'pick') pick(items[current]!);
    else {
      // The list takes this Escape; the dialog (or Settings) stays open for the next one.
      event.stopPropagation();
      setDismissed(query);
    }
  };
  return {
    open,
    active: current,
    setActive,
    pick,
    close: () => setDismissed(query),
    listId,
    optionId: (i: number) => `${listId}-${i}`,
    inputProps: {
      role: 'combobox',
      'aria-autocomplete': 'list',
      'aria-expanded': open,
      'aria-controls': open ? listId : undefined,
      'aria-activedescendant': open ? `${listId}-${current}` : undefined,
      onKeyDown,
    } as const,
  };
}

/**
 * The list under (or, without room, over) its field, in a layer of its own on `body`, so a dialog's body and footer
 * can't cut it off. As tall as the window allows, with its own scroll; the highlighted item stays in view.
 */
export function SuggestionList<T>({
  anchor,
  state,
  items,
  itemKey,
  label,
  children,
  optionProps,
  ...rest
}: {
  anchor: RefObject<HTMLElement | null>;
  state: ReturnType<typeof useSuggestions<T>>;
  items: readonly T[];
  itemKey(item: T): string;
  label: string;
  children(item: T): ReactNode;
  optionProps?(item: T): Record<string, string>;
} & Omit<HTMLAttributes<HTMLUListElement>, 'children'>) {
  const list = useRef<HTMLUListElement>(null);
  const [place, setPlace] = useState<SuggestionPlacement | null>(null);

  useLayoutEffect(() => {
    if (!state.open) return;
    const update = () => {
      const el = anchor.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const next = placeSuggestions({ top: r.top, bottom: r.bottom, left: r.left, width: r.width }, { width: window.innerWidth, height: window.innerHeight }, WANTED_HEIGHT);
      setPlace((p) => (p && JSON.stringify(p) === JSON.stringify(next) ? p : next));
    };
    update();
    // The dialog's body scrolls and the field grows (a text area): the list follows it.
    const observer = new ResizeObserver(update);
    if (anchor.current) observer.observe(anchor.current);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [state.open, anchor]);

  useLayoutEffect(() => {
    if (!state.open) return;
    list.current?.querySelector<HTMLElement>(`[id="${state.optionId(state.active)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [state.open, state.active, place]);

  if (!state.open || !place) return null;
  return createPortal(
    <ul
      ref={list}
      id={state.listId}
      role="listbox"
      aria-label={label}
      style={{ left: place.left, width: place.width, top: place.top, bottom: place.bottom, maxHeight: place.maxHeight }}
      // Above the dialog (z-60) and the toasts (z-70), as a Popover is. `data-popover` tells a dialog that Escape is
      // the list's first.
      className="no-drag overlay fixed z-80 flex flex-col overflow-y-auto rounded-xl border p-1"
      data-popover
      data-suggestions-above={place.above || undefined}
      {...rest}
    >
      {items.map((item, i) => (
        <li
          key={itemKey(item)}
          id={state.optionId(i)}
          role="option"
          aria-selected={i === state.active}
          // The field keeps focus (and the list stays open) through the press.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => state.pick(item)}
          onMouseMove={() => i !== state.active && state.setActive(i)}
          className={`flex w-full min-w-0 shrink-0 cursor-default items-start gap-2 rounded-lg px-2 py-1.5 text-left ${i === state.active ? 'bg-accent/15' : ''}`}
          {...optionProps?.(item)}
        >
          {children(item)}
        </li>
      ))}
    </ul>,
    document.body,
  );
}
