import { useEffect } from 'react';
import { OVERLAY_SELECTOR } from '../components/session/permissionKeys.ts';
import { listForView, useSidebarList } from './browserViewStore.ts';
import { companionWorld, entered, escapeLeaves, escapeStep, left, listStaysInView, mainStaysInView, threadStays, withJob, type ViewBefore } from './companionView.ts';
import { companionViewHistory, useCompanionView } from './companionViewStore.ts';
import { ensureCompanionSession, useCompanions } from './companionsStore.ts';
import { useComputers } from './computersStore.ts';
import { isRemoteRowId } from './remoteSelection.ts';
import { useSessions } from './sessionsStore.ts';
import { useSidebar } from './sidebarStore.ts';
import { leafIds, removeLeaves } from './tiling.ts';

/*
 * Entering and leaving a companion's view (#424, board 8), and what makes it leave by itself: opening anything outside
 * the companion's world. The rules are in `companionView.ts`.
 */

/** Set while the view itself changes what is on screen, so its own changes don't count as leaving. */
let applying = false;

/** Runs `change` without the view reacting to it (entering, leaving, back and forward). */
export function asCompanionView<T>(change: () => T): T {
  const was = applying;
  applying = true;
  try {
    return change();
  } finally {
    applying = was;
  }
}

/** What is on screen now, to put back on leaving. */
export function screenNow(): ViewBefore {
  const s = useSessions.getState();
  return { view: s.view, layout: s.layout, selectedId: s.selectedId, list: useSidebarList.getState().list, panel: useSidebar.getState().state };
}

/**
 * Enters a companion's view (a click on it on the rail, Open Nova): its chat in the main area, alone, and its world in
 * the panel, opened if it was closed. Another companion's view switches straight to this one; this companion's view
 * goes back to its chat. Its session starts first when it has none.
 */
export async function enterCompanionView(id: string): Promise<void> {
  const sessionId = await ensureCompanionSession(id);
  if (!sessionId || !useCompanions.getState().companions.some((c) => c.id === id)) return;
  asCompanionView(() => {
    useCompanionView.setState(entered(useCompanionView.getState(), id, screenNow()));
    useSessions.getState().showAlone(sessionId);
    useSidebarList.getState().setList('companion');
    useSidebar.getState().setState('open');
  });
}

/**
 * Back to everything with the companion: its whole chat, from one of its sessions or a job's thread (the panel's
 * header, the back arrow, its crumb).
 */
export function showCompanionChat(): void {
  pickCompanionJob(null);
}

/**
 * Picks a job in the panel: the chat shows only its messages (null: everything). The chat comes back first when one of
 * its sessions was open.
 */
export function pickCompanionJob(job: string | null): void {
  const state = useCompanionView.getState();
  const sessionId = useCompanions.getState().companions.find((c) => c.id === state.id)?.sessionId;
  if (!sessionId) return;
  asCompanionView(() => {
    useCompanionView.setState(withJob(state, job));
    const s = useSessions.getState();
    if (s.view !== 'session' || s.paneIds.length !== 1 || s.paneIds[0] !== sessionId) s.showAlone(sessionId);
  });
}

/**
 * A session of the companion's world, opened inside the view: the panel stays. One it started on a paired computer
 * opens as its remote row does (`openSession`), leaving that computer's page if it showed.
 */
export function openInCompanionView(sessionId: string): void {
  if (isRemoteRowId(sessionId)) useComputers.setState({ pageId: null, starting: null });
  asCompanionView(() => useSessions.getState().showAlone(sessionId));
}

/** A session is still there (a pane whose session was deleted meanwhile is left out on the way back). */
const sessionThere = (id: string) => useSessions.getState().sessions.has(id) || useSessions.getState().live.has(id);

/**
 * Leaves the view. With `restore` (Esc, Leave, Sessions on the rail) what was there before comes back exactly: the
 * view, the panes, the panel's list and whether it was open. Without, what you opened instead stays, and the panel
 * shows its list.
 */
export function leaveCompanionView({ restore = true }: { restore?: boolean } = {}): void {
  const state = useCompanionView.getState();
  if (state.id === null) return;
  const out = left(state, restore);
  asCompanionView(() => {
    useCompanionView.setState(out.next);
    const before = out.restore;
    if (before) {
      const layout = removeLeaves(before.layout, leafIds(before.layout).filter((id) => !sessionThere(id)));
      const ids = leafIds(layout);
      const selectedId = before.selectedId && ids.includes(before.selectedId) ? before.selectedId : (ids[0] ?? null);
      useSessions.setState({ view: before.view, layout, paneIds: ids, selectedId });
      useSidebarList.getState().setList(before.list);
      useSidebar.getState().setState(before.panel);
      return;
    }
    const list = useSidebarList.getState().list;
    if (list === 'companion') useSidebarList.getState().setList(listForView(useSessions.getState().view));
  });
}

/**
 * Back and forward (`navHistoryStore`): puts a place's view on or off as it was, without putting anything back (the
 * place itself says what is on screen).
 */
export function companionViewForHistory(id: string | null, was: ViewBefore | null = screenNow(), job: string | null = null): void {
  const state = useCompanionView.getState();
  if (id === null) return leaveCompanionView({ restore: false });
  if (state.id !== id) {
    useCompanionView.setState(entered(state, id, was ?? screenNow()));
    useSidebarList.getState().setList('companion');
  }
  useCompanionView.setState(withJob(useCompanionView.getState(), job));
}

/**
 * Leaves the view when something outside it opens: another view, Home, New session, a session that isn't the
 * companion's (search, a notification, a link), another list in the panel, or the companion deleted. Returns the stop.
 */
export function followCompanionView(): () => void {
  const check = () => {
    const { id } = useCompanionView.getState();
    if (applying || id === null) return;
    const companion = useCompanions.getState().companions.find((c) => c.id === id);
    if (!companion) return leaveCompanionView({ restore: true });
    if (!mainStaysInView(companion, useSessions.getState())) return leaveCompanionView({ restore: false });
    if (!listStaysInView(useSidebarList.getState().list)) return leaveCompanionView({ restore: false });
    const { job } = useCompanionView.getState();
    // The job's session went (the companion no longer lists it): back to everything.
    if (job && !threadStays(companion.started, job, false, false)) useCompanionView.setState(withJob(useCompanionView.getState(), null));
  };
  const stopSessions = useSessions.subscribe((s, prev) => {
    if (s.view !== prev.view || s.paneIds !== prev.paneIds) check();
    // The job's session was deleted while its thread shows: back to everything.
    const { job } = useCompanionView.getState();
    if (job && s.sessions !== prev.sessions) {
      const companion = useCompanions.getState().companions.find((c) => c.id === useCompanionView.getState().id);
      if (companion && !threadStays(companion.started, job, prev.sessions.has(job), s.sessions.has(job))) useCompanionView.setState(withJob(useCompanionView.getState(), null));
    }
  });
  const stopList = useSidebarList.subscribe((s, prev) => {
    if (s.list !== prev.list) check();
  });
  const stopCompanions = useCompanions.subscribe((s, prev) => {
    if (s.companions !== prev.companions && s.loaded) check();
  });
  return () => {
    stopSessions();
    stopList();
    stopCompanions();
  };
}

/**
 * Tells main whose view is on, with its world's sessions, so it holds notifications from outside it and sums them up
 * when you leave (`companionViewHold`). Only when that changes. Returns the stop.
 */
function reportCompanionView(): () => void {
  let last = 'null';
  const report = () => {
    const { id } = useCompanionView.getState();
    const companion = id ? useCompanions.getState().companions.find((c) => c.id === id) : null;
    const view = companion ? { name: companion.name, sessions: [...companionWorld(companion)] } : null;
    const text = JSON.stringify(view);
    if (text === last) return;
    last = text;
    window.seshboard?.reportCompanionView?.(view);
  };
  const stopView = useCompanionView.subscribe(report);
  const stopCompanions = useCompanions.subscribe(report);
  return () => {
    stopView();
    stopCompanions();
    if (last !== 'null') window.seshboard?.reportCompanionView?.(null);
  };
}

/** Where Esc was pressed, for `escapeLeaves`. */
function escapeTarget(): { target: 'composer' | 'field' | 'other'; composerEmpty: boolean } {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return { target: 'other', composerEmpty: true };
  const composer = el.closest<HTMLElement>('[data-composer]');
  if (composer) return { target: 'composer', composerEmpty: !(el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) || el.value.trim() === '' };
  const field = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el.isContentEditable;
  return { target: field ? 'field' : 'other', composerEmpty: true };
}

/**
 * The view's place in the window: it leaves when something outside it opens, and on Esc when nothing else uses the
 * key. Esc listens last (bubbling, on the window), so menus, dialogs, the message box and the cards answer it first.
 */
export function useCompanionViewSync(): void {
  useEffect(followCompanionView, []);
  useEffect(reportCompanionView, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (useCompanionView.getState().id === null) return;
      const leaves = escapeLeaves({
        key: event.key,
        defaultPrevented: event.defaultPrevented,
        overlayOpen: document.querySelector(`${OVERLAY_SELECTOR}, [data-popover]`) !== null,
        findOpen: document.querySelector('[data-find-bar]') !== null,
        ...escapeTarget(),
      });
      if (!leaves) return;
      event.preventDefault();
      // From a job's thread, Esc goes back to everything first.
      if (escapeStep(useCompanionView.getState()) === 'everything') showCompanionChat();
      else leaveCompanionView();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

// Back and forward go through these (`navHistoryStore` doesn't import this module).
companionViewHistory.screen = screenNow;
companionViewHistory.apply = companionViewForHistory;
companionViewHistory.quietly = asCompanionView;
