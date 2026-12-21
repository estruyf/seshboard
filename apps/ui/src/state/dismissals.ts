import { create } from 'zustand';
import { toast, useToasts } from './toastStore.ts';

/*
 * Resolving something under Waiting on you without answering it: it leaves the list at once and goes out a few seconds
 * later, so ⌘Z (or the toast's Undo) takes it back before anyone hears of it.
 */

/** How long there is to take it back. */
export const UNDO_MS = 5_000;

interface Dismissals {
  /** Resolved and not sent yet, by the item's key. */
  pending: ReadonlySet<string>;
}

export const useDismissals = create<Dismissals>()(() => ({ pending: new Set() }));

const timers = new Map<string, { timer: ReturnType<typeof setTimeout>; toastId: number; undo(): void }>();
let last: string | null = null;

const drop = (key: string) => {
  timers.delete(key);
  if (last === key) last = [...timers.keys()].at(-1) ?? null;
  useDismissals.setState((s) => ({ pending: new Set([...s.pending].filter((one) => one !== key)) }));
};

/** Resolves an item after `UNDO_MS`, unless it is undone. `send` tells whoever asked; it failing brings the item back. */
export function dismissLater(key: string, title: string, send: () => Promise<void>): void {
  if (timers.has(key)) return;
  const undo = () => {
    const entry = timers.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    drop(key);
    useToasts.getState().dismiss(entry.toastId);
  };
  useDismissals.setState((s) => ({ pending: new Set(s.pending).add(key) }));
  const timer = setTimeout(() => {
    timers.delete(key);
    void send()
      .catch((error: Error) => toast(`Could not resolve “${title}”`, { body: error.message, tone: 'error' }))
      .finally(() => drop(key));
  }, UNDO_MS);
  timers.set(key, { timer, undo, toastId: toast(`Resolved without an answer: ${title}`, { undo, undoShortcut: 'sidebar.undo', durationMs: UNDO_MS, data: { 'data-waiting-resolved': key } }) });
  last = key;
}

/** ⌘Z: takes the last one back. False when none can be. */
export function undoDismissal(): boolean {
  const entry = last === null ? undefined : timers.get(last);
  if (!entry) return false;
  entry.undo();
  return true;
}
