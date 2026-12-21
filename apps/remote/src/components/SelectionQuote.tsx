import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Plus, TextQuote } from 'lucide-react';
import { quoteDockPlace, quotedText, quotePillPlace, type Box } from '../lib/quote.ts';

/** A message whose text can be quoted: Claude's replies and your messages, in the conversation and in Read. */
export const QUOTE_SOURCE = '[data-quote-source]';

/** How long the selection rests before the pill shows: dragging a handle changes it on every move. */
const SETTLE_MS = 200;

/**
 * Quote over selected text, as on the computer: a pill that puts what you selected in the message box as a quote. With
 * a mouse it sits under the selection. On a touch screen it docks at the bottom of the conversation: the phone's own
 * menu (Copy, Look Up), which no page can add to, shows above or under the selection, so it would cover a pill there. Only for a selection inside one
 * message in `root`. The text is kept when the pill shows, so a tap that clears the selection still quotes it. With
 * `onNewSession`, the pill has a second half, New session, which opens New session with the text quoted.
 */
export function SelectionQuote({ root, onQuote, onNewSession }: { root: RefObject<HTMLElement | null>; onQuote: (text: string, /** The message it is in. */ source: Element) => void; /** New session with the selection quoted, in this session's project. */ onNewSession?: (text: string) => void }) {
  const [at, setAt] = useState<{ text: string; source: Element; first: Box; last: Box } | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const pill = useRef<HTMLDivElement>(null);
  /** A finger or the mouse is on the pill: the selection it clears doesn't hide it before the tap lands. */
  const pressing = useRef(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      const selection = window.getSelection();
      const text = selection && !selection.isCollapsed ? quotedText(selection.toString()) : null;
      const range = text && selection!.rangeCount > 0 ? selection!.getRangeAt(0) : null;
      const node = range?.commonAncestorContainer ?? null;
      const element = node instanceof Element ? node : (node?.parentElement ?? null);
      const rects = range ? [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0) : [];
      const source = element?.closest(QUOTE_SOURCE);
      if (!text || !source || !root.current?.contains(element) || rects.length === 0) {
        if (!pressing.current) setAt(null);
        return;
      }
      setAt({ text, source, first: rects[0]!, last: rects.at(-1)! });
    };
    const settle = () => {
      clearTimeout(timer);
      timer = setTimeout(read, SETTLE_MS);
    };
    // Scrolling moves the selection: the pill follows once it rests.
    const scroller = root.current;
    document.addEventListener('selectionchange', settle);
    scroller?.addEventListener('scroll', settle, { passive: true });
    window.addEventListener('resize', settle);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('selectionchange', settle);
      scroller?.removeEventListener('scroll', settle);
      window.removeEventListener('resize', settle);
    };
  }, [root]);

  // Placed once it can be measured; until then it is laid out but not shown.
  useLayoutEffect(() => {
    const el = pill.current;
    if (!at || !el) return setPlace(null);
    const size = { width: el.offsetWidth, height: el.offsetHeight };
    const screen = { width: window.innerWidth, height: window.innerHeight };
    const box = root.current?.getBoundingClientRect();
    if (!window.matchMedia('(pointer: coarse)').matches || !box) return setPlace(quotePillPlace(at.first, at.last, size, screen));
    // The part of the conversation on screen: Read's body runs on past the bottom, and the keyboard can cover the end.
    const viewport = window.visualViewport;
    const visibleTop = viewport?.offsetTop ?? 0;
    const top = Math.max(visibleTop, box.top);
    let bottom = Math.min(visibleTop + (viewport?.height ?? screen.height), box.bottom);
    // Jump to latest sits at the bottom of the conversation too: the pill docks above it.
    const jump = root.current?.parentElement?.querySelector(':scope > [data-remote-jump]')?.getBoundingClientRect();
    if (jump && jump.top < bottom && jump.bottom > top) bottom = jump.top;
    const left = Math.max(0, box.left);
    setPlace(quoteDockPlace(at.last, size, { left, top, width: Math.min(screen.width, box.right) - left, height: bottom - top }));
  }, [at, root]);

  if (!at) return null;
  // Pressing a button would move the focus and drop the selection first.
  const hold = {
    onPointerDown: (event: PointerEvent) => {
      pressing.current = true;
      event.preventDefault();
    },
    onPointerUp: () => setTimeout(() => (pressing.current = false), 0),
    onPointerCancel: () => (pressing.current = false),
  };
  const act = (run: (text: string, source: Element) => void) => () => {
    pressing.current = false;
    run(at.text, at.source);
    window.getSelection()?.removeAllRanges();
    setAt(null);
  };
  const half = 'flex min-h-10 items-center gap-1.5 px-4 text-ui font-semibold text-text active:bg-selected pointer-fine:min-h-8 pointer-fine:hover:bg-border/45';
  return createPortal(
    <div
      ref={pill}
      role="group"
      aria-label="Selected text"
      className="overlay fixed z-50 flex items-center overflow-hidden rounded-full"
      style={place ? { left: place.left, top: place.top } : { left: 0, top: 0, visibility: 'hidden' }}
    >
      <button type="button" {...hold} onClick={act(onQuote)} className={half} data-remote-quote-selection>
        <TextQuote className="size-4 text-accent-ink" aria-hidden />
        Quote
      </button>
      {onNewSession && (
        <>
          <span aria-hidden className="h-5 w-px bg-edge" />
          <button type="button" {...hold} onClick={act(onNewSession)} className={half} data-remote-new-session-selection>
            <Plus className="size-4 text-accent-ink" aria-hidden />
            New session
          </button>
        </>
      )}
    </div>,
    document.body,
  );
}
