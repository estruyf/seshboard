import { create } from 'zustand';
import type { Contract, LiveSession, SessionHostInfo, SessionsChanged, SessionsSnapshot, SessionSummary, RpcClient } from '@seshboard/protocol/client';
import { hostAsLive, isActiveHost } from './hostsStore.ts';
import { mergeSessionChanges, patchedSessions, withMark } from './sessionChanges.ts';
import * as panes from './paneState.ts';
import { shownElsewhere, showInMain } from './popoutsStore.ts';
import { leafIds, type Tile } from './tiling.ts';
import { useTilingArea } from './tilingArea.ts';
import type { DropTarget, Way } from './tilingGeometry.ts';
import type { RemoteRowInfo } from './remoteRows.ts';
import { useRunOn } from './runOnStore.ts';
import { toast } from './toastStore.ts';

/**
 * `project` is one project's page (`useProjectPage` says which); `projects` is the list of them; `remote` is a session
 * on another computer, or that computer's page (`useComputers` says which). `activity` is what you did per day, `upcoming` is everything queued and
 * scheduled (`useUpcoming` has its filters).
 */
export type MainView = 'session' | 'new' | 'settings' | 'projects' | 'project' | 'usage' | 'remote' | 'upcoming' | 'triggers' | 'activity' | 'browser' | 'canvas';
/** The pages of Settings, listed in its own sidebar (`settingsSections.ts`). */
export type SettingsSection = 'overview' | 'general' | 'theme' | 'notifications' | 'browser' | 'sessions' | 'profiles' | 'newSessions' | 'conversation' | 'usage' | 'memory' | 'remote' | 'extensions' | 'sync' | 'prompts' | 'pipelines' | 'triggers' | 'companions' | 'canvases' | 'mods' | 'diagnostics' | 'about';

/** Shown when there is no room for another pane (a session opened beside, or a pane dropped where it doesn't fit). */
const NO_ROOM = 'There is no room for that. Make the window larger or close a pane first.';

/** The panes as the pure functions in `paneState.ts` take them: the layout and the active pane's session. */
const now = (s: { layout: Tile | null; selectedId: string | null }): panes.PaneState => ({ layout: s.layout, active: s.selectedId });

/**
 * What a change of the panes sets: the layout, the sessions in it (the same array while they don't change, so
 * the sidebar doesn't redraw for a divider moving) and `selectedId`, which always follows the active pane.
 * Nothing at all when the panes didn't change.
 */
function apply(s: { layout: Tile | null; selectedId: string | null; paneIds: readonly string[] }, next: panes.PaneState) {
  if (next.layout === s.layout && next.active === s.selectedId) return {};
  const ids = leafIds(next.layout);
  const same = ids.length === s.paneIds.length && ids.every((id, k) => id === s.paneIds[k]);
  return { layout: next.layout, paneIds: same ? s.paneIds : ids, selectedId: next.active };
}

export interface SessionsState {
  sessions: Map<string, SessionSummary>;
  /** Live registry entries keyed by session id. */
  live: Map<string, LiveSession>;
  /** True once the engine finished its first scan of ~/.claude (until then the list is from cache). */
  complete: boolean;
  loaded: boolean;
  /** The session in the active pane (what ⌘O, the palette and notifications act on). Null: Home, no pane is open. */
  selectedId: string | null;
  /** The panes as a tree of splits (`tiling.ts`); a lone pane is a single leaf, null is Home. Every pane shows one session. */
  layout: Tile | null;
  /** The sessions open in the panes, in reading order (left to right, top to bottom). The same array until they change. */
  paneIds: readonly string[];
  view: MainView;
  /** The Settings page shown when Settings opens; kept while the app runs, so ⌘, returns to it. */
  settingsSection: SettingsSection;
  /** What Settings opened over: it stays on screen behind the Settings sheet, and closing Settings returns to it. */
  settingsFrom: Exclude<MainView, 'settings'>;
  /** Bumped each time New session is asked for (⌘N, the sidebar, the palette), so the view focuses its prompt even when already open. */
  newSessionRequest: number;
  filter: string;

  applySnapshot(snapshot: SessionsSnapshot): void;
  /** Applies `sessions.changed` events, oldest first, in one update (a burst of them arrives batched). */
  applyChanged(changes: readonly SessionsChanged[]): void;
  setLive(live: LiveSession[]): void;
  /**
   * Changes a session's summary here at once, ahead of the engine's `sessions.changed` (Mark as read, Archive), so the
   * focus counter and the sidebar follow the click right away. The engine's next update replaces it.
   */
  patchSummary(id: string, patch: Partial<Pick<SessionSummary, 'unread' | 'viewedAt' | 'archivedAt' | 'note'>>): void;
  /** Marks a session read or unread here at once, then in the engine. What the engine sent before it took the mark doesn't take it back. */
  markUnread(client: Pick<RpcClient<Contract>, 'call'> | null, id: string, unread: boolean): void;
  /** Shows a session in the active pane (or focuses the pane already showing it). */
  select(id: string | null): void;
  /** Opens a session in a new pane next to the active one (`planOpen`); with no room, says so in a toast instead. */
  openBeside(id: string): void;
  /** Drops a session on a part of a pane or along an edge of the window (`planDrop`): one already open moves there, a new one docks (or replaces a pane's session in its centre). With no room, says so. */
  dropOn(id: string, target: DropTarget): void;
  /** Closes the pane showing a session (the active one by default); its neighbours take the space. A lone pane stays. */
  closePane(id?: string): void;
  /** Closes every pane but the active one. */
  closeOtherPanes(): void;
  /** Closes the open session(s) and shows Home. A working session keeps running. */
  closeSession(): void;
  /** Closes the panes showing any of these sessions (after archiving them); the others take the space, and with none left, Home shows. */
  closeSessions(ids: readonly string[]): void;
  /** A session went on under another id (/clear): its pane shows the new one. */
  followSession(from: string, to: string): void;
  /** Shows Home: what needs you, what is working, and your projects. */
  goHome(): void;
  /** Makes the pane showing a session the active one. */
  focusPane(id: string): void;
  /** Makes the pane next door in a direction active. */
  focusWay(way: Way): void;
  /** Makes the next pane (or with -1 the one before) in reading order active. */
  focusNext(step?: 1 | -1): void;
  /** The active pane trades sessions with the next one; the active pane stays with its session. */
  swapPanes(): void;
  /** The split that holds the active pane turns the other way: side by side becomes stacked, and back. With no room for the result, says so in a toast. */
  flipSplit(): void;
  /** Replaces the layout with one of the same sessions in other sizes (a divider moved). */
  resizePanes(layout: Tile): void;
  setView(view: MainView): void;
  /** Opens Settings, on a given page or the last one shown. */
  openSettings(section?: SettingsSection): void;
  /** Closes Settings and returns to the view it opened over. */
  closeSettings(): void;
  /**
   * Opens the New session view and asks it to focus the prompt. It starts on this computer, or with `runOn: 'last'`
   * (the sidebar's +) on the computer picked last in Run on while a prompt typed for it there is not sent.
   */
  openNewSession(options?: { runOn?: 'here' | 'last' }): void;
  setFilter(filter: string): void;
}

/**
 * A session is open in one window at a time: one shown in another window (a pop-out, or the main window from a
 * pop-out) is brought to the front there instead of opening here.
 */
function showElsewhere(id: string): boolean {
  if (!shownElsewhere(id)) return false;
  window.seshboard?.showSession(id);
  return true;
}

/** Claude Code records `HEAD` when there is no branch (e.g. before the first commit); that is not a name worth showing. */
export const realBranch = (branch: string | null) => (branch && branch !== 'HEAD' ? branch : null);

/** The marks on their way to the engine (`markUnread`). It sends a session's new summary before it answers, so its answer ends one. */
const marks = new Map<string, { unread: boolean }>();

export const useSessions = create<SessionsState>()((set, get) => ({
  sessions: new Map(),
  live: new Map(),
  complete: false,
  loaded: false,
  selectedId: null,
  layout: null,
  paneIds: [],
  view: 'session',
  settingsSection: 'overview',
  settingsFrom: 'session',
  newSessionRequest: 0,
  filter: '',

  applySnapshot: (snapshot) =>
    set({
      sessions: new Map(snapshot.sessions.map((s) => [s.id, withMark(s, marks)])),
      live: new Map(snapshot.live.map((l) => [l.sessionId, l])),
      complete: snapshot.complete,
      loaded: true,
    }),
  applyChanged: (changes) => {
    if (changes.length > 0) set((state) => mergeSessionChanges(state, changes, marks));
  },
  setLive: (live) =>
    set((state) => {
      const next = nextLive(state.live, live);
      // The state itself when nothing moved: `{}` would still tell every listener (zustand 5 replaces the state object).
      return next === state.live ? state : { live: next };
    }),
  patchSummary: (id, patch) => set((state) => ({ sessions: patchedSessions(state.sessions, id, patch) })),
  markUnread: (client, id, unread) => {
    get().patchSummary(id, unread ? { unread } : { unread, viewedAt: Date.now() });
    if (!client) return;
    const mark = { unread };
    marks.set(id, mark);
    // Not when you marked it again meanwhile: that one still stands.
    const taken = () => void (marks.get(id) === mark && marks.delete(id));
    client.call(unread ? 'sessions.markUnviewed' : 'sessions.markViewed', { sessionId: id }).then(taken, taken);
  },
  select: (id) => {
    if (id && showElsewhere(id)) return;
    set((s) => ({ ...apply(s, panes.showSession(now(s), id)), view: 'session' }));
  },
  openBeside: (id) => {
    if (showElsewhere(id)) return;
    const out = panes.openBeside(now(useSessions.getState()), id, useTilingArea.getState().size);
    if (!out.opened) return toast(NO_ROOM);
    set((s) => ({ ...apply(s, out.state), view: 'session' }));
  },
  dropOn: (id, target) => {
    if (showElsewhere(id)) return;
    const out = panes.drop(now(useSessions.getState()), id, target, useTilingArea.getState().size);
    if (out.outcome === 'no-room') return toast(NO_ROOM);
    if (out.outcome === 'done') set((s) => ({ ...apply(s, out.state), view: 'session' }));
  },
  closePane: (id) => set((s) => apply(s, panes.closePane(now(s), id))),
  closeOtherPanes: () => set((s) => apply(s, panes.closeOthers(now(s)))),
  closeSession: () => set((s) => ({ ...apply(s, panes.NO_PANES), view: 'session' })),
  closeSessions: (ids) => set((s) => apply(s, panes.closeSessions(now(s), ids))),
  followSession: (from, to) => set((s) => apply(s, panes.followSession(now(s), from, to))),
  goHome: () => set((s) => ({ ...apply(s, panes.NO_PANES), view: 'session' })),
  focusPane: (id) => set((s) => apply(s, panes.focusPane(now(s), id))),
  focusWay: (way) => set((s) => apply(s, panes.focusWay(now(s), way))),
  focusNext: (step = 1) => set((s) => apply(s, panes.focusNext(now(s), step))),
  swapPanes: () => set((s) => apply(s, panes.swapWithNext(now(s)))),
  flipSplit: () => {
    const out = panes.flipActive(now(useSessions.getState()), useTilingArea.getState().size);
    if (!out.ok) return toast(NO_ROOM);
    set((s) => apply(s, out.state));
  },
  resizePanes: (layout) => set((s) => apply(s, panes.commitLayout(now(s), layout))),
  setView: (view) => set({ view }),
  openSettings: (section) => {
    // A pop-out has no Settings: the main window shows it.
    if (showInMain({ kind: 'settings', section: section ?? null })) return;
    set((s) => ({ view: 'settings', settingsSection: section ?? s.settingsSection, settingsFrom: s.view === 'settings' ? s.settingsFrom : s.view }));
  },
  closeSettings: () => set((s) => (s.view === 'settings' ? { view: s.settingsFrom } : {})),
  openNewSession: (options) => {
    useRunOn.getState().openOn(options?.runOn ?? 'here');
    set((s) => ({ view: 'new', newSessionRequest: s.newSessionRequest + 1 }));
  },
  setFilter: (filter) => set({ filter }),
}));

/**
 * The registry after a new list of live sessions: entries that say the same keep their objects (the rows built from them
 * stay as they were), and with nothing different at all, the registry itself (no update). The engine sends the whole list every couple of
 * seconds, whether or not anything in it moved.
 */
export function nextLive(current: Map<string, LiveSession>, list: readonly LiveSession[]): Map<string, LiveSession> {
  let changed = false;
  const next = new Map<string, LiveSession>();
  for (const entry of list) {
    const had = current.get(entry.sessionId);
    if (had && (had === entry || JSON.stringify(had) === JSON.stringify(entry))) next.set(entry.sessionId, had);
    else {
      next.set(entry.sessionId, entry);
      changed = true;
    }
  }
  // A list with an id twice is shorter than it looks: compare what was kept, not the list's length.
  return changed || next.size !== current.size ? next : current;
}

/** A session as the sidebar shows it: the summary (if indexed) merged with its live state. */
export interface SessionRowData {
  id: string;
  title: string;
  projectRoot: string;
  updatedAt: number;
  /** When the turn it is working on started (your last message): the row shows how long it has worked. */
  workingSince?: number | null;
  branch: string | null;
  isWorktree: boolean;
  live: LiveSession | null;
  summary: SessionSummary | null;
  /** A run row's pull request, while its merge keeps it in Done (a session's is in `summary.mergedPr`). */
  mergedPr?: number | null;
  pinned: boolean;
  archivedAt: number | null;
  /** When the user unarchived it by hand: in the main list until there's activity after it. */
  restoredAt: number | null;
  unread: boolean;
  /** Started, forked or continued in Seshboard, or running in it now. */
  inApp: boolean;
  /** The last run in this app failed. */
  error: boolean;
  /** The Claude profile the session belongs to. */
  profileId: string;
  /** An unsent message or a queued prompt waits in it (`keptSessions.ts`): listed whatever its age. */
  kept?: boolean;
  /**
   * A session on another computer (`remoteRows`): its computer, its id there and its state. Its row's `id` is
   * `remoteRowId`, never a local session id; `live` and `summary` are null.
   */
  remote?: RemoteRowInfo | null;
}

/** What a row was built from, and the row: the next build reuses the row while every one of them is still the same object. */
export type RowCache = Map<string, { inputs: readonly unknown[]; row: SessionRowData }>;

/**
 * The sessions as rows, with their live state. `kept` are the sessions with an unsent message or a queued prompt
 * (`useKeptSessions`); messages in a session's Up next count too.
 *
 * With a `cache`, a row whose summary, registry entry and host are the same objects as last time is the same object
 * again (`rowsStore.ts` keeps one): memoised rows and every view built on them skip what did not change.
 */
export function toRows(
  sessions: Map<string, SessionSummary>,
  live: Map<string, LiveSession>,
  hosts: Map<string, SessionHostInfo> = new Map(),
  kept: ReadonlySet<string> = new Set(),
  cache?: RowCache,
): SessionRowData[] {
  const rows: SessionRowData[] = [];
  const used = cache ? new Set<string>() : null;
  /** The cached row when what it was built from is unchanged (and `kept` says the same), else the row `build` makes. */
  const reuse = (id: string, inputs: readonly unknown[], isKept: boolean, build: () => SessionRowData): SessionRowData => {
    if (!cache) return build();
    used!.add(id);
    const had = cache.get(id);
    if (had && had.inputs.length === inputs.length && had.inputs.every((input, i) => input === inputs[i]) && (had.row.kept === true) === isKept) return had.row;
    const row = build();
    cache.set(id, { inputs, row });
    return row;
  };
  // Sessions running in this app report their own state; it is more precise than the registry.
  const liveFor = (id: string) => {
    const host = hosts.get(id);
    return isActiveHost(host) ? hostAsLive(host) : (live.get(id) ?? null);
  };
  for (const s of sessions.values()) {
    const host = hosts.get(s.id);
    const isKept = kept.has(s.id) || (host?.queue.length ?? 0) > 0;
    rows.push(
      reuse(s.id, [s, host, live.get(s.id)], isKept, () => {
        const l = liveFor(s.id);
        return {
          id: s.id,
          title: l?.name && !s.customTitle ? l.name : s.title,
          projectRoot: s.projectRoot,
          // An idle process says nothing new happened (Claude Code reopening a session marks it idle "now").
          updatedAt: Math.max(s.updatedAt, l && l.status !== 'idle' ? (l.updatedAt ?? 0) : 0),
          workingSince: l?.status === 'running' ? (host?.promptedAt ?? null) : null,
          branch: s.worktree?.branch ?? realBranch(s.gitBranch),
          isWorktree: s.worktree !== null,
          live: l,
          summary: s,
          pinned: s.pinned,
          archivedAt: s.archivedAt,
          restoredAt: s.restoredAt,
          unread: s.unread,
          inApp: s.inApp || l?.origin === 'app',
          error: host?.state === 'error',
          profileId: s.profileId,
          ...(isKept ? { kept: true } : {}),
        };
      }),
    );
  }
  // Running sessions that have not written a transcript yet still deserve a row.
  const seen = new Set(sessions.keys());
  const pending = [
    ...[...hosts.values()].filter(isActiveHost).flatMap((h) => hostAsLive(h) ?? []),
    ...live.values(),
  ];
  for (const l of pending) {
    if (seen.has(l.sessionId)) continue;
    // SDK processes without a conversation are helpers (command lists, usage, tools) or
    // background workers, from this app or another; they aren't sessions to show.
    if (l.origin === 'sdk') continue;
    seen.add(l.sessionId);
    const host = hosts.get(l.sessionId);
    // `l` is rebuilt from the host on every call, so the row is keyed by the host and the registry entry it came from.
    rows.push(
      reuse(l.sessionId, [null, host, live.get(l.sessionId)], false, () => ({
        id: l.sessionId,
        title: l.name ?? 'New session',
        projectRoot: l.projectRoot ?? l.cwd ?? 'Unknown folder',
        updatedAt: l.updatedAt ?? l.startedAt ?? Date.now(),
        workingSince: l.status === 'running' ? (host?.promptedAt ?? null) : null,
        branch: null,
        isWorktree: false,
        live: l,
        summary: null,
        pinned: false,
        archivedAt: null,
        restoredAt: null,
        unread: false,
        inApp: l.origin === 'app',
        error: false,
        profileId: l.profileId,
      })),
    );
  }
  // Forget the rows of sessions that are gone.
  if (cache) for (const id of cache.keys()) if (!used!.has(id)) cache.delete(id);
  return rows;
}

const keptRows = new WeakMap<SessionRowData, SessionRowData>();

/**
 * The rows with `kept` (the sessions with an unsent message or a queued prompt) marked: the rows that need it are copied
 * (once each, the copy is remembered), the others are the same objects.
 */
export function markKept(rows: readonly SessionRowData[], kept: ReadonlySet<string>): readonly SessionRowData[] {
  if (kept.size === 0) return rows;
  return rows.map((row) => {
    if (row.kept || !kept.has(row.id)) return row;
    let copy = keptRows.get(row);
    if (!copy) keptRows.set(row, (copy = { ...row, kept: true }));
    return copy;
  });
}
