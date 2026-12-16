import { useEffect, type RefObject } from 'react';
import { activeSection } from './outline.ts';
import { useSettingsOutline, type OutlineItem } from './outlineStore.ts';

/** The headings a page marks as its sections. */
const HEADING = '[data-settings-heading]';

const sameItems = (a: readonly OutlineItem[], b: readonly OutlineItem[]) => a.length === b.length && a.every((item, i) => item.id === b[i]!.id && item.label === b[i]!.label);

/**
 * Reads the sections of the Settings page in `scroller` (each heading marked `data-settings-heading`) into the outline
 * store, follows which one is being read as the page scrolls, and scrolls to one when the outline asks. Pages fill in
 * as their data arrives, so the headings are read again when the page changes. `page` resets it; `off` (searching)
 * empties it.
 */
export function useSettingsOutlineOf(scroller: RefObject<HTMLDivElement | null>, page: string, off: boolean): void {
  useEffect(() => {
    const root = scroller.current;
    const store = useSettingsOutline.getState();
    if (!root || off) {
      store.set({ page: null, items: [], active: null, scrollTo: null });
      return;
    }
    let headings: HTMLElement[] = [];
    /** Set by a click in the outline: that section stays marked while the smooth scroll runs. */
    let pinned: { id: string; until: number } | null = null;
    const read = () => {
      headings = [...root.querySelectorAll<HTMLElement>(HEADING)].filter((el) => el.offsetParent !== null);
      const items = headings.map((el, i) => {
        el.dataset.settingsHeadingId ||= `${page}-${i}`;
        return { id: el.dataset.settingsHeadingId, label: el.dataset.settingsHeading || el.textContent?.trim() || '' };
      });
      if (!sameItems(useSettingsOutline.getState().items, items) || useSettingsOutline.getState().page !== page) useSettingsOutline.getState().set({ page, items });
      follow();
    };
    const follow = () => {
      if (pinned && Date.now() < pinned.until) return;
      pinned = null;
      const top = root.getBoundingClientRect().top;
      const atBottom = root.scrollTop > 0 && root.scrollTop + root.clientHeight >= root.scrollHeight - 2;
      const index = activeSection(headings.map((el) => el.getBoundingClientRect().top - top), atBottom);
      const active = headings[index]?.dataset.settingsHeadingId ?? null;
      if (useSettingsOutline.getState().active !== active) useSettingsOutline.getState().set({ active });
    };
    const scrollTo = (id: string) => {
      const heading = headings.find((el) => el.dataset.settingsHeadingId === id);
      if (!heading) return;
      const target = heading.closest('section') ?? heading;
      const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      pinned = { id, until: Date.now() + (smooth ? 700 : 0) };
      useSettingsOutline.getState().set({ active: id });
      root.scrollTo({ top: root.scrollTop + target.getBoundingClientRect().top - root.getBoundingClientRect().top - 8, behavior: smooth ? 'smooth' : 'auto' });
    };
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(read);
    };
    const onScroll = () => requestAnimationFrame(follow);
    const observer = new MutationObserver(later);
    observer.observe(root, { childList: true, subtree: true });
    root.addEventListener('scroll', onScroll, { passive: true });
    store.set({ scrollTo });
    read();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      root.removeEventListener('scroll', onScroll);
      useSettingsOutline.getState().set({ page: null, items: [], active: null, scrollTo: null });
    };
  }, [scroller, page, off]);
}
