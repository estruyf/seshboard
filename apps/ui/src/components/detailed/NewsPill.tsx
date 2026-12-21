import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ArrowDown, ArrowUp, LoaderCircle, X } from 'lucide-react';
import { newsLabel, newsMarks, newsOutside, newsSince, newsWords, pillPlaces, type ChatNews, type NewsMarks, type RowPlace } from '@seshboard/protocol/client';
import { useStableCallback } from '../../lib/useStableCallback.ts';
import { useCompanionNews } from '../../state/companionNewsStore.ts';
import { Button } from '../ui/Button.tsx';
import { useDetailed } from './DetailedChatContext.ts';

const NOT_HIDDEN: NewsMarks = {};
/** The fade over the message box covers this much of the end of the view. */
const FADE = 24;
/** From the edges of the view: at the end, clear of Jump to latest under it. */
const TOP = 8;
const BOTTOM = 48;
/** What the pill takes, with a little room around it. */
const PILL = 34;
/** `room` while Find is open: its bar is over the top of the conversation. */
export const FIND_ROOM = 44;
/** A screen reader hears the pill once it has stood still for this long, not every step of a scroll. */
const SAY_AFTER_MS = 800;

interface Sides {
  above: readonly ChatNews[];
  below: readonly ChatNews[];
  top: number;
  bottom: number;
}
const NONE: Sides = { above: [], below: [], top: TOP, bottom: BOTTOM };
const sameList = (a: readonly ChatNews[], b: readonly ChatNews[]) => a.length === b.length && a.every((one, i) => one === b[i]);
const same = (a: Sides, b: Sides) => a.top === b.top && a.bottom === b.bottom && sameList(a.above, b.above) && sameList(a.below, b.below);

/**
 * What Messages has for you out of sight, as in Slack: a pill at the top for what is further up and one at the end for
 * what is further down. It floats, so it never moves the conversation, and it marks nothing as read. `rowPlace`: where a
 * row is in the view now; `room`: what already floats at the top.
 */
export function NewsPill({ scroller, rowPlace, room = 0 }: { scroller: RefObject<HTMLElement | null>; rowPlace(row: string): RowPlace | null; room?: number }) {
  const chat = useDetailed();
  const hidden = useCompanionNews((s) => s.hidden[chat.chat] ?? NOT_HIDDEN);
  // The thread that is open is in sight, wherever its message is.
  const news = useMemo(() => chat.news.filter((one) => one.thread === null || one.thread !== chat.open), [chat.news, chat.open]);
  const [sides, setSides] = useState<Sides>(NONE);
  const measure = useStableCallback(() => {
    const el = scroller.current;
    // Behind a thread in its place it has no size: it stays as it was.
    if (!el?.clientHeight) return;
    const line = news.length ? el.querySelector('[data-thread-new-divider]')?.getBoundingClientRect() : undefined;
    const top = line && el.getBoundingClientRect().top;
    const at = pillPlaces(line ? { top: line.top - top!, bottom: line.bottom - top! } : null, el.clientHeight, { top: TOP + room, bottom: BOTTOM }, PILL);
    // The view can have a strip over it, inside what the pill is placed in.
    const next = { ...newsOutside(news, (one) => rowPlace(one.row), el.clientHeight - FADE), top: at.top + el.offsetTop, bottom: at.bottom };
    setSides((now) => (same(now, next) ? now : next));
  });
  useLayoutEffect(measure);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let frame = 0;
    const soon = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    const observer = new ResizeObserver(soon);
    observer.observe(el);
    // The list grows as its rows are measured, and when something in it opens.
    for (const child of el.children) observer.observe(child);
    el.addEventListener('scroll', soon, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      el.removeEventListener('scroll', soon);
    };
  }, [scroller, measure]);

  const shown = (list: readonly ChatNews[]) => (list.some((one) => newsSince(one, hidden)) ? list : []);
  const above = shown(sides.above);
  const below = shown(sides.below);
  const words = chat.finding ? 'Looking for the message' : [above.length > 0 && newsWords(above, 'above'), below.length > 0 && newsWords(below, 'below')].filter(Boolean).join('. ');
  const [said, setSaid] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSaid(words), SAY_AFTER_MS);
    return () => clearTimeout(timer);
  }, [words]);
  const pill = (side: 'above' | 'below', list: readonly ChatNews[]) => {
    if (!list.length && !(chat.finding && side === 'above')) return null;
    const { needs, fresh } = newsLabel(list);
    const Arrow = side === 'above' ? ArrowUp : ArrowDown;
    return (
      <div className="pointer-events-none absolute inset-x-0 z-10 flex justify-center px-10" style={side === 'above' ? { top: sides.top } : { bottom: sides.bottom }}>
        <span className={`overlay pointer-events-auto flex max-w-full min-w-0 items-center rounded-lg border p-px ${needs ? 'border-warn!' : ''}`} data-news-pill={side} data-news-needs={needs ? list.reduce((sum, one) => sum + one.needs, 0) : 0} data-news-fresh={list.filter((one) => !one.needs).length}>
          {chat.finding ? (
            <Button variant="quiet" size="sm" icon={<LoaderCircle size={13} className="animate-spin motion-reduce:animate-none" aria-hidden />} aria-busy className="min-w-0">
              Looking for the message…
            </Button>
          ) : (
            <>
              <Button variant="quiet" size="sm" icon={<Arrow size={13} aria-hidden className={`shrink-0 ${needs ? 'text-warn' : ''}`} />} onClick={() => chat.goToNews(list)} shortcut="companion.news-next" aria-label={newsWords(list, side)} data-tooltip={list.length > 1 ? 'Go to the next one' : 'Go to it'} className="min-w-0" data-news-go={side}>
                <span className="flex min-w-0 items-center gap-1.5">
                  {needs && (
                    <span className="flex shrink-0 items-center gap-1.5 font-semibold text-warn">
                      <span aria-hidden className="size-1.5 rounded-full bg-warn" />
                      {needs}
                    </span>
                  )}
                  {needs && fresh && <span aria-hidden className="text-faint">·</span>}
                  {fresh && <span className="truncate font-medium text-text">{fresh}</span>}
                </span>
              </Button>
              <Button variant="quiet" size="sm" iconOnly icon={<X size={13} aria-hidden />} aria-label="Hide until something newer comes in" onClick={() => useCompanionNews.getState().hide(chat.chat, newsMarks(chat.news))} className="shrink-0" data-news-hide />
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
      <p role="status" className="sr-only" data-news-said>
        {said}
      </p>
    </>
  );
}
