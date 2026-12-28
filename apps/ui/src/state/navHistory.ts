import type { RightTab } from '../components/ask/askWidth.ts';
import type { ProjectTab } from './projectPageStore.ts';
import type { MainView, SettingsSection } from './sessionsStore.ts';
import { leafIds, type Tile } from './tiling.ts';

/** The panels a pane has open, and the one in front on the right side (null: none there, or one the history leaves out, such as a mod's pane). */
export interface PanePanels {
  open: readonly RightTab[];
  front: RightTab | null;
}

/** A place the main area can show, as the mouse's back and forward buttons return to it. Home is a session place with no session. */
export type NavPlace =
  /** `thread`: a job's thread was open beside the active companion chat (its job), a step of its own too. `panels`: of each pane that has any open, by its session. */
  | { view: 'session'; layout: Tile | null; active: string | null; thread?: string; panels?: Readonly<Record<string, PanePanels>> }
  | { view: 'new' }
  | { view: 'settings'; section: SettingsSection; from: Exclude<MainView, 'settings'> }
  | { view: 'projects' }
  | { view: 'project'; root: string; tab: ProjectTab }
  | { view: 'usage'; profileId: string | null }
  | { view: 'upcoming' }
  | { view: 'triggers' }
  | { view: 'activity' }
  | { view: 'browser' }
  /** One of your canvases across the main area, from the activity bar. */
  | { view: 'canvas'; id: string }
  /** A paired computer's page (its sessions are panes, in a session place). */
  | { view: 'remote'; computerId: string };

export interface NavHistory {
  entries: readonly NavPlace[];
  index: number;
  /** When the current entry was visited anew; 0 once back or forward landed on it. */
  at: number;
}

export const HISTORY_LIMIT = 50;
/** A place left this soon after it was visited was only passed through (⌃⇥ walking the sessions): the next one takes its entry. */
export const PASSING_MS = 600;

export const emptyHistory: NavHistory = { entries: [], index: -1, at: 0 };

const samePlace = (a: NavPlace, b: NavPlace) => JSON.stringify(a) === JSON.stringify(b);

type SessionPlace = Extract<NavPlace, { view: 'session' }>;

const samePanes = (a: SessionPlace, b: SessionPlace) => JSON.stringify(leafIds(a.layout).sort()) === JSON.stringify(leafIds(b.layout).sort());

/** The same panels open, in any order. An unknown front (null) is no difference: the terminal docked elsewhere, or a mod's pane in front. */
function samePanels(a: SessionPlace['panels'] = {}, b: SessionPlace['panels'] = {}): boolean {
  return Object.keys({ ...a, ...b }).every((id) => {
    const [x, y] = [a[id], b[id]];
    return !!x && !!y && JSON.stringify([...x.open].sort()) === JSON.stringify([...y.open].sort()) && (x.front === y.front || !x.front || !y.front);
  });
}

/** Another arrangement, sizes or active pane of the same sessions: it changes the entry instead of adding one. */
export function sameStop(a: NavPlace, b: NavPlace): boolean {
  // The same sessions in any arrangement (panes moved, swapped, resized, another one active) are the same stop; opening or closing a pane is a new one.
  // So is opening another job's thread beside a companion's chat, and opening, closing or switching a panel in a pane.
  if (a.view === 'session' && b.view === 'session') return (a.thread ?? null) === (b.thread ?? null) && samePanes(a, b) && samePanels(a.panels, b.panels);
  if (a.view === 'project' && b.view === 'project') return a.root === b.root && a.tab === b.tab;
  if (a.view === 'settings' && b.view === 'settings') return a.section === b.section;
  // Another remote session is another stop, as another local one is.
  if (a.view === 'remote' && b.view === 'remote') return a.computerId === b.computerId;
  if (a.view === 'canvas' && b.view === 'canvas') return a.id === b.id;
  return a.view === b.view;
}

const replaceCurrent = (history: NavHistory, place: NavPlace, at: number): NavHistory => ({
  entries: history.entries.map((entry, i) => (i === history.index ? place : entry)),
  index: history.index,
  at,
});

/** Records the place now on screen: a new entry (dropping anything ahead of it), or the current one changed. */
export function record(history: NavHistory, place: NavPlace, now: number): NavHistory {
  const current = history.entries[history.index];
  if (current && samePlace(current, place)) return history;
  if (current && sameStop(current, place)) return replaceCurrent(history, place, history.at);
  if (current && history.at && now - history.at < PASSING_MS) {
    // Opened and closed again at once (a panel): back where it was, not a second entry of the same place.
    const before = history.entries[history.index - 1];
    if (before && samePlace(before, place)) return { entries: history.entries.slice(0, history.index), index: history.index - 1, at: 0 };
    return replaceCurrent(history, place, now);
  }
  const entries = [...history.entries.slice(0, history.index + 1), place].slice(-HISTORY_LIMIT);
  return { entries, index: entries.length - 1, at: now };
}

/** The history once back or forward put the entry at `index` on screen: the entry becomes `place`, what really came, and what is ahead stays. */
export const land = (history: NavHistory, index: number, place: NavPlace): NavHistory => replaceCurrent({ ...history, index }, place, 0);

/** The history without the entry at `index`, on the entry `history` is on. */
export const forget = (history: NavHistory, index: number): NavHistory => ({
  ...history,
  entries: history.entries.filter((_, i) => i !== index),
  index: history.index > index ? history.index - 1 : history.index,
});

/**
 * The history after a change just after landing: panels the view opens by itself as it comes back (a companion's canvas)
 * belong to the entry, so what is ahead stays. Null when it is another place.
 */
export function settle(history: NavHistory, place: NavPlace): NavHistory | null {
  const current = history.entries[history.index];
  if (current?.view !== 'session' || place.view !== 'session' || !samePanes(current, place)) return null;
  return samePlace(current, place) ? history : replaceCurrent(history, place, 0);
}

/** The entry back (-1) or forward (1) that can still be shown, skipping sessions and projects that are gone; null at the end. */
export function step(history: NavHistory, direction: 1 | -1, usable: (place: NavPlace) => boolean): number | null {
  for (let i = history.index + direction; i >= 0 && i < history.entries.length; i += direction) {
    if (usable(history.entries[i]!)) return i;
  }
  return null;
}

/**
 * The Settings entry a project page was opened from (Memory's list of projects), whatever tabs were opened in it since,
 * or null. Closing Settings opened over the same project also puts it right after Settings: that is a return, not an
 * open from Settings.
 */
export function settingsOrigin(history: NavHistory, root: string | null): Extract<NavPlace, { view: 'settings' }> | null {
  const { entries, index } = history;
  const isIt = (place: NavPlace | undefined) => place?.view === 'project' && place.root === root;
  if (!isIt(entries[index])) return null;
  let i = index;
  while (isIt(entries[i])) i--;
  const before = entries[i];
  if (before?.view !== 'settings') return null;
  while (entries[i]?.view === 'settings') i--;
  return before.from === 'project' && isIt(entries[i]) ? null : before;
}
