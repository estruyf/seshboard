/**
 * The messages on screen (toasts), how long each stays, and where they go. A message takes room of its own in what is
 * on top (a sheet, the chat, the drawer), so it never lies over a title, a list or the message box: each of those has a
 * place for them (`ToastHost`), and the top one gets them. Pure, with tests; `components/Toasts.tsx` shows them.
 */
export interface Toast {
  id: number;
  text: string;
  detail?: string | undefined;
  tone: 'neutral' | 'error';
  /** A button on the toast: Undo. */
  action?: { label: string; run: () => void } | undefined;
  /** It went, and its button wasn't used. */
  onGone?: (() => void) | undefined;
}

/** What lies over what: a page's own place, a thread over its chat, the drawer, and sheets and a canvas over them all. */
export const TOAST_LEVEL = { page: 1, thread: 2, drawer: 3, overlay: 4 } as const;
export type ToastLevel = keyof typeof TOAST_LEVEL;

interface Place<E> {
  el: E;
  level: ToastLevel;
}

/** The top place: the highest level, and of two sheets the one that opened last. Null: the screen's own. */
export function topPlace<E>(places: readonly Place<E>[]): E | null {
  let top: Place<E> | null = null;
  for (const place of places) if (!top || TOAST_LEVEL[place.level] >= TOAST_LEVEL[top.level]) top = place;
  return top?.el ?? null;
}

const STAYS_MS = 4_000;
/** With a button there is time to reach it; an error shows whole. */
const STAYS_LONG_MS = 6_000;
/** At most this many at once. */
const MOST = 3;

/** `places` holds elements; a type of its own so the tests need no page. */
export function createToasts<E>() {
  let toasts: readonly Toast[] = [];
  let places: readonly Place<E>[] = [];
  /** How many menus are open: a menu is small and goes where it was asked for, so messages wait until it closes. */
  let holds = 0;
  let nextId = 1;
  const clocks = new Map<number, { left: number; since: number; timer: ReturnType<typeof setTimeout> | null }>();
  const listeners = new Set<() => void>();
  const NONE: readonly Toast[] = [];
  const changed = () => listeners.forEach((listener) => listener());

  const run = (id: number) => {
    const clock = clocks.get(id);
    if (!clock || clock.timer !== null) return;
    clock.since = Date.now();
    clock.timer = setTimeout(() => dismiss(id), clock.left);
  };
  const pause = (id: number) => {
    const clock = clocks.get(id);
    if (!clock || clock.timer === null) return;
    clearTimeout(clock.timer);
    clock.timer = null;
    clock.left = Math.max(0, clock.left - (Date.now() - clock.since));
  };
  const dismiss = (id: number, used = false) => {
    const gone = toasts.find((t) => t.id === id);
    if (!gone) return;
    pause(id);
    clocks.delete(id);
    toasts = toasts.filter((t) => t.id !== id);
    changed();
    if (!used) gone.onGone?.();
  };

  return {
    toast(text: string, options: Partial<Omit<Toast, 'id' | 'text'>> = {}): void {
      const t: Toast = { ...options, id: nextId++, text, tone: options.tone ?? 'neutral' };
      clocks.set(t.id, { left: t.action || t.tone === 'error' ? STAYS_LONG_MS : STAYS_MS, since: 0, timer: null });
      toasts = [...toasts, t];
      if (toasts.length > MOST) dismiss(toasts[0]!.id);
      if (holds === 0) run(t.id);
      changed();
    },
    dismiss,
    /** Its button: it goes, and does what it says. */
    use(t: Toast): void {
      dismiss(t.id, true);
      t.action?.run();
    },
    /** Out of the way while a menu is open, with the time they have left kept. Returns what brings them back. */
    hold(): () => void {
      if (holds++ === 0) for (const t of toasts) pause(t.id);
      changed();
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (--holds === 0) for (const t of toasts) run(t.id);
        changed();
      };
    },
    addPlace(el: E, level: ToastLevel): () => void {
      const place = { el, level };
      places = [...places, place];
      changed();
      return () => {
        places = places.filter((p) => p !== place);
        changed();
      };
    },
    subscribe: (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener)),
    shown: (): readonly Toast[] => (holds > 0 ? NONE : toasts),
    place: (): E | null => topPlace(places),
  };
}
