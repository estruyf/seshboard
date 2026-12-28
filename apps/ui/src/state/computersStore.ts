import { create } from 'zustand';
import type { ComputersStatus, ProjectIcon, RemoteArchivedSession, RemoteSessions } from '@seshboard/protocol/client';
import type { RowAsk } from '../components/computers/computerUpdate.ts';
import type { ComputerScope } from './remoteRows.ts';
import { parseRemoteRowId, remoteRowId, type RemoteRef } from './remoteSelection.ts';
import { useSessions } from './sessionsStore.ts';

const HIDDEN_KEY = 'ui.computersHidden';
const SCOPES_KEY = 'ui.computerScopes';

// Each computer's Mine / All: kept with the UI's own choices (localStorage), so it survives a restart; each window reads
// it when it opens and keeps its own from then on.
function readScopes(): Map<string, ComputerScope> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(SCOPES_KEY) ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return new Map();
    return new Map(Object.entries(value).filter((entry): entry is [string, ComputerScope] => entry[1] === 'mine' || entry[1] === 'all'));
  } catch {
    return new Map();
  }
}

function writeScopes(scopes: ReadonlyMap<string, ComputerScope>): void {
  try {
    localStorage.setItem(SCOPES_KEY, JSON.stringify(Object.fromEntries(scopes)));
  } catch {
    // Remembering is a convenience.
  }
}

// The filter is per window: kept in sessionStorage, so a reload keeps it and another window has its own.
function readHidden(): Set<string> {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(HIDDEN_KEY) ?? '[]');
    return new Set(Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
  } catch {
    return new Set();
  }
}

function writeHidden(hidden: ReadonlySet<string>): void {
  try {
    sessionStorage.setItem(HIDDEN_KEY, JSON.stringify([...hidden]));
  } catch {
    // Remembering is a convenience.
  }
}

interface ComputersState {
  /** Paired computers and pairing, from the engine; null until the first answer. */
  status: ComputersStatus | null;
  /** Each computer's last session list, by computer id. An offline computer keeps its last one. */
  lists: ReadonlyMap<string, RemoteSessions>;
  /** Each computer's sessions in Done (`sessions.archived`), read while the sidebar's Done is open (`useRemoteDone`). */
  done: ReadonlyMap<string, readonly RemoteArchivedSession[]>;
  /** The icons of the projects on paired computers, by `remoteProjectKey` (kept by the engine, so also while one is away). */
  icons: ReadonlyMap<string, ProjectIcon>;
  /** The computer whose page the main area shows (view `remote`): no sessions there, or pair it again. */
  pageId: string | null;
  /** A session New session just started there, until its list has it: its pane says it is starting. */
  starting: RemoteRef | null;
  /**
   * The computers whose sessions the sidebar leaves out (`THIS_COMPUTER` for this one's own), per window: the
   * Computers strip and "Show sessions from".
   */
  hidden: ReadonlySet<string>;
  /** Each computer's Mine / All filter (its chip's menu), by computer id; a computer not in it shows Mine. */
  scopes: ReadonlyMap<string, ComputerScope>;
  /** The computer whose notifications Settings › Remote opens on (from its chip's menu), until it has. */
  notifyFor: string | null;
  /**
   * A check or an update this window asked a computer for (Settings › Remote), by computer id, until it is over or
   * replaced: its row says how it goes.
   */
  updateAsks: ReadonlyMap<string, RowAsk>;
  /** The version each computer updated to from here, for "Updated" on its row for the rest of the app session. */
  updatedTo: ReadonlyMap<string, string>;
  setStatus(status: ComputersStatus): void;
  setList(computerId: string, list: RemoteSessions): void;
  setDone(computerId: string, sessions: readonly RemoteArchivedSession[] | null): void;
  /**
   * Opens a session on another computer in a pane, as a local one opens: in the active pane, or with `beside` in a
   * new one next to it. `starting` for one New session just started there.
   */
  openSession(ref: RemoteRef, options?: { starting?: boolean; beside?: boolean }): void;
  /** Shows a computer's page: what is wrong, or that it has no sessions. */
  openPage(computerId: string): void;
  setHidden(hidden: ReadonlySet<string>): void;
  setScope(computerId: string, scope: ComputerScope): void;
  /** Show all in the Computers popover: every computer's sessions listed again, each paired one on All. */
  showAll(computerIds: readonly string[]): void;
  /** Opens Settings › Remote at a computer's notifications. */
  openNotifications(computerId: string): void;
  clearNotifyFor(): void;
  setUpdateAsk(computerId: string, ask: RowAsk | null): void;
  setUpdatedTo(computerId: string, version: string): void;
}

/** A map without `key`, or with it set to `value`. */
const withEntry = <V>(map: ReadonlyMap<string, V>, key: string, value: V | null): ReadonlyMap<string, V> => {
  const next = new Map(map);
  if (value === null) next.delete(key);
  else next.set(key, value);
  return next;
};

/** Other computers this app paired with (docs/remote-access.md): their state and sessions, for the sidebar and their sessions' panes. */
export const useComputers = create<ComputersState>()((set) => ({
  status: null,
  lists: new Map(),
  done: new Map(),
  icons: new Map(),
  pageId: null,
  starting: null,
  hidden: readHidden(),
  scopes: readScopes(),
  notifyFor: null,
  updateAsks: new Map(),
  updatedTo: new Map(),
  setStatus: (status) => {
    // A forgotten computer's list (and its rows, its panes and its place in the filter) goes with it.
    const ids = new Set(status.computers.map((c) => c.id));
    set((s) => ({
      status,
      lists: [...s.lists.keys()].every((id) => ids.has(id)) ? s.lists : new Map([...s.lists].filter(([id]) => ids.has(id))),
      done: [...s.done.keys()].every((id) => ids.has(id)) ? s.done : new Map([...s.done].filter(([id]) => ids.has(id))),
      ...(s.pageId && !ids.has(s.pageId) ? { pageId: null } : {}),
    }));
    const sessions = useSessions.getState();
    const gone = sessions.paneIds.filter((id) => {
      const ref = parseRemoteRowId(id);
      return ref !== null && !ids.has(ref.computerId);
    });
    if (gone.length) sessions.closeSessions(gone);
  },
  setList: (computerId, list) => set((s) => ({ lists: new Map(s.lists).set(computerId, list) })),
  setDone: (computerId, sessions) => set((s) => ({ done: withEntry(s.done, computerId, sessions) })),
  openSession: (ref, options) => {
    const id = remoteRowId(ref);
    set({ pageId: null, starting: options?.starting ? { computerId: ref.computerId, sessionId: ref.sessionId } : null });
    if (options?.beside) useSessions.getState().openBeside(id);
    else useSessions.getState().select(id);
  },
  openPage: (computerId) => {
    set({ pageId: computerId });
    useSessions.getState().setView('remote');
  },
  setHidden: (hidden) => {
    writeHidden(hidden);
    set({ hidden: new Set(hidden) });
  },
  setScope: (computerId, scope) =>
    set((s) => {
      const scopes = new Map(s.scopes).set(computerId, scope);
      writeScopes(scopes);
      return { scopes };
    }),
  showAll: (computerIds) => {
    writeHidden(new Set());
    set((s) => {
      const scopes = new Map(s.scopes);
      for (const id of computerIds) scopes.set(id, 'all');
      writeScopes(scopes);
      return { hidden: new Set(), scopes };
    });
  },
  openNotifications: (computerId) => {
    set({ notifyFor: computerId });
    useSessions.getState().openSettings('remote');
  },
  clearNotifyFor: () => set({ notifyFor: null }),
  setUpdateAsk: (computerId, ask) => set((s) => ({ updateAsks: withEntry(s.updateAsks, computerId, ask) })),
  setUpdatedTo: (computerId, version) => set((s) => ({ updatedTo: withEntry(s.updatedTo, computerId, version) })),
}));
