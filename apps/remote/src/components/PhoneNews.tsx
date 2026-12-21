import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ArrowDown, ArrowUp, LoaderCircle, X } from 'lucide-react';
import { newsLabel, newsOutside, newsSince, newsWords, pillPlaces, type ChatNews } from '@seshboard/protocol/remote-client';
import { useDetailedChat } from './usePhoneDetailed.ts';

/** From the edges of the conversation: at the end, over Jump to latest. */
const REST = { top: 8, bottom: 64 };
/** A thumb's height. */
const PILL = 46;
/** A screen reader hears the pill once it has stood still for this long, not every step of a scroll. */
const SAY_AFTER_MS = 800;

type Sides = { above: readonly ChatNews[]; below: readonly ChatNews[]; top: number; bottom: number };
const NONE: Sides = { above: [], below: [], ...REST };
/** Both sides by what they say and lead to: the list is made anew on every render. */
const signature = (sides: Sides) => JSON.stringify([sides.top, sides.bottom, ...[sides.above, sides.below].map((list) => list.map((one) => [one.key, one.needs, one.fresh, one.at]))]);

/**
 * What Messages has for you out of sight, as on the computer: a pill at the top for what is further up, one at the end
 * for what is further down. It floats over the conversation, clear of the message box, and marks nothing as read.
 */
export function PhoneNews({ scroller }: { scroller: RefObject<HTMLElement | null> }) {
  const chat = useDetailedChat();
  const [sides, setSides] = useState<Sides>(NONE);
  const measure = () => {
    const el = scroller.current;
    // Behind another tab it has no size: it stays as it was.
    if (!el?.clientHeight) return;
    const from = el.getBoundingClientRect().top;
    const place = (found: Element | null | undefined) => {
      const box = found?.getBoundingClientRect();
      return box ? { top: box.top - from, end: box.bottom - from } : null;
    };
    const { above, below } = newsOutside(
      chat.news,
      // A thread's line is what says it has something; a question and a card are the message itself.
      (one) => place((one.thread !== null && el.querySelector(`[data-remote-thread-foot="${CSS.escape(one.thread)}"]`)) || el.querySelector(`[data-remote-item="${CSS.escape(one.row)}"]`)),
      el.clientHeight,
    );
    const line = place(chat.news.length ? el.querySelector('[data-remote-new-divider]') : null);
    const next = { above, below, ...pillPlaces(line && { top: line.top, bottom: line.end }, el.clientHeight, REST, PILL) };
    setSides((now) => (signature(now) === signature(next) ? now : next));
  };
  const latest = useRef(measure);
  latest.current = measure;
  useLayoutEffect(measure);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let frame = 0;
    const soon = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        latest.current();
      });
    };
    const observer = new ResizeObserver(soon);
    observer.observe(el);
    for (const child of el.children) observer.observe(child);
    el.addEventListener('scroll', soon, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      el.removeEventListener('scroll', soon);
    };
  }, [scroller]);

  const shown = (list: readonly ChatNews[]) => (list.some((one) => newsSince(one, chat.hidden)) ? list : []);
  const above = shown(sides.above);
  const below = shown(sides.below);
  const words = chat.finding ? 'Looking for the message' : [above.length > 0 && newsWords(above, 'above'), below.length > 0 && newsWords(below, 'below')].filter(Boolean).join('. ');
  const [said, setSaid] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSaid(words), SAY_AFTER_MS);
    return () => clearTimeout(timer);
  }, [words]);
  const pill = (side: 'above' | 'below', list: readonly ChatNews[]) => {
    const finding = chat.finding && side === 'above';
    if (chat.finding ? !finding : !list.length) return null;
    const { needs, fresh } = newsLabel(list);
    const Arrow = side === 'above' ? ArrowUp : ArrowDown;
    return (
      <div className="pointer-events-none absolute inset-x-0 flex justify-center px-3" style={side === 'above' ? { top: sides.top } : { bottom: sides.bottom }}>
        <span className={`pointer-events-auto flex max-w-full min-w-0 items-center rounded-full border bg-card text-ui shadow-md ${needs ? 'border-warn' : 'border-edge'}`} data-remote-news-pill={side} data-remote-news-needs={list.reduce((sum, one) => sum + one.needs, 0)}>
          {finding ? (
            <span className="flex min-h-11 items-center gap-2 px-4 text-muted pointer-fine:min-h-8">
              <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
              Looking for the message…
            </span>
          ) : (
            <>
              <button type="button" onClick={() => chat.goToNews(list)} aria-label={newsWords(list, side)} className="flex min-h-11 min-w-0 items-center gap-1.5 rounded-l-full pl-4 font-medium active:bg-selected pointer-fine:min-h-8" data-remote-news-go={side}>
                <Arrow className={`size-4 shrink-0 ${needs ? 'text-warn' : 'text-muted'}`} aria-hidden />
                {needs && <span className="shrink-0 font-semibold text-warn">{needs}</span>}
                {needs && fresh && <span aria-hidden className="text-faint">·</span>}
                {fresh && <span className="truncate">{fresh}</span>}
              </button>
              <button type="button" onClick={chat.hideNews} aria-label="Hide until something newer comes in" className="flex min-h-11 w-11 shrink-0 items-center justify-center rounded-r-full text-muted active:bg-selected pointer-fine:min-h-8" data-remote-news-hide>
                <X className="size-4" aria-hidden />
              </button>
            </>
          )}
        </span>
      </div>
    );
  };
  return (
    <>
      {pill('above', above)}
      {pill('below', below)}
      <p role="status" className="sr-only" data-remote-news-said>
        {said}
      </p>
    </>
  );
}
