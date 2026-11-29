import { Check, ChevronDown, ChevronsUpDown, Search } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Highlight } from './Highlight.tsx';
import { Popover } from './Popover.tsx';
import { filterOptions } from './selectFilter.ts';
import { nextTypeaheadIndex } from './typeahead.ts';

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
  /** Shown in the list only, after the label. */
  hint?: string;
  /** Shown on the button in place of the label, where the label is too long for it. */
  short?: string;
  disabled?: boolean;
}

export interface SelectProps<T extends string> {
  value: T;
  options: Array<SelectOption<T>>;
  onChange(value: T): void;
  disabled?: boolean;
  /** Accessible name, and the tooltip on the button. */
  label: string;
  /** Extra tooltip text; defaults to the label. */
  tooltip?: string;
  /** Classes for the button (size, border, colours). */
  className?: string;
  /** Minimum width of the list; it is at least as wide as the button, and grows to fit its longest option. */
  menuWidth?: number;
  /** Shown when the value matches no option. */
  placeholder?: string;
  /** Extra attributes for the button, e.g. `{ 'data-model-select': true }` for the smoke test. */
  dataAttrs?: Record<`data-${string}`, string | boolean | undefined>;
  /** The button's arrow: down (the default), or up and down for a compact choice such as a sort order. */
  chevron?: 'down' | 'up-down';
  /** An option was highlighted in the open list, by the pointer or the keys (not when the list opens): to preview it, such as playing a sound. */
  onHighlight?(value: T): void;
  /**
   * A search field over the list, with this placeholder ("Find a project"): typing filters the options by their label
   * and hint. For long lists, such as projects.
   */
  search?: string;
}

/**
 * A themed dropdown in place of the native `<select>`: a `combobox` button that opens a `listbox`
 * popover. Arrow keys, Home/End, type-ahead, Enter/Space choose, Escape and Tab close. The button
 * carries `data-value` so the smoke test can read the current choice. With `search`, the list opens with a field that
 * filters it: the keys then go to the field, and ↑↓ and Enter pick from what is left.
 */
export function Select<T extends string>({ value, options, onChange, disabled, label, tooltip, className = '', menuWidth = 180, placeholder, dataAttrs, chevron = 'down', onHighlight, search }: SelectProps<T>) {
  const id = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<{ x: number; y: number; width: number; above: boolean } | null>(null);
  const [active, setActive] = useState(0);
  const typed = useRef({ text: '', at: 0 });
  const selectedIndex = options.findIndex((o) => o.value === value);
  const selected = options[selectedIndex];
  // What the open list shows: every option, or with a search field the ones that match. `active` indexes this.
  const shown = useMemo(() => filterOptions(options, search ? query : ''), [options, search, query]);

  const close = useCallback((refocus = true) => {
    setOpen(null);
    if (refocus) buttonRef.current?.focus();
  }, []);
  const closeQuietly = useCallback(() => close(false), [close]);

  const show = () => {
    const button = buttonRef.current;
    if (!button || disabled) return;
    const rect = button.getBoundingClientRect();
    // Open upwards when there isn't room below (the status bar sits at the bottom of the window).
    const above = window.innerHeight - rect.bottom < Math.min(320, options.length * 26 + 16 + (search ? 40 : 0)) && rect.top > window.innerHeight - rect.bottom;
    setActive(Math.max(0, selectedIndex));
    setQuery('');
    setOpen({ x: rect.left, y: above ? rect.top - 4 : rect.bottom + 4, width: Math.max(rect.width, menuWidth), above });
  };

  // Focus the list (or its search field) when it opens so keys go to it (and Escape never reaches the composer).
  useEffect(() => {
    if (open) (search ? searchRef.current : listRef.current)?.focus();
  }, [open, search]);
  useEffect(() => {
    if (open) listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);
  // A disabled select can't stay open.
  useEffect(() => {
    if (disabled) setOpen(null);
  }, [disabled]);

  const choose = (index: number) => {
    const option = shown[index]?.option;
    if (!option || option.disabled) return;
    close();
    if (option.value !== value) onChange(option.value);
  };

  const highlight = (index: number) => {
    if (index === active) return;
    setActive(index);
    const option = shown[index]?.option;
    if (option && !option.disabled) onHighlight?.(option.value);
  };

  const move = (from: number, step: number) => {
    const count = shown.length;
    for (let i = 1; i <= count; i++) {
      const next = (from + step * i + count * i) % count;
      if (!shown[next]?.option.disabled) return next;
    }
    return from;
  };

  // A new search highlights its best match, without previewing it.
  const onSearch = (text: string) => {
    setQuery(text);
    const next = filterOptions(options, text).findIndex((s) => !s.option.disabled);
    setActive(Math.max(0, next));
  };

  const onListKey = (event: KeyboardEvent) => {
    // Handled here, so dialogs and the composer never see these keys.
    event.stopPropagation();
    if (event.key === 'Escape') return (event.preventDefault(), close());
    if (event.key === 'Tab') return close();
    if (event.key === 'ArrowDown') return (event.preventDefault(), highlight(move(active, 1)));
    if (event.key === 'ArrowUp') return (event.preventDefault(), highlight(move(active, -1)));
    // In the search field, Home and End move the caret, Space types, and letters filter rather than jump.
    if (search) {
      if (event.key === 'Enter') return (event.preventDefault(), choose(active));
      return;
    }
    if (event.key === 'Home') return (event.preventDefault(), highlight(move(-1, 1)));
    if (event.key === 'End') return (event.preventDefault(), highlight(move(options.length, -1)));
    if (event.key === 'Enter' || event.key === ' ') return (event.preventDefault(), choose(active));
    if (event.key.length === 1 && !event.metaKey && !event.ctrlKey) {
      const now = Date.now();
      typed.current = { text: (now - typed.current.at > 700 ? '' : typed.current.text) + event.key, at: now };
      const next = nextTypeaheadIndex(shown.map((s) => s.option), typed.current.text, active);
      if (next !== -1) highlight(next);
    }
  };

  const onButtonKey = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      show();
    }
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open !== null}
        aria-controls={open ? id : undefined}
        aria-label={label}
        data-tooltip={tooltip ?? label}
        data-value={value}
        disabled={disabled}
        onClick={() => (open ? close() : show())}
        onKeyDown={onButtonKey}
        // A Select in a form is a `field` (its edge and focus come from there); one without a box (a toolbar, the
        // message box's line, a pane header) shows its target with a fill on hover and focus instead.
        className={`no-drag inline-flex min-w-0 items-center gap-1.5 text-left disabled:opacity-50 ${/(^|\s)field(\s|$)/.test(className) ? '' : 'rounded-md hover:bg-border/50 focus-visible:bg-border/50'} ${className}`}
        {...dataAttrs}
      >
        {selected?.icon && <span className="flex shrink-0 items-center">{selected.icon}</span>}
        <span className="min-w-0 flex-1 truncate">{selected?.short ?? selected?.label ?? placeholder ?? value}</span>
        {/* The one hint that this opens a list: the muted colour at full strength, readable at 4.5:1. */}
        {chevron === 'up-down' ? <ChevronsUpDown size={12} className="shrink-0 text-muted" /> : <ChevronDown size={12} className="shrink-0 text-muted" />}
      </button>
      {/* The list fits its longest option (a long pipeline name), up to a cap; past that, options truncate. */}
      {open && (
        <Popover x={open.x} y={open.y} above={open.above} minWidth={open.width} onClose={closeQuietly} closeOnEscape={false} anchor={buttonRef} className="max-w-[min(32rem,calc(100vw-16px))]">
          {search && (
            <div className="px-2 pt-0.5 pb-1.5">
              <label className="field flex h-7 items-center gap-2 px-2.5 text-ui">
                <Search size={13} className="shrink-0 text-faint" aria-hidden />
                <input
                  ref={searchRef}
                  role="combobox"
                  aria-expanded
                  aria-controls={id}
                  aria-autocomplete="list"
                  aria-activedescendant={shown[active] ? `${id}-${active}` : undefined}
                  aria-label={search}
                  placeholder={search}
                  value={query}
                  onChange={(e) => onSearch(e.target.value)}
                  onKeyDown={onListKey}
                  className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint"
                  data-select-search
                />
              </label>
            </div>
          )}
          <div
            ref={listRef}
            id={id}
            role="listbox"
            aria-label={label}
            tabIndex={-1}
            aria-activedescendant={search ? undefined : `${id}-${active}`}
            onKeyDown={search ? undefined : onListKey}
            // With a search field, only the list scrolls, so the field stays in view.
            className={`outline-none ${search ? 'max-h-72 overflow-y-auto' : ''}`}
            data-select-list
          >
            {search && shown.length === 0 && <p className="px-3 py-1 text-ui text-muted" data-select-empty>Nothing matches.</p>}
            {shown.map(({ option, indices }, i) => (
              <div
                key={option.value}
                id={`${id}-${i}`}
                role="option"
                aria-selected={option.value === value}
                aria-disabled={option.disabled || undefined}
                data-index={i}
                data-option-value={option.value}
                data-option-label={option.label}
                onMouseEnter={() => !option.disabled && highlight(i)}
                // Keep the focus in the search field, so the keys still filter after a click on the scrollbar or a row.
                onMouseDown={search ? (e) => e.preventDefault() : undefined}
                onClick={() => choose(i)}
                className={`flex items-center gap-2 px-3 py-1 text-ui ${option.disabled ? 'opacity-40' : ''} ${i === active ? 'bg-accent/15 text-text' : 'text-text'}`}
              >
                {option.icon && <span className="flex w-4 shrink-0 justify-center text-muted">{option.icon}</span>}
                {/* With a hint, the label keeps its width and the hint truncates instead. */}
                <Highlight className={option.hint ? 'max-w-full shrink-0 truncate' : 'min-w-0 flex-1 truncate'} text={option.label} indices={indices} mark="font-semibold text-accent-ink" />
                {option.hint && <span className="min-w-0 flex-1 truncate text-right text-meta text-faint">{option.hint}</span>}
                <Check size={12} className={`shrink-0 text-accent-ink ${option.value === value ? '' : 'invisible'}`} />
              </div>
            ))}
          </div>
        </Popover>
      )}
    </>
  );
}
