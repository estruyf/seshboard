import type { NamedCompanion } from '@seshboard/protocol/client';
import type { SidebarList } from './panelList.ts';
import type { MainView } from './sessionsStore.ts';
import type { SidebarState } from './sidebarWidth.ts';
import type { Tile } from './tiling.ts';

/*
 * A companion's view (#424, boards 8 to 10): a click on a companion pinned to the rail turns the window into its space.
 * The panel lists only its world, the main area is its chat (or one of its sessions), and the rest goes quiet until you
 * leave. These are the view's rules, pure so tests import them; `companionViewStore.ts` applies them.
 */

/** What was on screen before the view, put back exactly when you leave it. */
export interface ViewBefore {
  view: MainView;
  layout: Tile | null;
  selectedId: string | null;
  list: SidebarList;
  panel: SidebarState;
}

export interface CompanionViewState {
  /** The companion whose view is on (its id), or null for the normal view. */
  id: string | null;
  /** What to put back on leaving: what was there before the first companion's view, kept while you switch between them. */
  before: ViewBefore | null;
}

export const NO_COMPANION_VIEW: CompanionViewState = { id: null, before: null };

/** A companion's world: its own chat and the sessions it started. */
export function companionWorld(companion: Pick<NamedCompanion, 'sessionId' | 'started'>): Set<string> {
  return new Set([...(companion.sessionId ? [companion.sessionId] : []), ...companion.started.map((s) => s.sessionId)]);
}

export const inCompanionWorld = (companion: Pick<NamedCompanion, 'sessionId' | 'started'>, sessionId: string | null): boolean => sessionId !== null && companionWorld(companion).has(sessionId);

/**
 * The view after entering `id`'s: `now` is what is on screen. Switching from another companion's view keeps what was
 * there before the first one, so leaving goes all the way back.
 */
export function entered(state: CompanionViewState, id: string, now: ViewBefore): CompanionViewState {
  return { id, before: state.id !== null && state.before ? state.before : now };
}

/** The view after leaving, and what to put back (null: nothing, when it was off or you left by opening something else). */
export function left(state: CompanionViewState, restore: boolean): { next: CompanionViewState; restore: ViewBefore | null } {
  return { next: NO_COMPANION_VIEW, restore: state.id !== null && restore ? state.before : null };
}

/**
 * Whether the main area still belongs to the view: Settings over it (its ⋯ menu's Settings and Notes), or panes that
 * show only its chat and its sessions. Anything else (Home, New session, another view, a session that isn't its own,
 * opened from search, a notification or a link) leaves the view.
 */
export function mainStaysInView(companion: Pick<NamedCompanion, 'sessionId' | 'started'>, main: { view: MainView; paneIds: readonly string[] }): boolean {
  if (main.view === 'settings') return true;
  if (main.view !== 'session' || main.paneIds.length === 0) return false;
  const world = companionWorld(companion);
  return main.paneIds.every((id) => world.has(id));
}

/** Whether the panel's list still belongs to the view: its own, or Settings' sections while Settings is over it. */
export const listStaysInView = (list: SidebarList): boolean => list === 'companion' || list === 'settings';

/** Where Esc was pressed, for `escapeLeaves`. */
export interface EscapeContext {
  key: string;
  /** Something used the key already (a popup in the message box, a card's Not now, the find bar). */
  defaultPrevented: boolean;
  /** A menu, dialog, listbox or popover is open: Esc closes that. */
  overlayOpen: boolean;
  /** The find bar is open in the session. */
  findOpen: boolean;
  /** What has focus: the message box (and whether it is empty), another field, or anything else. */
  target: 'composer' | 'field' | 'other';
  composerEmpty: boolean;
}

/**
 * Esc leaves the view only when nothing else uses it: no menu, dialog, popup or find bar, not in a field, and in the
 * message box only while it is empty (what you typed is never lost, but a stray Esc mid-sentence shouldn't move you).
 */
export function escapeLeaves(ctx: EscapeContext): boolean {
  if (ctx.key !== 'Escape' || ctx.defaultPrevented || ctx.overlayOpen || ctx.findOpen) return false;
  if (ctx.target === 'field') return false;
  if (ctx.target === 'composer') return ctx.composerEmpty;
  return true;
}

/**
 * What Esc does in a companion's chat with a job's thread open beside it: it closes the thread first (from the thread's
 * or the chat's empty message box, or from anywhere that isn't a field), then leaves the view as `escapeLeaves` says.
 */
export function escapeAction(ctx: EscapeContext & { threadOpen: boolean }): 'close-thread' | 'leave' | null {
  if (ctx.key !== 'Escape' || ctx.defaultPrevented || ctx.overlayOpen || ctx.findOpen) return null;
  if (ctx.threadOpen && (ctx.target === 'other' || (ctx.target === 'composer' && ctx.composerEmpty))) return 'close-thread';
  return escapeLeaves(ctx) ? 'leave' : null;
}

/**
 * How a session's header shows in a companion's view: its chat (a slim header, no session actions, no tools rail), one
 * of its sessions (a back arrow and a breadcrumb), or as everywhere else (the view is off, or the session isn't its).
 */
export type ViewHeaderMode = 'chat' | 'inside' | null;

export function viewHeaderMode(companion: Pick<NamedCompanion, 'sessionId' | 'started'> | null, sessionId: string): ViewHeaderMode {
  if (!companion) return null;
  if (companion.sessionId === sessionId) return 'chat';
  return companion.started.some((s) => s.sessionId === sessionId) ? 'inside' : null;
}

/** The end of a session's line in the view: "Started by Nova", and "reports back" while it sends Nova its updates. */
export const startedByLine = (name: string, reportsBack: boolean): string => `Started by ${name}${reportsBack ? ', reports back' : ''}`;

/** The chat header's line: its agent, its profile and its reach ("Claude Code · Personal · its notes and 3 projects"). */
export function chatLine(agent: string, profile: string | null, reach: string): string {
  const where = reach === 'All projects' ? 'its notes and all projects' : reach === 'No projects' ? 'its notes' : `its notes and ${reach}`;
  return [agent, profile, where].filter(Boolean).join(' · ');
}
