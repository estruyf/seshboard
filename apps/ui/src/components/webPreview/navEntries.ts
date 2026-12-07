import type { PageNavigation } from '@seshboard/protocol/bridge';

/** An entry the Back or Forward menu offers: where it goes (`index` in the page's list) and what it shows. */
export interface NavEntry {
  index: number;
  url: string;
  title: string;
}

/** How many entries the menus on Back and Forward list, nearest first. */
export const NAV_MENU_MAX = 15;

/**
 * The entries behind the page (`back`, nearest first) or ahead of it, as the menu on Back or Forward lists them. None
 * when the index is out of the list.
 */
export function navEntries(nav: PageNavigation, direction: 'back' | 'forward', max = NAV_MENU_MAX): NavEntry[] {
  const { entries, index } = nav;
  if (index < 0 || index >= entries.length) return [];
  const out: NavEntry[] = [];
  const step = direction === 'back' ? -1 : 1;
  for (let i = index + step; i >= 0 && i < entries.length && out.length < max; i += step) out.push({ index: i, url: entries[i]!.url, title: entries[i]!.title });
  return out;
}
