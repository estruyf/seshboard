import { NAV_RAIL_ITEMS, type NavRailItem, type NavRailSlot } from '@seshboard/protocol/bridge';
import type { MainView } from '../../state/sessionsStore.ts';

/*
 * The nav rail at the window's left edge: which items show, in what order, and what a click on a list does. Pure,
 * with tests. New session (first) and Settings (last) always show and never move, so they are not in these lists.
 */

/**
 * A row of the rail between New session and Settings: an item, one of your canvases, the short line after Home, or the
 * space that pushes the rest down.
 */
export type NavRailEntry = { kind: 'item'; id: NavRailItem } | { kind: 'canvas'; id: `~${string}` } | { kind: 'companion'; id: `@${string}` } | { kind: 'divider' } | { kind: 'spacer' };

/** The items that apply now: Browser while it is turned on, Computers with Remote or a paired computer, Running with the focus limit, Canvases with a canvas of yours on. */
export type NavRailAvailable = Record<'browser' | 'computers' | 'running', boolean> & { canvases?: boolean };

/** What switches the main area or the panel's list: after Home, a line before the first of these. */
const VIEWS: readonly NavRailItem[] = ['sessions', 'upcoming', 'triggers', 'activity', 'canvases', 'browser'];
/** What sits at the bottom, above Settings, by default: the space goes above the last run of these. */
const BOTTOM: readonly NavRailItem[] = ['projects', 'computers', 'running'];

/** Whether a place on the rail is one of your canvases (`~name`) rather than an item. */
export const isCanvasSlot = (slot: NavRailSlot): slot is `~${string}` => slot.startsWith('~');

/**
 * `order` with `canvases` in it: each where you dragged it, or, without a place yet, after the canvases that follow the
 * Canvases item (in `canvases`' order). The places of canvases not in `canvases` are left out.
 */
export function withCanvases(order: readonly NavRailSlot[], canvases: readonly string[]): NavRailSlot[] {
  const kept = order.filter((slot) => !isCanvasSlot(slot) || canvases.includes(slot));
  const loose = canvases.filter((id) => !kept.includes(id as NavRailSlot)) as NavRailSlot[];
  if (!loose.length) return kept;
  const item = kept.indexOf('canvases');
  let at = item === -1 ? kept.length : item + 1;
  while (at < kept.length && isCanvasSlot(kept[at]!)) at++;
  return [...kept.slice(0, at), ...loose, ...kept.slice(at)];
}

/** Whether a place on the rail is a companion pinned to it (`@id`). */
export const isCompanionSlot = (slot: NavRailSlot): slot is `@${string}` => slot.startsWith('@');

/**
 * `order` with the pinned companions (`@id`, in pin order) in it: each where you dragged it, or, without a place yet,
 * right under Sessions after the companions already there (at the top without Sessions). Companions no longer pinned
 * are left out.
 */
export function withCompanions(order: readonly NavRailSlot[], companions: readonly string[]): NavRailSlot[] {
  const kept = order.filter((slot) => !isCompanionSlot(slot) || companions.includes(slot));
  const loose = companions.filter((id) => !kept.includes(id as NavRailSlot)) as NavRailSlot[];
  if (!loose.length) return kept;
  let at = kept.indexOf('sessions') + 1;
  while (at > 0 && at < kept.length && isCompanionSlot(kept[at]!)) at++;
  return [...kept.slice(0, at), ...loose, ...kept.slice(at)];
}

/** Where the bottom group starts in `slots`: the last run of Projects, Computers and Running (the length without one). */
export function bottomStart(slots: readonly NavRailSlot[]): number {
  let bottom = slots.length;
  while (bottom > 0 && BOTTOM.includes(slots[bottom - 1] as NavRailItem)) bottom--;
  return bottom;
}

/**
 * The rail's rows in `order`, with the `canvases` on the bar (`withCanvases`), without the hidden items and the ones that
 * don't apply. A line follows Home while a view comes right after it; the space sits above the bottom group (`bottomStart`,
 * at the end without one).
 */
export function navRailEntries(available: NavRailAvailable, hidden: readonly NavRailItem[] = [], order: readonly NavRailSlot[] = NAV_RAIL_ITEMS, canvases: readonly string[] = [], companions: readonly string[] = []): NavRailEntry[] {
  const applies = (id: NavRailItem) => (id === 'browser' || id === 'computers' || id === 'running' ? available[id] : id === 'canvases' ? available.canvases === true : true);
  const shown = withCompanions(withCanvases(order, canvases), companions).filter((id) => isCanvasSlot(id) || isCompanionSlot(id) || (applies(id as NavRailItem) && !hidden.includes(id as NavRailItem)));
  const bottom = bottomStart(shown);
  const entries: NavRailEntry[] = [];
  shown.forEach((id, i) => {
    if (i === bottom) entries.push({ kind: 'spacer' });
    entries.push(isCanvasSlot(id) ? { kind: 'canvas', id } : isCompanionSlot(id) ? { kind: 'companion', id } : { kind: 'item', id });
    const next = shown[i + 1];
    if (id === 'home' && i + 1 < bottom && next !== undefined && (isCanvasSlot(next) || isCompanionSlot(next) || VIEWS.includes(next as NavRailItem))) entries.push({ kind: 'divider' });
  });
  if (bottom === shown.length) entries.push({ kind: 'spacer' });
  return entries;
}

/** The items and canvases the rail lists, in order (no lines or space). */
export const navRailIds = (entries: readonly NavRailEntry[]): NavRailSlot[] => entries.flatMap((entry) => (entry.kind === 'item' || entry.kind === 'canvas' || entry.kind === 'companion' ? [entry.id] : []));

/** What the panel can list, each with its item on the rail (Settings too; a companion's world with its face, in its view). */
export type NavList = 'sessions' | 'browser' | 'projects' | 'upcoming' | 'triggers' | 'activity' | 'settings' | 'running' | 'canvases' | 'companion';

/**
 * A click on an item with a list (every item but New session, Home and Computers): with the panel closed it opens on that list, open
 * on another list it switches, open on this one it closes.
 */
export function navClick(item: NavList, current: { panelOpen: boolean; list: NavList }): 'open' | 'switch' | 'close' {
  if (!current.panelOpen) return 'open';
  return current.list === item ? 'close' : 'switch';
}

/** The views an item's page is (Projects has two: the list and a project). Items with only a list have none. */
const PAGES: Partial<Record<NavList, readonly MainView[]>> = {
  sessions: ['session'],
  projects: ['projects', 'project'],
  upcoming: ['upcoming'],
  triggers: ['triggers'],
  activity: ['activity'],
  browser: ['browser'],
};

/**
 * What a click on an item does to the main area (#424): `show` its page, `close-settings` when its page is already
 * behind Settings, or nothing (its page is on screen, or it has only a list). Settings is a sheet over the view it
 * opened from, so a page under it counts as shown only once Settings closes: an item with a page never leaves
 * Settings open. Settings itself (`show` while it is closed) closes on its second click (`navClick`).
 */
export function navPageStep(item: NavList, main: { view: MainView; settingsFrom: MainView }): 'show' | 'close-settings' | null {
  if (item === 'settings') return main.view === 'settings' ? null : 'show';
  const pages = PAGES[item];
  if (!pages) return null;
  const behind = main.view === 'settings' ? main.settingsFrom : main.view;
  if (!pages.includes(behind)) return 'show';
  return main.view === 'settings' ? 'close-settings' : null;
}

/**
 * Whether an item with a list is the selected one: the panel shows its list. Sessions gives way to a companion on the
 * rail while that companion's chat is open (`companionOpen`), so only one place on the rail is selected.
 */
export function navItemSelected(item: NavList, current: { panelOpen: boolean; list: NavList; companionOpen: boolean }): boolean {
  if (!current.panelOpen || current.list !== item) return false;
  return !(item === 'sessions' && current.companionOpen);
}

/** The hidden items after a check in the Customize menu: hidden again or shown again, in the default order. */
export const toggleNavItem = (hidden: readonly NavRailItem[], item: NavRailItem): NavRailItem[] =>
  NAV_RAIL_ITEMS.filter((id) => (id === item ? !hidden.includes(id) : hidden.includes(id)));

/**
 * The order after `item` moved to `to` among the items the rail shows (`shown`, as `dropIndex` counts): it lands before
 * the shown item that follows it, or after the one before it when it ends up last. Items not on the rail keep their places.
 */
export function moveNavItem<T extends string>(order: readonly T[], item: T, to: number, shown: readonly T[] = order): T[] {
  const moved = shown.filter((id) => id !== item);
  moved.splice(Math.max(0, Math.min(to, moved.length)), 0, item);
  const at = moved.indexOf(item);
  const next = moved[at + 1];
  const previous = moved[at - 1];
  const rest = order.filter((id) => id !== item);
  const index = next !== undefined && rest.includes(next) ? rest.indexOf(next) : previous !== undefined && rest.includes(previous) ? rest.indexOf(previous) + 1 : -1;
  return index === -1 ? [...order] : [...rest.slice(0, index), item, ...rest.slice(index)];
}

/** Where ⌥↑ (-1) or ⌥↓ (1) moves an item among the shown `ids`; null at either end (New session and Settings don't move). */
export function stepNavItem<T extends string>(ids: readonly T[], item: T, step: 1 | -1): number | null {
  const at = ids.indexOf(item);
  const to = at + step;
  return at === -1 || to < 0 || to >= ids.length ? null : to;
}

/** Customize › Reset to default: every item, in the default order, and your canvases back below the Canvases item. */
export const resetNav = (): { navRailOrder: NavRailSlot[]; navRailHidden: NavRailItem[] } => ({ navRailOrder: [...NAV_RAIL_ITEMS], navRailHidden: [] });

/** The names the Customize menu and the tooltips use. */
export const NAV_RAIL_NAMES: Record<NavRailItem, string> = {
  home: 'Home',
  sessions: 'Sessions',
  upcoming: 'Upcoming',
  triggers: 'Triggers',
  activity: 'Activity',
  canvases: 'Canvases',
  browser: 'Browser',
  projects: 'Projects',
  computers: 'Computers',
  running: 'Running',
};
