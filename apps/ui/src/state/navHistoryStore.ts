import { useEffect } from 'react';
import { create } from 'zustand';
import { guardMemoryEdits } from './memoryStore.ts';
import { emptyHistory, forget, land, PASSING_MS, record, sameStop, settle, step, type NavHistory, type NavPlace, type PanePanels } from './navHistory.ts';
import { panelsOf, showPanels, subscribePanels } from './navPanels.ts';
import { useComputers } from './computersStore.ts';
import { useDrafts } from './draftsStore.ts';
import { remoteSessionDraftKey } from './remoteDrafts.ts';
import { openedInDone } from './remoteElsewhereStore.ts';
import { parseRemoteRowId } from './remoteSelection.ts';
import { shownElsewhere, usePopouts } from './popoutsStore.ts';
import { useProjectPage } from './projectPageStore.ts';
import { useProjects } from './projectsStore.ts';
import { useSessions } from './sessionsStore.ts';
import { leafIds, removeLeaves } from './tiling.ts';
import { openUsage, useUsageView } from './usageViewStore.ts';
import { openCanvasView, useCanvasView } from './canvasViewStore.ts';
import { openThreadOf, useCompanionThread } from './companionThreadStore.ts';

export const useNavHistory = create<{ history: NavHistory }>()(() => ({ history: emptyHistory }));

/** The place on screen now. */
function currentPlace(): NavPlace {
  const s = useSessions.getState();
  switch (s.view) {
    case 'session': {
      const thread = openThreadOf(s.selectedId);
      const panels = leafIds(s.layout).sort().map((id) => [id, panelsOf(id)] as const).filter(([, { open }]) => open.length > 0);
      return { view: 'session', layout: s.layout, active: s.selectedId, ...(thread ? { thread } : {}), ...(panels.length ? { panels: Object.fromEntries(panels) } : {}) };
    }
    case 'settings':
      return { view: 'settings', section: s.settingsSection, from: s.settingsFrom };
    case 'project': {
      const { root, tab } = useProjectPage.getState();
      return root ? { view: 'project', root, tab } : { view: 'projects' };
    }
    case 'usage':
      return { view: 'usage', profileId: useUsageView.getState().profileId };
    case 'canvas': {
      const { id } = useCanvasView.getState();
      return id ? { view: 'canvas', id } : { view: 'session', layout: s.layout, active: s.selectedId };
    }
    case 'remote': {
      const { pageId } = useComputers.getState();
      return pageId ? { view: 'remote', computerId: pageId } : { view: 'session', layout: s.layout, active: s.selectedId };
    }
    default:
      return { view: s.view };
  }
}

/** A pane's session is still there: a local one this computer knows, or one its computer still lists or has in Done (`openedInDone`). */
function sessionExists(id: string): boolean {
  const remote = parseRemoteRowId(id);
  if (!remote) return useSessions.getState().sessions.has(id) || useSessions.getState().live.has(id);
  const { status, lists } = useComputers.getState();
  if (!status?.computers.some((c) => c.id === remote.computerId)) return false;
  return lists.get(remote.computerId)?.sessions.some((session) => session.id === remote.sessionId) || openedInDone(id) !== null;
}

function usable(place: NavPlace): boolean {
  if (place.view === 'session') {
    // With a session in a window of its own it waits, whole, until that window closes: shown without that pane, the entry would lose it.
    const ids = leafIds(place.layout);
    return place.layout === null || (ids.some(sessionExists) && !ids.some(shownElsewhere));
  }
  if (place.view === 'project') return useProjects.getState().projects.has(place.root);
  if (place.view === 'remote') return useComputers.getState().status?.computers.some((c) => c.id === place.computerId) ?? false;
  return true;
}

const NO_PANELS: PanePanels = { open: [], front: null };

/** Each session's panels when it was last on screen. */
const seen = new Map<string, PanePanels>();

function noteSeen(place: NavPlace): void {
  if (place.view === 'session') for (const id of leafIds(place.layout)) seen.set(id, place.panels?.[id] ?? NO_PANELS);
}

/** Puts a session's panels as an entry has them. One that opened while the session was out of sight (its agent showed a page) stays, as it was. */
function restorePanels(id: string, then: PanePanels): void {
  const now = panelsOf(id);
  const news = now.open.filter((tab) => !seen.get(id)?.open.includes(tab) && !then.open.includes(tab));
  showPanels(id, news.length ? { open: [...then.open, ...news], front: now.front } : then);
}

/** When back or forward last put a place on screen. */
let landedAt = 0;

/** Set while back or forward puts a place on screen, so the change isn't recorded as a new visit. */
let restoring = false;

function show(place: NavPlace) {
  switch (place.view) {
    case 'session': {
      // Panes whose sessions are gone are left out; the others keep their places.
      const layout = removeLeaves(place.layout, leafIds(place.layout).filter((id) => !sessionExists(id)));
      const active = place.active && layout && leafIds(layout).includes(place.active) ? place.active : (leafIds(layout)[0] ?? null);
      useSessions.setState({ view: 'session', layout, paneIds: leafIds(layout), selectedId: active });
      // The thread beside a companion's chat comes back with its place, or closes.
      if (active && active === place.active) useCompanionThread.getState().setThread(active, place.thread ?? null);
      // So do each pane's panels.
      for (const id of leafIds(layout)) restorePanels(id, place.panels?.[id] ?? NO_PANELS);
      break;
    }
    case 'settings':
      useSessions.setState({ view: 'settings', settingsSection: place.section, settingsFrom: place.from });
      break;
    case 'project':
      useProjectPage.setState({ root: place.root });
      useProjectPage.getState().setTab(place.tab);
      useSessions.getState().setView('project');
      break;
    case 'usage':
      openUsage(place.profileId);
      break;
    case 'remote':
      useComputers.getState().openPage(place.computerId);
      break;
    case 'canvas':
      openCanvasView(place.id);
      break;
    default:
      useSessions.getState().setView(place.view);
  }
}

/** The entry back (-1) or forward (1) that can still be shown and isn't what is on screen already (`here`); null at the end. */
const nextStop = (history: NavHistory, direction: 1 | -1, here: NavPlace) => step(history, direction, (place) => usable(place) && !sameStop(place, here));

/** There is a place back (-1) or forward (1) to go to. */
export const canGoInHistory = (history: NavHistory, direction: 1 | -1): boolean => nextStop(history, direction, currentPlace()) !== null;

/** Whether Back (-1) or Forward (1) has somewhere to go: the title bar's buttons and the palette's commands. */
export function useCanGoInHistory(direction: 1 | -1): boolean {
  const history = useNavHistory((s) => s.history);
  // A session's own window closing brings its entries back.
  usePopouts((s) => s.ids);
  // A session or project that went away changes this too, but rarely: the next visit or step settles it.
  return canGoInHistory(history, direction);
}

/**
 * After a step that closed the panel you were typing in (Ask, the note), the message box takes the keys, as after its ×:
 * with the focus on nothing they are shortcuts, which can mark the session done or answer its agent.
 */
function keepTyping(): void {
  const { selectedId } = useSessions.getState();
  if (!selectedId || !document.activeElement?.matches('input, textarea, [contenteditable]')) return;
  // Once the panel is gone from the page.
  requestAnimationFrame(() => {
    const now = useSessions.getState();
    if (now.view !== 'session' || now.selectedId !== selectedId || document.activeElement !== document.body) return;
    const remote = parseRemoteRowId(selectedId);
    useDrafts.getState().requestFocus(remote ? remoteSessionDraftKey(remote.computerId, remote.sessionId) : selectedId);
  });
}

/** Back (-1) or forward (1) through the places shown, as the mouse's back and forward buttons do. */
export function goInHistory(direction: 1 | -1): void {
  if (!canGoInHistory(useNavHistory.getState().history, direction)) return;
  // With unsaved memory edits this runs after the question, so it reads the history then.
  guardMemoryEdits(() => {
    keepTyping();
    const left = currentPlace();
    let { history } = useNavHistory.getState();
    for (let index = nextStop(history, direction, left); index !== null; index = nextStop(history, direction, left)) {
      const landed = goTo(history, index);
      if (!sameStop(landed.entries[index]!, left)) return;
      // Nothing changed on screen (its panel is in a window of its own now, its other pane is gone): that entry goes, and on to the next.
      history = forget({ ...landed, index: history.index }, index);
      useNavHistory.setState({ history });
    }
  });
}

/** Back or forward to a place that is in the history, over the ones between. */
export function goToPlace(place: NavPlace): void {
  guardMemoryEdits(() => {
    const { history } = useNavHistory.getState();
    const index = history.entries.indexOf(place);
    if (index >= 0) goTo(history, index);
  });
}

function goTo(history: NavHistory, index: number): NavHistory {
  restoring = true;
  try {
    show(history.entries[index]!);
  } finally {
    restoring = false;
  }
  landedAt = Date.now();
  const place = currentPlace();
  noteSeen(place);
  const landed = land(history, index, place);
  useNavHistory.setState({ history: landed });
  return landed;
}

/** Runs on every change of the stores (sessions change all the time), so it only sets anything when the place did. */
const note = () => {
  if (restoring) return;
  const { history } = useNavHistory.getState();
  const place = currentPlace();
  const now = Date.now();
  noteSeen(place);
  const next = (now - landedAt < PASSING_MS ? settle(history, place) : null) ?? record(history, place, now);
  if (next !== history) useNavHistory.setState({ history: next });
};

/** Records the place on screen now and every place shown after it; returns what stops it. */
export function startRecording(): () => void {
  note();
  const stopSessions = useSessions.subscribe(note);
  const stopProject = useProjectPage.subscribe(note);
  // The Usage view's profile is part of its place.
  const stopUsage = useUsageView.subscribe(note);
  // So is the computer page on screen.
  const stopComputers = useComputers.subscribe(note);
  // And the canvas on screen.
  const stopCanvas = useCanvasView.subscribe(note);
  // And the thread open beside a companion's chat.
  const stopThread = useCompanionThread.subscribe(note);
  // And each pane's panels.
  const stopPanels = subscribePanels(note);
  return () => {
    stopPanels();
    stopThread();
    stopCanvas();
    stopSessions();
    stopProject();
    stopUsage();
    stopComputers();
  };
}

/** Something on top (a dialog, menu or popover) keeps the mouse to itself. */
const overlayOpen = () => document.querySelector('[aria-modal="true"], [role="menu"], [data-popover]') !== null;

/** A press of the mouse's back (-1) or forward (1) button, in the window or handed over by a browser page. */
export function pressSideButton(direction: 1 | -1): void {
  if (!overlayOpen()) goInHistory(direction);
}

/**
 * Remembers the places shown, and steps through them with the mouse's back and forward buttons (buttons 3 and 4,
 * on macOS and Windows alike).
 */
export function useNavHistorySync(): void {
  useEffect(() => {
    const stopRecording = startRecording();
    const isSide = (event: MouseEvent) => event.button === 3 || event.button === 4;
    // Chromium would otherwise act on the press itself.
    const onDown = (event: MouseEvent) => {
      if (isSide(event)) event.preventDefault();
    };
    const onUp = (event: MouseEvent) => {
      if (!isSide(event)) return;
      event.preventDefault();
      pressSideButton(event.button === 3 ? -1 : 1);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('mouseup', onUp);
    return () => {
      stopRecording();
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);
}
