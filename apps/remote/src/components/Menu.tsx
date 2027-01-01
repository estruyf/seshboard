import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { useHoldToasts } from './Toasts.tsx';
import { Button } from './ui.tsx';

export type MenuItem =
  | { kind?: 'item'; label: string; onSelect: () => void; danger?: boolean; disabled?: boolean; hint?: string | undefined; icon?: ReactNode; hook?: string }
  /** A row with its choices inline (Theme: Auto, Dark, Light): picking one keeps the menu open. */
  | { kind: 'segmented'; label: string; icon?: ReactNode; options: readonly { value: string; label: string }[]; value: string; onChange: (value: string) => void; hook?: string }
  | { kind: 'note'; label: ReactNode }
  /** What the menu is about, on top: the computer's name and its state. */
  | { kind: 'header'; title: string; detail: ReactNode }
  | { kind: 'separator' };

/** What a menu's trigger needs to open it and say so. */
export interface MenuTriggerProps {
  ref: Ref<HTMLButtonElement>;
  onClick: () => void;
  'aria-haspopup': 'menu';
  'aria-expanded': boolean;
  'aria-controls': string | undefined;
}

/**
 * The `⋯` menu (AGENTS.md, Buttons: what people use less often): a quiet icon button and a small list under it. Arrow
 * keys move, and so does the mouse (one row lit at a time); Escape and a tap outside close it, focus goes back to the
 * button.
 */
export function MenuButton({ label = 'More', items, align = 'right', side = 'below', className = 'px-2!' }: { label?: string; items: MenuItem[]; align?: 'left' | 'right'; side?: 'above' | 'below'; className?: string }) {
  return (
    <AnchoredMenu label={label} items={items} align={align} side={side}>
      {(trigger) => (
        <Button {...trigger} variant="quiet" size="md" aria-label={label} className={className} data-remote-menu>
          <MoreHorizontal className="size-5" aria-hidden />
        </Button>
      )}
    </AnchoredMenu>
  );
}

/**
 * A menu under (or over) a trigger of your own: the computer chip. The trigger gets the props that open it. The list
 * is `fixed`, so a scrolling row it sits in (the strip of computers) doesn't clip it, and it stays inside the window.
 */
export function AnchoredMenu({ label, items, align = 'right', side = 'below', className = '', children }: { label: string; items: MenuItem[]; align?: 'left' | 'right'; side?: 'above' | 'below'; className?: string; children: (trigger: MenuTriggerProps) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState({ left: 0, top: 0 });
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    if (!open) return;
    const position = () => {
      const menu = list.current;
      const trigger = button.current;
      if (!menu || !trigger) return;
      const anchor = trigger.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = menu;
      // `fixed` is relative to a transformed ancestor (the drawer), not the window: where the list is now, less where
      // it was put, is where that ancestor starts.
      const now = menu.getBoundingClientRect();
      const originX = now.left - (parseFloat(menu.style.left) || 0);
      const originY = now.top - (parseFloat(menu.style.top) || 0);
      const x = align === 'right' ? anchor.right - width : anchor.left;
      // Under its button, but over it when it would run off the bottom and fits there.
      const over = side === 'above' || (anchor.bottom + 4 + height > window.innerHeight - 8 && anchor.top - 4 - height >= 8);
      const y = over ? anchor.top - 4 - height : anchor.bottom + 4;
      setPlace({ left: Math.max(8, Math.min(x, window.innerWidth - width - 8)) - originX, top: y - originY });
    };
    position();
    window.addEventListener('scroll', position, true);
    window.addEventListener('resize', position);
    return () => {
      window.removeEventListener('scroll', position, true);
      window.removeEventListener('resize', position);
    };
  }, [open, align, side]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };

  return (
    <div className={className}>
      {children({ ref: button, onClick: () => setOpen(!open), 'aria-haspopup': 'menu', 'aria-expanded': open, 'aria-controls': open ? id : undefined })}
      {open && <MenuList ref={list} id={id} label={label} items={items} owner={button} onClose={close} className="fixed" style={place} />}
    </div>
  );
}

/** Where a context menu opens: at the pointer, or under (or over) the row when it came from the keyboard. */
export interface MenuPoint {
  x: number;
  y: number;
  above: boolean;
}

/**
 * Where a right-click (or Shift+F10, or a long press where the browser turns it into one) opens a menu: at the
 * pointer, else at the element. In the lower half of the window it opens upwards, so it doesn't run off the bottom.
 */
export function menuPoint(event: { clientX: number; clientY: number }, element: Element): MenuPoint {
  const fromKeyboard = event.clientX === 0 && event.clientY === 0;
  if (!fromKeyboard) return { x: event.clientX, y: event.clientY, above: event.clientY > window.innerHeight / 2 };
  const rect = element.getBoundingClientRect();
  const above = rect.top > window.innerHeight / 2;
  return { x: rect.left + 12, y: above ? rect.top - 4 : rect.bottom + 4, above };
}

/** A menu at a point: a row's right-click menu. Closing it puts focus back on what it was opened from. */
export function ContextMenu({ label, items, point, owner, onClose }: { label: string; items: MenuItem[]; point: MenuPoint; owner: HTMLElement | null; onClose: () => void }) {
  const list = useRef<HTMLDivElement>(null);
  const opener = useRef(owner);
  opener.current = owner;
  const [left, setLeft] = useState(point.x);
  const [, place] = useState(0);
  // Kept inside the window on the right, once its width is known.
  useLayoutEffect(() => {
    const width = list.current?.offsetWidth ?? 0;
    setLeft(Math.max(8, Math.min(point.x, window.innerWidth - width - 8)));
  }, [point.x]);
  useEffect(() => {
    // A phone's keyboard that goes away, because the menu takes the focus, makes the window taller, not wider.
    const { innerWidth } = window;
    const resize = () => (window.innerWidth === innerWidth ? place(window.innerHeight) : onClose());
    window.addEventListener('blur', onClose);
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('blur', onClose);
      window.removeEventListener('resize', resize);
    };
  }, [onClose]);
  const style: CSSProperties = point.above ? { left, bottom: window.innerHeight - point.y } : { left, top: point.y };
  return (
    <MenuList
      ref={list}
      label={label}
      items={items}
      owner={opener}
      onClose={(refocus) => {
        onClose();
        if (refocus) owner?.focus();
      }}
      className="fixed"
      style={style}
    />
  );
}

/** What the arrow keys move through. */
const ITEMS = '[role=menuitem]:not([aria-disabled=true]),[role=menuitemradio]';

/** The list both menus show. `owner` is what opened it: a tap on it isn't a tap outside. */
function MenuList({
  ref,
  id,
  label,
  items,
  owner,
  onClose,
  className,
  style,
}: {
  ref?: Ref<HTMLDivElement>;
  id?: string;
  label: string;
  items: MenuItem[];
  owner: { current: HTMLElement | null };
  onClose: (refocus: boolean) => void;
  className: string;
  style?: CSSProperties;
}) {
  const list = useRef<HTMLDivElement | null>(null);
  const latestClose = useRef(onClose);
  latestClose.current = onClose;
  useHoldToasts();

  useEffect(() => {
    list.current?.querySelector<HTMLElement>(ITEMS)?.focus();
    const outside = (event: PointerEvent) => {
      if (!list.current?.contains(event.target as Node) && !owner.current?.contains(event.target as Node)) latestClose.current(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [owner]);

  return (
    <div
      ref={(el) => {
        list.current = el;
        if (typeof ref === 'function') ref(el);
        else if (ref) ref.current = el;
      }}
      id={id}
      role="menu"
      aria-label={label}
      onKeyDown={(event) => {
        const items = [...(list.current?.querySelectorAll<HTMLElement>(ITEMS) ?? [])];
        const at = items.indexOf(document.activeElement as HTMLElement);
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onClose(true);
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
        } else if (event.key === 'Tab') onClose(false);
      }}
      onContextMenu={(event) => event.preventDefault()}
      style={style}
      className={`overlay z-40 flex min-w-56 flex-col rounded-xl p-1 ${className}`}
    >
      {items.map((item, index) =>
        item.kind === 'separator' ? (
          <div key={index} role="separator" className="my-1 h-px bg-border" />
        ) : item.kind === 'header' ? (
          <div key={index} className="flex flex-col px-3 pt-2 pb-1.5">
            <span className="truncate text-ui font-semibold text-text">{item.title}</span>
            <span className="text-meta text-muted">{item.detail}</span>
          </div>
        ) : item.kind === 'segmented' ? (
          <div key={index} className="flex min-h-11 items-center gap-3 px-3 pointer-fine:min-h-8" data-remote-menu-item={item.hook}>
            {item.icon && <span className="flex size-4 shrink-0 items-center justify-center text-muted [&>svg]:size-4">{item.icon}</span>}
            <span className="flex-1 text-ui text-text">{item.label}</span>
            <div role="group" aria-label={item.label} className="flex shrink-0 rounded-lg border border-edge bg-sidebar p-0.5">
              {item.options.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={option.value === item.value}
                  onClick={() => option.value !== item.value && item.onChange(option.value)}
                  onPointerMove={(event) => event.pointerType === 'mouse' && event.currentTarget !== document.activeElement && event.currentTarget.focus({ preventScroll: true })}
                  className={`min-h-9 rounded-md px-2.5 text-meta pointer-fine:min-h-6 ${option.value === item.value ? 'bg-card font-semibold text-text shadow-sm' : 'text-muted'}`}
                  data-remote-menu-option={option.value}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        ) : item.kind === 'note' ? (
          <div key={index} className="px-3 py-1.5 text-meta text-faint">
            {item.label}
          </div>
        ) : (
          <button
            key={index}
            type="button"
            role="menuitem"
            aria-disabled={item.disabled || undefined}
            onClick={() => {
              if (item.disabled) return;
              onClose(false);
              item.onSelect();
            }}
            onPointerMove={(event) => event.pointerType === 'mouse' && !item.disabled && event.currentTarget !== document.activeElement && event.currentTarget.focus({ preventScroll: true })}
            className={`flex min-h-11 items-center gap-3 rounded-lg px-3 text-left text-ui outline-none pointer-fine:min-h-8 focus:bg-accent/15 aria-disabled:opacity-50 ${item.danger ? 'text-error' : 'text-text'}`}
            data-remote-menu-item={item.hook}
          >
            {item.icon && <span className="flex size-4 shrink-0 items-center justify-center text-muted [&>svg]:size-4">{item.icon}</span>}
            <span className="flex-1">{item.label}</span>
            {item.hint && <span className="text-meta text-faint">{item.hint}</span>}
          </button>
        ),
      )}
    </div>
  );
}
