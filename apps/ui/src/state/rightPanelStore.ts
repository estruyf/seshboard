import { useLayoutEffect } from 'react';
import { create } from 'zustand';
import { clampAskWidth, paneOfTab, readTab, type PanelSizing, type RightTab } from '../components/ask/askWidth.ts';
import { useTerminals } from './terminalsStore.ts';

const TAB_KEY = 'ui.rightPanelTab';
const WIDTH_KEY = 'ui.askWidth';
const SIZING_KEY = 'ui.rightPanelSizing';

// Per window: kept in sessionStorage, so a reload keeps it and another window has its own.
const read = (key: string): string | null => {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Remembering is a convenience.
  }
};

// Half or side is a preference, not a window's layout: kept in localStorage, so it survives a restart and a new
// window starts with it.
const readSizing = (): PanelSizing => {
  try {
    return localStorage.getItem(SIZING_KEY) === 'half' ? 'half' : 'side';
  } catch {
    return 'side';
  }
};
const writeSizing = (sizing: PanelSizing) => {
  try {
    localStorage.setItem(SIZING_KEY, sizing);
  } catch {
    // Remembering is a convenience.
  }
};

/**
 * The right side's tab (when two or more of its panels are open) per session, and the panels' width per window. A
 * session that has not picked a tab starts on the one picked last in this window.
 */
interface RightPanelLayout {
  /** The tab picked last in this window, for sessions that have not picked one. */
  tab: RightTab;
  /** The tab in front in each session that picked one. */
  tabs: ReadonlyMap<string, RightTab>;
  /** The Ask panel's width, also of both panels as tabs. */
  width: number;
  /** Side: the dragged `width`. Half: half the session area, whatever the window's width (`panelWidthFor`). */
  sizing: PanelSizing;
  setSizing(sizing: PanelSizing): void;
  /**
   * The sessions whose side panel takes the whole session area (Full), for the panels without a Full of their own
   * (the empty panel, Ask, Agents, Commands, Note and mods' panes). Changes, Files and the browser keep theirs.
   */
  full: ReadonlySet<string>;
  /** The mods' panes and Agent's page open in each session on screen, as its view shows them: no store of ours opens those. */
  viewTabs: ReadonlyMap<string, readonly RightTab[]>;
  setFull(owner: string, full: boolean): void;
  /** `owner` is the session, or the window's own terminal. */
  setTab(owner: string, tab: RightTab): void;
  /** Dragging the edge (or a resize key) is Side again, at that width. */
  setWidth(width: number): void;
}

export const useRightPanel = create<RightPanelLayout>()((set) => ({
  tab: readTab(read(TAB_KEY)),
  tabs: new Map(),
  width: clampAskWidth(Number(read(WIDTH_KEY)), window.innerWidth),
  sizing: readSizing(),
  setSizing: (sizing) => {
    writeSizing(sizing);
    set({ sizing });
  },
  full: new Set(),
  viewTabs: new Map(),
  setFull: (owner, full) =>
    set((s) => {
      if (s.full.has(owner) === full) return s;
      const next = new Set(s.full);
      if (full) next.add(owner);
      else next.delete(owner);
      return { full: next };
    }),
  setTab: (owner, tab) => {
    write(TAB_KEY, tab);
    set((s) => ({ tab, tabs: new Map(s.tabs).set(owner, tab) }));
  },
  setWidth: (width) => {
    const next = clampAskWidth(width, window.innerWidth);
    write(WIDTH_KEY, String(next));
    writeSizing('side');
    set({ width: next, sizing: 'side' });
  },
}));

/** The tab a session's right side shows in front, when it has several open. */
export const frontTab = (owner: string): RightTab => {
  const { tabs, tab } = useRightPanel.getState();
  return tabs.get(owner) ?? tab;
};

/** Puts the session's panel in front without changing the window's default tab. */
export const restoreFront = (owner: string, tab: RightTab): void => useRightPanel.setState((s) => ({ tabs: new Map(s.tabs).set(owner, tab) }));

/** Until when a session's terminal that comes to the right leaves the front as it is: back or forward put it there, and says which panel is in front. */
const frontKeptUntil = new Map<string, number>();
export const keepFront = (owner: string): void => void frontKeptUntil.set(owner, Date.now() + 300);
export const frontKept = (owner: string): boolean => Date.now() < (frontKeptUntil.get(owner) ?? 0);

/** The session's side panel takes the whole session area (Full), for the panels that share it. */
export function useSidePanelFull(owner: string): boolean {
  return useRightPanel((s) => s.full.has(owner));
}

/** The panel each session's right side shows now, null for none: not always the tab picked last, which may be closed. */
const shownTabs = new Map<string, RightTab | null>();
export const setShownTab = (owner: string, tab: RightTab | null): void => void shownTabs.set(owner, tab);
export const shownTab = (owner: string): RightTab | null => shownTabs.get(owner) ?? null;

/** A mod's pane or Agent's page: a tab only the session's view knows to be open. */
export const isViewTab = (tab: RightTab): boolean => tab === 'agent-page' || paneOfTab(tab) !== null;

export function setViewTabs(owner: string, tabs: readonly RightTab[] | null): void {
  useRightPanel.setState((s) => {
    const viewTabs = new Map(s.viewTabs);
    if (tabs) viewTabs.set(owner, tabs);
    else viewTabs.delete(owner);
    return { viewTabs };
  });
}

/** Says which panel a session's view shows (`shownTab`), and which of its own it has open (`viewTabs`), for as long as the view is there. */
export function useShownTab(owner: string, tab: RightTab | null, open: readonly RightTab[]): void {
  useLayoutEffect(() => {
    setShownTab(owner, tab);
    return () => void shownTabs.delete(owner);
  }, [owner, tab]);
  const own = open.filter(isViewTab);
  useLayoutEffect(() => setViewTabs(owner, own), [owner, own.join(' ')]);
  // Apart from the one above: gone for a moment on every change, the history would note what was picked before.
  useLayoutEffect(() => () => setViewTabs(owner, null), [owner]);
}

/** The tab in front in a session, as it shows it. */
export function useRightTab(owner: string): RightTab {
  return useRightPanel((s) => s.tabs.get(owner) ?? s.tab);
}

/**
 * ⌘J, the rail's Terminal button and Toggle terminal: a terminal docked right and waiting behind another panel comes to
 * the front; otherwise it opens or closes. `owner`: the session, or the window's own terminal.
 */
export function toggleTerminalPanel(owner: string): void {
  const behind = document.querySelector(`[data-current-session="${CSS.escape(owner)}"] [data-rail-tool="terminal"][data-rail-state="behind"]`);
  if (behind) {
    useTerminals.getState().giveKeys(owner);
    return useRightPanel.getState().setTab(owner, 'terminal');
  }
  useTerminals.getState().togglePanel(owner);
}
