import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { createToasts, type Toast, type ToastLevel } from '../lib/toasts.ts';
import { useVisualViewport } from './useVisualViewport.ts';

const store = createToasts<HTMLElement>();

/**
 * Short news that isn't next to anything on screen (AGENTS.md, Context menus and confirmations): an answer that went
 * through, a commit, "Already answered", an Undo after a swipe. Gone after four seconds (six with an Undo, so there is
 * time to reach it, and for an error, which shows whole). Where it goes: `ToastHost`.
 */
export const toast = store.toast;

/** While mounted and `on`, messages wait: a menu is open, which goes where it was asked for. */
export function useHoldToasts(on = true): void {
  useLayoutEffect(() => (on ? store.hold() : undefined), [on]);
}

/** Read out as they come, one at a time: a second message doesn't repeat the first. */
const LIVE = { role: 'status', 'aria-live': 'polite', 'aria-atomic': false } as const;

/**
 * Room for messages in something that covers the screen or has a message box. It is in the layout and empty without
 * one, so what is around it makes way and a message never lies over a title, a list or a button. The top place gets
 * them (`lib/toasts.ts`). In a dialog it goes inside the element with `aria-modal`: a screen reader reaches nothing else.
 */
export function ToastHost({ level, className = '' }: { level: ToastLevel; className?: string }) {
  const el = useRef<HTMLDivElement>(null);
  // Before the first paint, so a message that is already there moves along with the sheet.
  useLayoutEffect(() => store.addPlace(el.current!, level), [level]);
  return <div ref={el} {...LIVE} className={`pointer-events-none flex shrink-0 flex-col items-center px-4 ${className}`} data-remote-toasts={level} />;
}

/** Shows them, in the top place; with none, above the bottom bar of the screen (and above the keyboard). Once per app. */
export function Toasts() {
  const shown = useSyncExternalStore(store.subscribe, store.shown);
  const place = useSyncExternalStore(store.subscribe, store.place);
  const keyboard = useVisualViewport(true);
  const views = shown.map((t) => <ToastView key={t.id} toast={t} />);
  return (
    <>
      <div
        {...LIVE}
        className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+4.5rem)] z-50 flex flex-col items-center px-4 pointer-fine:right-4 pointer-fine:bottom-4 pointer-fine:left-auto pointer-fine:items-end"
        style={keyboard ? { bottom: `calc(${Math.max(0, window.innerHeight - keyboard.top - keyboard.height)}px + 4.5rem)` } : undefined}
        data-remote-toasts="screen"
      >
        {!place && views}
      </div>
      {place && createPortal(views, place)}
    </>
  );
}

/** Undo leaves with its message: what had the focus there goes back to the dialog, not to the page under it. */
function keepFocus(event: MouseEvent<HTMLButtonElement>): void {
  if (document.activeElement === event.currentTarget) event.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
}

/** The ones that were on screen already: moved to another place, they don't come in again. */
const seen = new Set<number>();

function ToastView({ toast: t }: { toast: Toast }) {
  const fresh = useRef(!seen.has(t.id)).current;
  useEffect(() => void seen.add(t.id), [t.id]);
  const look = `${fresh ? 'toast-in ' : ''}overlay pointer-events-auto my-1 rounded-xl`;
  const text = (
    <>
      <span className={`block text-ui font-semibold ${t.tone === 'error' ? 'break-words text-error' : 'truncate text-text'}`}>{t.text}</span>
      {t.detail && <span className="block truncate text-meta text-muted">{t.detail}</span>}
    </>
  );
  if (!t.action) {
    return (
      <button
        type="button"
        onClick={(event) => {
          keepFocus(event);
          store.dismiss(t.id);
        }}
        className={`${look} max-w-[min(24rem,100%)] px-4 py-2.5 text-left`}
        data-remote-toast
      >
        {text}
      </button>
    );
  }
  return (
    <div className={`${look} flex w-full max-w-sm items-center gap-2 py-1.5 pr-1.5 pl-4`} data-remote-toast>
      <span className="min-w-0 flex-1">{text}</span>
      <button
        type="button"
        onClick={(event) => {
          keepFocus(event);
          store.use(t);
        }}
        className="min-h-11 shrink-0 rounded-lg px-3 text-ui font-semibold text-link hover:bg-border/45 pointer-fine:min-h-7"
        data-remote-toast-action
      >
        {t.action.label}
      </button>
    </div>
  );
}
